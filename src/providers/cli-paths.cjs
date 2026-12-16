const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function canonicalHome(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) return '';
  try { return fs.realpathSync(value); }
  catch { return path.normalize(value); }
}

function cliPathDirs(env = process.env, homeDir = os.homedir()) {
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).map(dir => dir.replace(/^"|"$/g, '')).filter(path.isAbsolute);
  if (process.platform === 'win32') {
    return [...new Set([...dirs, path.join(homeDir, '.local', 'bin'),
      path.join(env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'), 'npm'),
      path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links')])];
  }
  return [...new Set([...dirs,
    path.join(homeDir, '.local', 'bin'), path.join(homeDir, '.volta', 'bin'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'])];
}

module.exports = { canonicalHome, cliPathDirs };
