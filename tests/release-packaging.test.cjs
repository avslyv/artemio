const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, win32 } = require('node:path');
const AdmZip = require('adm-zip');
const { windowsZipCommand } = require('../scripts/build-windows.cjs');
const { APP_NAME } = require('../src/shared/branding.cjs');

async function temporaryDirectory(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'artemio-release-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

for (const arch of ['x64', 'arm64']) {
  test(`portable Windows ${arch} uses system bsdtar and a drive-free ZIP path`, async t => {
    const root = 'D:\\a\\artemio\\artemio\\.build\\windows';
    const folder = `${APP_NAME}-win32-${arch}`;
    const name = `artemio-0.1.0-windows-${arch}.zip`;
    const [command, args, options] = windowsZipCommand(
      win32.join(root, folder), win32.join(root, 'stage-abc', name), 'C:\\Windows',
    );
    assert.equal(command, 'C:\\Windows\\System32\\tar.exe');
    assert.equal(options.cwd, root);
    assert.deepEqual(args, ['--format=zip', '-cf', 'stage-abc/' + name, folder]);

    const tar = process.platform === 'win32' ? command : 'bsdtar';
    if (spawnSync(tar, ['--version']).status !== 0) return t.diagnostic('bsdtar unavailable for round trip');
    const cwd = await temporaryDirectory(t);
    await fs.mkdir(join(cwd, 'stage-abc'));
    await fs.mkdir(join(cwd, folder));
    await fs.writeFile(join(cwd, folder, 'artemio.exe'), arch);
    execFileSync(tar, args, { cwd });
    const zip = new AdmZip(join(cwd, 'stage-abc', name));
    const exe = zip.getEntries().find(entry => entry.entryName.normalize('NFC') === folder + '/artemio.exe');
    assert.equal(exe.getData().toString(), arch);
  });
}

test('only unchanged hosted runner dependencies may contain upstream home paths', {
  skip: process.platform === 'win32',
}, async t => {
  const home = join(await temporaryDirectory(t), 'runner');
  const project = join(home, 'work', 'artemio', 'artemio');
  const bundle = join(project, 'out.app');
  const resources = join(bundle, 'Contents', 'Resources');
  const script = join(project, 'scripts', 'check-bundle-paths.py');
  const temp = join(home, 'work', '_temp');
  const env = {
    ...process.env, HOME: home, GITHUB_WORKSPACE: project, RUNNER_TEMP: temp, RUNNER_ENVIRONMENT: 'github-hosted',
  };
  await fs.mkdir(join(project, 'scripts'), { recursive: true });
  await fs.copyFile(join(__dirname, '../scripts/check-bundle-paths.py'), script);
  const check = (expected, overrides = {}) => {
    const result = spawnSync('python3', ['-EsB', script, bundle], { encoding: 'utf8', env: { ...env, ...overrides } });
    assert.ifError(result.error);
    if (expected) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, expected);
    } else {
      assert.equal(result.status, 0, result.stderr);
    }
  };
  const upstream = join(home, 'work', 'other-project', 'source.cc');
  const python = 'lib/python3.12/site-packages';
  for (const [installed, packaged, name] of [
    ['node_modules', 'app/node_modules', 'speech.dylib'],
    ['.venv/' + python, 'python/' + python, 'worker.so'],
  ]) {
    const original = join(project, installed, name);
    const copy = join(resources, packaged, name);
    await fs.mkdir(join(project, installed), { recursive: true });
    await fs.mkdir(join(resources, packaged), { recursive: true });
    await fs.writeFile(original, upstream);
    await fs.copyFile(original, copy);
    check();
    check(/home path/, { RUNNER_ENVIRONMENT: 'self-hosted' });
    await fs.writeFile(copy, upstream.replace('other', 'stale'));
    check(/home path/);
    for (const location of [project, temp]) {
      await fs.writeFile(original, join(location, 'private'), 'utf16le');
      await fs.copyFile(original, copy);
      check(/workspace or temporary path/);
    }
    await fs.unlink(copy);
  }
  const appFile = join(resources, 'app', 'config.json');
  await fs.writeFile(appFile, upstream);
  check(/home path.*config\.json/);
  await fs.unlink(appFile);
  const link = join(resources, 'app', 'link');
  await fs.symlink(upstream, link);
  check(/home path/);
  await fs.unlink(link);
  const zip = new AdmZip();
  zip.addFile('nested.txt', Buffer.from(upstream));
  zip.writeZip(join(resources, 'app', 'source.zip'));
  check(/home path.*nested\.txt/);
});
