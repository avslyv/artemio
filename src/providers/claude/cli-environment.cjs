const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { canonicalHome, cliPathDirs } = require('../cli-paths.cjs');

function desktopClaude(homeDir) {
  const root = path.join(homeDir, 'Library', 'Application Support', 'Claude', 'claude-code');
  const folders = directoryNames(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const version of folders) {
    const release = path.join(root, version);
    for (const build of directoryNames(release)) {
      const command = path.join(release, build, 'claude.app', 'Contents', 'MacOS', 'claude');
      if (fs.existsSync(command)) return command;
    }
  }
}

function directoryNames(folder) {
  try { return fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name); }
  catch { return []; }
}

function findClaude() {
  const override = process.env.ARTEMIO_CLAUDE;
  if (process.platform === 'win32') {
    return [override, ...cliPathDirs().map(dir => path.join(dir, 'claude.exe'))]
      .find(file => file && /\.exe$/i.test(file) && fs.existsSync(file)) || 'claude.exe';
  }
  const homeDir = os.homedir();
  const standalone = [override, path.join(homeDir, '.local/bin/claude'), path.join(homeDir, '.claude/local/claude'),
    ...cliPathDirs().map(dir => path.join(dir,'claude'))]
    .find(file => file && fs.existsSync(file));
  return standalone || (process.platform === 'darwin' && desktopClaude(homeDir)) || 'claude';
}

// Session metadata belongs to the terminal that launched the app. Profile
// credentials are handled separately, only when switching configuration homes.
const hostKeys = new Set([
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_HOST_SESSION_ID', 'CLAUDE_CODE_EXECPATH',
]);
const hostNamespaces = ['CLAUDE_CODE_MESSAGING_', 'CLAUDE_CODE_SDK_', 'CLAUDE_AGENT_SDK_'];

function cliEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => {
    if (hostKeys.has(name)) return false;
    const prefix = hostNamespaces.find(start => name.startsWith(start));
    return !prefix || !/^\w+$/.test(name.slice(prefix.length));
  }));
}

const profileOverrides = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'CLAUDE_CODE_OAUTH_SCOPES', 'CLAUDE_CODE_PROJECT_DIR_NAME',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE'];
function configuredClaudeHome(env = process.env) {
  return canonicalHome(env.CLAUDE_CONFIG_DIR) || canonicalHome(path.join(os.homedir(), '.claude'));
}
function claudeProfileEnv(home, env = process.env) {
  const resolved = cliEnv(env);
  if (home && home !== configuredClaudeHome(env)) {
    for (const key of profileOverrides) delete resolved[key];
    resolved.CLAUDE_CONFIG_DIR = home;
  }
  return resolved;
}

module.exports = { findClaude, configuredClaudeHome, claudeProfileEnv, profileOverrides };
