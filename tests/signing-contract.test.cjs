const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compileFunction } = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const branding = require('../src/shared/branding.cjs');

// The only real file reads here are the three application modules. No keychain or signing tools.
function fixture({ existing = false, fail = '' } = {}) {
  const calls = [];
  const home = path.resolve('test-home');
  const root = path.join(home, 'Library', 'Application Support');
  const installed = path.join(home, 'Applications', branding.APP_NAME + '.app');
  const folder = existing ? path.join(home, 'Saved identity') : path.join(root, branding.APP_NAME + ' Signing');
  const env = existing ? { ARTEMIO_SIGNING_DIR: folder } : {};
  const keychain = path.join(folder, 'signing.keychain-db');
  const config = path.join(folder, 'identity.json');
  const password = path.join(folder, 'password');
  const fingerprint = 'AB'.repeat(20);
  const items = new Map();
  const search = ['space in name', 'initial'];
  if (existing) {
    items.set(folder, true);
    items.set(config, JSON.stringify({ fingerprint, keychain }));
    items.set(password, 'fixture');
    items.set(keychain, true);
  }
  const modules = new Map(Object.entries({
    'node:fs': {
      existsSync: name => items.has(name),
      mkdirSync: name => items.set(name, true),
      readFileSync: name => items.get(name),
      writeFileSync: (name, value) => items.set(name, value),
      mkdtempSync: prefix => prefix + 'fixture',
      copyFileSync: (from, to) => items.set(to, items.get(from)),
      rmSync: name => {
        for (const key of items.keys()) if (key.startsWith(name + path.sep)) items.delete(key);
      },
    },
    'node:os': { homedir: () => home },
    'node:path': path,
    'node:crypto': { randomBytes: n => Buffer.alloc(n, 2) },
    '../../src/shared/branding.cjs': branding,
    '../macos-install.cjs': { applicationPath: () => installed },
    'node:child_process': {
      execFileSync(binary, args) {
        const [op] = args;
        calls.push([path.basename(binary), ...args]);
        if (op === fail) throw Object.assign(new Error('synthetic failure'), { stderr: 'fixture error' });
        if (op === 'list-keychains') return search.map(entry => JSON.stringify(entry)).join('\n');
        if (op === 'req') {
          const configFile = args[args.indexOf('-config') + 1];
          assert.ok(args.includes('-utf8'));
          assert.ok(items.get(configFile).split('\n').includes(`CN=${branding.APP_NAME} Personal Signing`));
          items.set(args.at(-1), 'test certificate');
        }
        if (op === 'create-keychain') items.set(keychain, true);
        if (op === 'x509') return 'sha1 Fingerprint=' + Array(20).fill('AB').join(':') + '\n';
        return '';
      },
    },
  }));
  function load(file) {
    const source = fs.readFileSync(path.join(__dirname, '../scripts', file), 'utf8');
    const mod = { exports: {} };
    const resolve = id => {
      assert.ok(modules.has(id), 'unexpected dependency ' + id);
      return modules.get(id);
    };
    compileFunction(source, ['require', 'module', 'process'], { filename: file })(resolve, mod, { env, argv: [] });
    return mod.exports;
  }
  const tools = load('signing/macos-tools.cjs');
  modules.set('./macos-tools.cjs', tools);
  modules.set('./signing/macos-tools.cjs', tools);
  const identity = load('signing/identity.cjs');
  modules.set('./signing/identity.cjs', identity);
  const api = load('signing.cjs');
  return { api, identity, calls, search, items, folder, keychain, config, fingerprint, installed };
}

test('Signing setup persists one identity and cleans the temporary certificate directory', () => {
  const { identity, calls, items, folder, fingerprint, keychain } = fixture();
  const first = identity.setupIdentity();
  assert.deepEqual(first, { fingerprint, keychain });
  const imported = calls.find(([, command]) => command === 'import');
  assert.deepEqual(imported.slice(-2), ['-T', '/usr/bin/codesign']);
  assert.deepEqual(identity.setupIdentity(), first);
  assert.deepEqual(calls.map(call => call[1]), [
    'req', 'pkcs12', 'create-keychain', 'set-keychain-settings', 'unlock-keychain', 'import', 'x509', 'lock-keychain',
  ]);
  assert.equal(items.get(path.join(folder, 'certificate.pem')), 'test certificate');
  assert.equal([...items.keys()].some(key => key.includes('setup-fixture')), false);
});

test('Signing reuses the selected identity and verifies the bundle before restoring the search list', () => {
  const { api, search, keychain, calls, fingerprint } = fixture({ existing: true });
  const bundle = 'Release builds/demo.app';
  const policy = ['--force', '--deep', '--timestamp=none'];
  const credentials = ['--keychain', keychain, '--sign', fingerprint];
  api.signBundle(bundle);
  assert.deepEqual(calls, [
    ['security', 'list-keychains', '-d', 'user'],
    ['security', 'list-keychains', '-d', 'user', '-s', ...search, keychain],
    ['security', 'unlock-keychain', '-p', 'fixture', keychain],
    ['codesign', ...policy, ...credentials, bundle],
    ['codesign', '--verify', '--deep', '--strict', bundle],
    ['security', 'lock-keychain', keychain],
    ['security', 'list-keychains', '-d', 'user', '-s', ...search],
  ]);
});

test('The initial keychain list survives an unlock, signing, verification or lock error', () => {
  for (const fail of ['unlock-keychain', '--force', '--verify', 'lock-keychain']) {
    const { api, calls, keychain, search } = fixture({ existing: true, fail });
    assert.throws(() => api.signBundle('demo.app'), /failed: fixture error/);
    assert.deepEqual(calls.at(-2), ['security', 'lock-keychain', keychain]);
    assert.deepEqual(calls.at(-1), ['security', 'list-keychains', '-d', 'user', '-s', ...search]);
  }
});

test('A missing external identity never triggers creation of a new key', () => {
  const { identity, items, calls } = fixture({ existing: true });
  items.clear();
  assert.throws(() => identity.setupIdentity(), /ARTEMIO_SIGNING_DIR/);
  assert.deepEqual(calls, []);
  assert.equal(items.size, 0);
});

test('setup never generates a replacement certificate when an app is installed', () => {
  const { identity, items, calls, installed } = fixture();
  items.set(installed, true);
  assert.throws(() => identity.setupIdentity(), /restore/i);
  assert.throws(() => identity.loadIdentity(), /restore/i);
  assert.deepEqual(calls, []);
});

test('An incomplete signing directory or malformed identity never creates a new key', () => {
  const { identity, items, folder, calls, config } = fixture();
  items.set(folder, true);
  assert.throws(() => identity.setupIdentity(), /incomplete/);
  items.set(config, '{}');
  assert.throws(() => identity.setupIdentity(), /unavailable/);
  assert.deepEqual(calls, []);
});
