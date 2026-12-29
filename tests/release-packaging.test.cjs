const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const AdmZip = require('adm-zip');
const { createWindowsZip } = require('../scripts/build-windows.cjs');
const { writeCliLauncher } = require('../scripts/package-runtime.cjs');
const { APP_NAME, APP_ID, CAPTURE_BINARY, SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');

async function temporaryDirectory(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'artemio-release-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

for (const arch of ['x64', 'arm64']) {
  test(`portable Windows ${arch} preserves the Unicode app folder and nested files`, async t => {
    const cwd = await temporaryDirectory(t);
    const root = `${APP_NAME}-win32-${arch}`.normalize('NFC');
    const folder = join(cwd, 'Сборки Windows', root.normalize('NFD'));
    const files = new Map([
      [`${APP_ID}.exe`, Buffer.from(arch)],
      [`resources/${CAPTURE_BINARY}.exe`, Buffer.from([0, 1, 255])],
      ['resources/tinyasr-worker.exe', Buffer.from('worker')],
      [`resources/app/${SOURCE_ARCHIVE}`, Buffer.from('source')],
      ['resources/app/src/cli/index.cjs', Buffer.from('console.log("CLI");')],
      ['resources/app/данные/тест.txt', Buffer.from('текст')],
    ]);
    await fs.mkdir(join(folder, 'resources', 'app', 'данные'), { recursive: true });
    await fs.mkdir(join(folder, 'resources', 'app', 'src', 'cli'), { recursive: true });
    await fs.writeFile(join(cwd, 'Сборки Windows', 'outside.txt'), 'exclude me');
    for (const [name, data] of files) await fs.writeFile(join(folder, name), data);
    await writeCliLauncher({ buildPath: join(folder, 'resources', 'app'), platform: 'win32' });
    const launcher = await fs.readFile(join(folder, 'artemio-cli.cmd'));
    assert.ok(launcher.toString().includes('"%~dp0artemio.exe" "%~dp0resources\\app\\src\\cli\\index.cjs" %*\r\n'));
    files.set('artemio-cli.cmd', launcher);

    const zip = new AdmZip(createWindowsZip(folder));
    const entries = zip.getEntries().filter(entry => !entry.isDirectory);
    const expected = [...files.keys()].map(name => `${root}/${name}`);
    assert.deepEqual(entries.map(entry => entry.entryName).sort(), expected.sort());
    for (const [name, data] of files) assert.deepEqual(zip.readFile(`${root}/${name}`), data);
  });
}

test('portable Windows packaging rejects missing or empty required files', async t => {
  const folder = await temporaryDirectory(t);
  await fs.mkdir(join(folder, 'resources', 'app'), { recursive: true });
  for (const name of [`${APP_ID}.exe`, `resources/${CAPTURE_BINARY}.exe`, 'resources/tinyasr-worker.exe', `resources/app/${SOURCE_ARCHIVE}`]) {
    const expected = { message: `Missing or empty file in Windows ZIP: ${name}` };
    assert.throws(() => createWindowsZip(folder), expected);
    await fs.writeFile(join(folder, name), '');
    assert.throws(() => createWindowsZip(folder), expected);
    await fs.writeFile(join(folder, name), 'content');
  }
});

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
