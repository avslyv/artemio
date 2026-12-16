const { signBundle } = require('../scripts/signing.cjs');
const { applicationPath, installApplication, verifyUpdate } = require('../scripts/macos-install.cjs');
const { CAPTURE_BINARY } = require('../src/shared/branding.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const testDirectory = require('./helpers/test-directory.cjs');
const { copyFile, mkdir, writeFile, readFile, readlink, symlink } = require('node:fs/promises');
const { spawnSync } = require('node:child_process');

async function appFixture(t) {
  const root = await testDirectory(t, 'signing-test');
  const executable = 'IdentityFixture';
  const bundle = join(root, executable + '.app');
  const contents = join(bundle, 'Contents');
  const binary = join(contents, 'MacOS');
  const resources = join(contents, 'Resources');
  await mkdir(binary, { recursive: true });
  await mkdir(resources);
  await copyFile('/usr/bin/true', join(binary, executable));
  const helper = join(resources, CAPTURE_BINARY);
  await copyFile('/usr/bin/true', helper);
  signBundle(helper);
  const fields = {
    CFBundleExecutable: executable,
    CFBundleIdentifier: 'local.artemio.identity-test',
    CFBundlePackageType: 'APPL',
  };
  const entries = Object.entries(fields).map(([key, value]) => `<key>${key}</key><string>${value}</string>`);
  const plist = ['<?xml version="1.0"?>', '<plist version="1.0"><dict>', ...entries, '</dict></plist>'];
  await writeFile(join(contents, 'Info.plist'), plist.join('\n'));
  function codesign(flags, success = true) {
    const result = spawnSync('/usr/bin/codesign', [...flags, bundle], { encoding: 'utf8' });
    if (result.error) throw result.error;
    if (success) assert.equal(result.status, 0, result.stderr);
    else assert.ok(result.status > 0, 'Different signer unexpectedly matched the original identity');
    return result.stdout;
  }
  async function build(version) {
    await writeFile(join(resources, 'version.txt'), version);
    signBundle(bundle);
    const output = codesign(['-d', '-r-']);
    const match = output.match(/^#?\s*designated =>\s*(.+)$/m);
    assert.ok(match?.[1], 'A signed build must have a designated requirement');
    return match[1];
  }
  return { root, bundle, helper, codesign, build };
}

test('The original macOS permission requirement accepts a rebuilt app', { skip: process.platform !== 'darwin' }, async t => {
  const { build, codesign } = await appFixture(t);
  const first = await build('version one');
  const requirement = ['-R', '=' + first];
  const updated = await build('version two with a toolbar change');
  codesign(['--verify', '--strict', ...requirement]);
  assert.equal(updated, first);
  codesign(['--force', '--deep', '--sign', '-']);
  codesign(['--verify', ...requirement], false);
});

test('install upgrades the linked app and preserves it when signing changes', { skip: process.platform !== 'darwin' }, async t => {
  const { root, bundle, helper, build, codesign } = await appFixture(t);
  const system = join(root, 'Applications', 'IdentityFixture.app');
  const user = join(root, 'user.app');
  const version = join(system, 'Contents', 'Resources', 'version.txt');
  await build('one');
  installApplication(bundle, system);
  await symlink(system, user);
  await build('two');
  installApplication(bundle, applicationPath(user, system));
  assert.equal(await readlink(user), system);
  assert.equal(await readFile(version, 'utf8'), 'two');

  await build('three');
  codesign(['--force', '--deep', '--sign', '-']);
  assert.throws(() => installApplication(bundle, system), /signing identity/);
  assert.equal(await readFile(version, 'utf8'), 'two');
  assert.equal(await readlink(user), system);

  // A changed capture helper can have a valid signature of its own.
  await build('four');
  const other = join(root, 'OtherHelper');
  await copyFile('/usr/bin/true', other);
  signBundle(other);
  await copyFile(other, helper);
  signBundle(bundle);
  assert.throws(() => verifyUpdate(bundle, system), /ArtemioCapture/);
  assert.equal(await readFile(version, 'utf8'), 'two');
});
