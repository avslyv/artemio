const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { buildDeb, runnerEntry } = require('../scripts/build-linux.cjs');
const { copyNotices } = require('../scripts/package-notices.cjs');
const { writeCliLauncher } = require('../scripts/package-runtime.cjs');
const { APP_ID, APP_VERSION, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');

const hasDpkg = spawnSync('dpkg-deb', ['--version']).status === 0;
test('Debian package carries its maintainer, licence, source and component notices', { skip: !hasDpkg }, async t => {
  const root = join(__dirname, '..');
  const temp = await fs.mkdtemp(join(tmpdir(), 'artemio-deb-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const folder = join(temp, 'linux');
  const buildPath = join(folder, 'resources/app');
  const output = join(temp, 'output');
  await fs.mkdir(output);
  for (const name of ['src/cli/index.cjs', 'src/main/krunner.py', 'src/renderer/browser-extension', 'src/renderer/panel/diagram-icons.LICENSE.txt']) {
    await fs.cp(join(root, name), join(buildPath, name), { recursive: true });
  }
  await fs.writeFile(join(folder, 'chrome-sandbox'), 'sandbox');
  await fs.writeFile(join(folder, 'LICENSE'), 'Electron licence');
  await copyNotices({ buildPath, platform: 'linux' });
  await writeCliLauncher({ buildPath, platform: 'linux' });
  const url = process.env.ARTEMIO_UPDATE_URL;
  delete process.env.ARTEMIO_UPDATE_URL;
  t.after(() => { if (url !== undefined) process.env.ARTEMIO_UPDATE_URL = url; });
  await buildDeb(folder, temp, 'x64', output);
  const deb = join(output, `${APP_ID}_${APP_VERSION}_amd64.deb`);
  const field = execFileSync('dpkg-deb', ['-f', deb, 'Maintainer'], { encoding: 'utf8' });
  assert.equal(field.trim(), 'Artem Vasilyev <avslyv.io@gmail.com>');
  const extracted = join(temp, 'extracted');
  execFileSync('dpkg-deb', ['-x', deb, extracted]);
  assert.equal(await fs.readFile(join(extracted, 'usr/share/krunner/dbusplugins/artemio.desktop'), 'utf8'), runnerEntry());
  await fs.access(join(extracted, 'opt', APP_ID, 'resources/app/src/main/krunner.py'));
  const file = join(extracted, 'usr/share/doc', APP_ID, 'copyright');
  assert.ok((await fs.lstat(file)).isFile());
  const text = await fs.readFile(file, 'utf8');
  assert.ok(text.includes(await fs.readFile(join(root, 'NOTICE.md'), 'utf8')));
  assert.ok(text.includes(await fs.readFile(join(root, 'LICENSE'), 'utf8')));
  assert.match(text, /Electron licence/);
  assert.match(text, /Artёmio third-party notices/);
  await fs.access(join(extracted, 'opt', APP_ID, 'resources/app', SOURCE_ARCHIVE));
  assert.equal(await fs.readlink(join(extracted, 'usr/bin/artemio-cli')), '/opt/artemio/artemio-cli');
  await fs.access(join(extracted, 'opt/artemio/artemio-cli'), fs.constants.X_OK);
});
