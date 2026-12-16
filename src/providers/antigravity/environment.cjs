const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { canonicalHome, cliPathDirs } = require('../cli-paths.cjs');

const antigravityKeyOverrides = ['GEMINI_API_KEY', 'GOOGLE_API_KEY'];

function antigravityHome(env = process.env) {
  return canonicalHome(env.ARTEMIO_ANTIGRAVITY_HOME) || canonicalHome(env.AGY_HOME) || path.join(os.homedir(), '.gemini');
}

function antigravityEnvironment(home, env = process.env) {
  const resolved = { ...env, AGY_HOME: home, PATH: cliPathDirs(env).join(path.delimiter) };
  for (const key of antigravityKeyOverrides) delete resolved[key];
  return resolved;
}

function findAntigravity() {
  const windows = process.platform === 'win32';
  const name = windows ? 'agy.exe' : 'agy';
  const localBin = windows && path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', name);
  return [process.env.ARTEMIO_ANTIGRAVITY, localBin, ...cliPathDirs().map(dir => path.join(dir, name))]
    .find(file => file && path.isAbsolute(file) && (!windows || /\.exe$/i.test(file)) && fs.existsSync(file)) || name;
}

module.exports = { antigravityHome, antigravityEnvironment, antigravityKeyOverrides, findAntigravity };
