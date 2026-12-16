const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { canonicalHome, cliPathDirs } = require('../cli-paths.cjs');
const runFile = promisify(execFile);

function directoryExists(file) {
  try { return fs.statSync(file).isDirectory(); }
  catch { return false; }
}

function directoryEntries(file) {
  try { return fs.readdirSync(file, { withFileTypes: true }); }
  catch { return []; }
}

function configuredCodexHome(env = process.env, homeDir = os.homedir()) {
  return canonicalHome(env.ARTEMIO_CODEX_HOME) || canonicalHome(env.CODEX_HOME) || canonicalHome(path.join(homeDir, '.codex'));
}

function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return null; }
}

function switcherDesktopData(switcherDir, home) {
  const key = createHash('sha256').update(home).digest('hex').slice(0, 32);
  return canonicalHome(path.join(switcherDir, 'desktop-profiles', key));
}

function collectCodexProfiles({ homeDir, supportDir, env, registry = {}, instances = [], rememberedHomes = [] }) {
  const switcherDir = path.join(supportDir, 'codex-switcher');
  const nativeHome = canonicalHome(path.join(homeDir, '.codex'));
  const profiles = new Map();
  const desktopHomes = new Map([[canonicalHome(path.join(supportDir, 'Codex')), nativeHome]]);
  function add(value, details = {}) {
    const home = canonicalHome(value);
    if (!home) return;
    const previous = profiles.get(home) || { home, name: home === nativeHome ? '~/.codex' : path.basename(home) };
    profiles.set(home, { ...previous, ...details });
    desktopHomes.set(switcherDesktopData(switcherDir, home), home);
  }
  add(nativeHome);
  add(configuredCodexHome(env, homeDir));
  for (const home of rememberedHomes) add(home);
  for (const root of [path.join(supportDir, 'codex-profiles'), path.join(homeDir, '.codex-profiles')]) {
    for (const folder of directoryEntries(root)) {
      if (!folder.isDirectory() && !folder.isSymbolicLink()) continue;
      const home = path.join(root, folder.name);
      const manifest = readJSON(path.join(home, '.switcher-profile.json'));
      if (manifest || fs.existsSync(path.join(home, 'config.toml')) || fs.existsSync(path.join(home, 'sessions'))) {
        add(home, typeof manifest?.name === 'string' && manifest.name ? { name: manifest.name } : {});
      }
    }
  }
  for (const account of Array.isArray(registry.accounts) ? registry.accounts : []) {
    if (!account || !canonicalHome(account.codex_home)) continue;
    add(account.codex_home, {
      ...(typeof account.name === 'string' && account.name ? { name: account.name } : {}),
      appPath: canonicalHome(account.app_path), cliPath: canonicalHome(account.cli_path),
      disabled: account.enabled === false,
      switcherActive: Boolean(account.id && account.id === registry.accounts_settings?.active_account_id),
    });
  }
  for (const instance of instances) {
    const home = canonicalHome(instance.home) || (instance.userData ? desktopHomes.get(canonicalHome(instance.userData)) : nativeHome);
    if (home) add(home, { running: true, bundle: canonicalHome(instance.bundle), desktopData: canonicalHome(instance.userData) });
  }
  return [...profiles.values()].map(profile => ({ ...profile, available: directoryExists(profile.home) }))
    .sort((a, b) => Number(!!b.running) - Number(!!a.running) || a.name.localeCompare(b.name) || a.home.localeCompare(b.home));
}

async function discoverCodexProfiles(helper, env = process.env, rememberedHomes = []) {
  const homeDir = os.homedir();
  const supportDir = path.join(homeDir, 'Library', 'Application Support');
  const registry = readJSON(path.join(supportDir, 'codex-switcher', 'state.json')) || {};
  let instances = [];
  if (process.platform === 'darwin' && helper) {
    try {
      const { stdout } = await runFile(helper, ['--codex-instances'], { timeout: 2500, maxBuffer: 64 * 1024 });
      instances = JSON.parse(stdout).instances || [];
    } catch { /* The Switcher registry and standalone CLI are still usable. */ }
  }
  return collectCodexProfiles({ homeDir, supportDir, env, registry, instances, rememberedHomes });
}

function chooseCodexProfile(profiles, selectedHome, env = process.env, homeDir = os.homedir()) {
  const selected = canonicalHome(selectedHome) || canonicalHome(env.ARTEMIO_CODEX_HOME);
  if (selected) {
    return profiles.find(profile => profile.home === selected)
      || { home: selected, name: path.basename(selected), available: directoryExists(selected) };
  }
  const fallback = configuredCodexHome(env, homeDir);
  const running = profiles.filter(profile => profile.running && profile.available && !profile.disabled);
  return running.find(profile => profile.switcherActive)
    || running.find(profile => profile.home === fallback)
    || running[0]
    || profiles.find(profile => profile.home === fallback)
    || { home: fallback, name: path.basename(fallback), available: directoryExists(fallback) };
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  }
  catch { return false; }
}

function codexBundles(profile, homeDir) {
  return [profile.bundle, profile.appPath, ...['/Applications', path.join(homeDir, 'Applications')]
    .flatMap(folder => ['ChatGPT.app', 'Codex.app'].map(name => path.join(folder, name)))]
    .map(value => value?.match(/^(.+?\.app)(?:\/Contents\/MacOS\/[^/]+)?$/i)?.[1]).filter(Boolean);
}

function codexDesktopArgs(profile, url, supportDir, homeDir = os.homedir()) {
  const bundle = codexBundles(profile, homeDir).find(directoryExists);
  if (!bundle) return null;
  const desktopData = profile.desktopData || (profile.home === canonicalHome(path.join(homeDir, '.codex'))
    ? path.join(supportDir, 'Codex') : switcherDesktopData(path.join(supportDir, 'codex-switcher'), profile.home));
  // The desktop app routes launch arguments to the running instance for this data directory.
  return ['-n', '-a', bundle, '--env', `CODEX_HOME=${profile.home}`, '--env', `CODEX_ELECTRON_USER_DATA_PATH=${desktopData}`,
    '--args', `--user-data-dir=${desktopData}`, ...(url ? [url] : [])];
}

function codexLaunches(profile = {}, env = process.env, homeDir = os.homedir()) {
  const home = profile.home || configuredCodexHome(env, homeDir);
  const pathDirs = cliPathDirs(env, homeDir);
  const override = env.ARTEMIO_CODEX;
  const windows = process.platform === 'win32';
  const executableName = windows ? 'codex.exe' : 'codex';
  const embedded = windows ? pathDirs.flatMap(dir => {
    const packages = path.join(dir, 'node_modules', '@openai');
    const triplet = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`;
    return [path.join(packages, 'codex', 'node_modules', '@openai'), packages]
      .map(folder => path.join(folder, `codex-win32-${process.arch}`, 'vendor', triplet, 'bin', executableName));
  }) : codexBundles(profile, homeDir).flatMap(bundle => {
    const resources = path.join(bundle, 'Contents', 'Resources');
    return [path.join(resources, 'codex-cli', 'CodexCLI.app', 'Contents', 'MacOS', 'codex'), path.join(resources, 'codex')];
  });
  const candidates = [override && (path.isAbsolute(override) ? override : pathDirs.map(dir => path.join(dir, override)).find(executable)),
    profile.cliPath, ...embedded, ...pathDirs.map(dir => path.join(dir, executableName))];
  const seen = new Set();
  return candidates.filter(command => {
    if (!command || (windows && !/\.exe$/i.test(command)) || !executable(command)) return false;
    const key = canonicalHome(command);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(command => {
    const launchEnv = { ...env, CODEX_HOME: home, PATH: [...new Set([path.dirname(command), ...pathDirs])].join(path.delimiter) };
    delete launchEnv.CODEX_ELECTRON_USER_DATA_PATH;
    if (home !== configuredCodexHome({ CODEX_HOME: env.CODEX_HOME }, homeDir)) {
      delete launchEnv.OPENAI_API_KEY;
      delete launchEnv.CODEX_API_KEY;
    }
    return { command, env: launchEnv };
  });
}

module.exports = { configuredCodexHome, collectCodexProfiles, discoverCodexProfiles, chooseCodexProfile, codexLaunches, codexDesktopArgs };
