const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, symlink, unlink } = require('node:fs/promises');
const { join } = require('node:path');
const { APP_NAME } = require('../src/shared/branding.cjs');
const { applicationPath } = require('../scripts/macos-install.cjs');
const testDirectory = require('./helpers/test-directory.cjs');

async function paths(t) {
  const root = await testDirectory(t, 'macos-install');
  const user = join(root, 'user', APP_NAME + '.app');
  const system = join(root, 'system', APP_NAME + '.app');
  await mkdir(join(root, 'user'));
  await mkdir(join(root, 'system'));
  return { root, user, system, target: () => applicationPath(user, system) };
}

test('a fresh installation and upgrades of a user copy stay in ~/Applications', async t => {
  const { user, target } = await paths(t);
  assert.equal(target(), user);
  await mkdir(user);
  assert.equal(target(), user);
});

test('an installed system copy is updated in place even through the user link', async t => {
  const { user, system, target } = await paths(t);
  await mkdir(system);
  assert.equal(target(), system);
  await symlink(system, user);
  assert.equal(target(), system);
});

test('ambiguous copies and unexpected links never select a replacement target', async t => {
  const { root, user, system, target } = await paths(t);
  await symlink(system, user);
  assert.throws(target, /link/);
  await unlink(user);
  await mkdir(system);
  await symlink(root, user);
  assert.throws(target, /link/);
  await unlink(user);
  await mkdir(user);
  assert.throws(target, /two copies/i);
});
