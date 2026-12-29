const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const testDirectory = require('./helpers/test-directory.cjs');
const { prepareTinyAsrSource } = require('../scripts/tinyasr-source.cjs');
const { revision, files } = require('../native/tinyasr/source.json');

const bytes = Buffer.from('tinyasr source fixture');
const name = 'src/lib.rs';
const manifest = { revision, files: { [name]: [bytes.length, createHash('sha256').update(bytes).digest('hex')] } };

test('tinyASR downloads pinned source only, verifies cached bytes and repairs corrupted files', async t => {
  const root = await testDirectory(t, 'tinyasr-cache');
  const fetch = t.mock.method(globalThis, 'fetch', () => new Response(bytes));
  const target = join(root, '.build/tinyasr', name);
  await prepareTinyAsrSource(root, manifest);
  assert.deepEqual(await fs.readFile(target), bytes);
  assert.equal(fetch.mock.calls[0].arguments[0], `https://raw.githubusercontent.com/dkaraush/tinyasr/${revision}/${name}`);
  await prepareTinyAsrSource(root, manifest);
  assert.equal(fetch.mock.callCount(), 1);
  await fs.writeFile(target, Buffer.alloc(bytes.length));
  await prepareTinyAsrSource(root, manifest);
  assert.deepEqual(await fs.readFile(target), bytes);
  assert.equal(fetch.mock.callCount(), 2);
  assert.ok(files['Cargo.toml'] && files[name] && files.LICENSE);
  assert.ok(Object.keys(files).every(file => !file.startsWith('models/')));
});

test('tinyASR rejects a bad source download without installing it', async t => {
  const root = await testDirectory(t, 'tinyasr-input');
  t.mock.method(globalThis, 'fetch', () => new Response(Buffer.alloc(bytes.length)));
  await assert.rejects(prepareTinyAsrSource(root, manifest), /lib\.rs: .*checksum mismatch/);
  assert.deepEqual(await fs.readdir(join(root, '.build/tinyasr/src')), []);
});

test('the release source archive can rebuild tinyASR offline and excludes unrelated cache files', async t => {
  const root = await testDirectory(t, 'tinyasr-offline');
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('offline'); });
  const bundled = 'third-party/tinyasr/' + name;
  await fs.mkdir(join(root, 'third-party/tinyasr/src'), { recursive: true });
  await fs.writeFile(join(root, bundled), bytes);
  await fs.mkdir(join(root, '.build/tinyasr'), { recursive: true });
  await fs.writeFile(join(root, '.build/tinyasr/weights.tzf'), 'not source');
  const result = await prepareTinyAsrSource(root, manifest);
  assert.deepEqual([...result], [[bundled, bytes]]);
  assert.deepEqual(await fs.readFile(join(root, '.build/tinyasr', name)), bytes);
  assert.equal(fetch.mock.callCount(), 0);
  await fs.writeFile(join(root, '.build/tinyasr/build.rs'), 'unlisted build script');
  await assert.rejects(prepareTinyAsrSource(root, manifest), /Unexpected tinyASR build\.rs/);
});
