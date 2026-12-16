const { bundledClaude, copyNotices } = require('./package-notices.cjs');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { description, maintainers: [maintainer] } = require('../package.json');
const { APP_NAME, APP_ID, APP_VERSION, BUNDLE_ID, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');

const project = path.resolve(__dirname, '..');
const output = path.join(project, '.build', 'linux');
const args = process.argv.slice(2);
const arch = args.find(arg => !arg.startsWith('-')) || (process.platform === 'linux' ? process.arch : 'x64');
const { configureRelease, validateRelease } = require('./release.cjs');
const deb = args.includes('--deb');

async function writeCopyright(directory, app) {
  const docs = path.join(directory, 'usr/share/doc', APP_ID);
  const bundled = path.join(app, 'resources/app');
  const documents = [
    'COPYRIGHT.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses/NOTICE.md',
    'src/renderer/panel/diagram-icons.LICENSE.txt', 'src/renderer/browser-extension/NOTICE.txt',
  ];
  const sections = [
    `Upstream: ${APP_NAME}\nSource: https://github.com/avslyv/artemio\nLocal source: /opt/${APP_ID}/resources/app/${SOURCE_ARCHIVE}`,
    ...await Promise.all(documents.map(file => fs.readFile(path.join(bundled, file), 'utf8'))),
    await fs.readFile(path.join(app, 'LICENSE'), 'utf8'),
    `Electron and Chromium notices: /opt/${APP_ID}/LICENSES.chromium.html\nComponent licences: /opt/${APP_ID}/resources/app/licenses/ and /opt/${APP_ID}/resources/app/node_modules/`,
  ];
  await fs.mkdir(docs, { recursive: true });
  await fs.writeFile(path.join(docs, 'copyright'), sections.join('\n\n') + '\n');
}

async function buildDeb(folder, stage, arch, destination = output) {
  const architecture = arch === 'x64' ? 'amd64' : 'arm64';
  const directory = path.join(stage, 'deb');
  const installed = `/opt/${APP_ID}`;
  const app = path.join(directory, installed);
  const control = path.join(directory, 'DEBIAN');
  const applications = path.join(directory, 'usr/share/applications');
  const icons = path.join(directory, 'usr/share/icons/hicolor/512x512/apps');
  await Promise.all([
    fs.mkdir(control, { recursive: true }), fs.mkdir(applications, { recursive: true }),
    fs.mkdir(icons, { recursive: true }), fs.mkdir(path.join(directory, 'usr/bin'), { recursive: true }),
    fs.mkdir(path.dirname(app), { recursive: true }),
  ]);
  const publish = configureRelease(path.join(folder, 'resources'), 'linux', arch, 'deb');
  await fs.rename(folder, app);
  await writeCopyright(directory, app);
  await fs.chmod(path.join(app, 'chrome-sandbox'), 0o4755);
  await fs.symlink(`${installed}/${APP_ID}`, path.join(directory, 'usr/bin', APP_ID));
  await fs.copyFile(path.join(project, 'assets', 'artemio.png'), path.join(icons, `${BUNDLE_ID}.png`));
  await fs.writeFile(path.join(applications, `${BUNDLE_ID}.desktop`), [
    '[Desktop Entry]', 'Type=Application', `Name=${APP_NAME}`, `Exec=${installed}/${APP_ID}`,
    `Icon=${BUNDLE_ID}`, `StartupWMClass=${APP_NAME}`, 'Terminal=false', 'Categories=Utility;', '',
  ].join('\n'));
  await fs.writeFile(path.join(control, 'control'), [
    `Package: ${APP_ID}`, `Version: ${APP_VERSION}`, `Architecture: ${architecture}`,
    'Section: utils', 'Priority: optional', `Maintainer: ${maintainer.name} <${maintainer.email}>`,
    'Depends: libasound2t64 | libasound2, libatk1.0-0t64 | libatk1.0-0, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libatspi2.0-0t64 | libatspi2.0-0, libc6, libcairo2, libcups2t64 | libcups2, libdbus-1-3, libdrm2, libexpat1, libgbm1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libstdc++6, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2, pulseaudio-utils, xdg-utils',
    `Description: ${description}`, '',
  ].join('\n'));
  const filename = `${APP_ID}_${APP_VERSION}_${architecture}.deb`;
  const temporary = path.join(stage, filename);
  execFileSync('dpkg-deb', ['-Zgzip', '-z3', '--root-owner-group', '--build', directory, temporary], { stdio: 'inherit' });
  await fs.rename(temporary, path.join(destination, filename));
  await publish?.(path.join(destination, filename));
  console.log(`Built ${path.join(destination, filename)}`);
}

async function main() {
  if (!['x64', 'arm64'].includes(arch) || args.some(arg => arg !== arch && arg !== '--deb')) {
    throw new Error('Usage: npm run build:linux -- [x64|arm64] [--deb]');
  }
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run this build with npm run build:linux.');
  validateRelease('linux');
  const { packager } = require('@electron/packager');
  await fs.mkdir(output, { recursive: true });
  const stage = await fs.mkdtemp(path.join(output, 'stage-'));
  const source = path.join(stage, 'app');
  try {
    await fs.mkdir(source);
    for (const entry of ['package.json', 'package-lock.json', 'src', 'assets']) {
      await fs.cp(path.join(project, entry), path.join(source, entry), {
        recursive: true, filter: file => path.basename(file) !== '.DS_Store',
      });
    }
    execFileSync(process.execPath, [npm, 'ci', '--omit=dev', '--os=linux', `--cpu=${arch}`, '--libc=glibc'], {
      cwd: source, stdio: 'inherit', env: { ...process.env, ONNXRUNTIME_NODE_INSTALL: 'skip' },
    });
    await fs.access(path.join(source, 'node_modules', `sherpa-onnx-linux-${arch}`, 'sherpa-onnx.node'));
    // The ONNX Runtime package ships binaries for every platform. Keep the target CPU runtime.
    const ort = path.join(source, 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6');
    await Promise.all(['darwin', 'win32', `linux/${arch === 'x64' ? 'arm64' : 'x64'}`]
      .map(platform => fs.rm(path.join(ort, platform), { recursive: true, force: true })));
    const [folder] = await packager({
      ignore: [bundledClaude], afterCopy: [copyNotices],
      dir: source, name: APP_ID, executableName: APP_ID, platform: 'linux', arch,
      electronVersion: require('electron/package.json').version, out: stage, tmpdir: path.join(stage, 'electron'),
      overwrite: true, asar: false, prune: false,
    });
    await fs.rm(source, { recursive: true, force: true });
    const publish = configureRelease(path.join(folder, 'resources'), 'linux', arch, 'tar');
    await fs.chmod(folder, 0o755);
    const filename = `${APP_ID}-${APP_VERSION}-linux-${arch}.tar.gz`;
    const temporary = path.join(stage, filename);
    execFileSync('tar', ['-czf', temporary, '-C', path.dirname(folder), path.basename(folder)], {
      stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    await fs.rename(temporary, path.join(output, filename));
    await publish?.(path.join(output, filename));
    console.log(`Built ${path.join(output, filename)}`);
    if (deb) await buildDeb(folder, stage, arch);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { buildDeb };
