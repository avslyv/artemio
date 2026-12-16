const { basename } = require('node:path');
const { execFileSync } = require('node:child_process');

const SECURITY = '/usr/bin/security';
const CODESIGN = '/usr/bin/codesign';

function run(binary, args, options = {}) {
  const settings = { encoding: 'utf8', stdio: 'pipe', ...options };
  try {
    return execFileSync(binary, args, settings);
  } catch (failure) {
    // The full invocation can contain a password.
    const message = String(failure.stderr || '').trim();
    throw new Error(`${basename(binary)} failed: ${message}`);
  }
}

function verifyBundle(bundle, invoke = run) {
  invoke(CODESIGN, ['--verify', '--deep', '--strict', bundle]);
}

function userSearchList() {
  const result = run(SECURITY, ['list-keychains', '-d', 'user']);
  const paths = [];
  for (const entry of result.trim().split('\n')) {
    if (entry) paths.push(JSON.parse(entry.trim()));
  }
  return paths;
}

function setSearchList(paths) {
  run(SECURITY, ['list-keychains', '-d', 'user', '-s', ...paths]);
}

function withSigningKeychain(keychain, password, sign) {
  const original = userSearchList();
  const active = new Set(original);
  active.add(keychain);
  try {
    try {
      setSearchList(active);
      run(SECURITY, ['unlock-keychain', '-p', password, keychain]);
      return sign();
    } finally {
      run(SECURITY, ['lock-keychain', keychain]);
    }
  } finally {
    setSearchList(original);
  }
}

module.exports = { run, verifyBundle, withSigningKeychain, SECURITY, CODESIGN };
