const { test } = require('node:test');
const { strict: assert } = require('node:assert');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { bundledClaude, copyNotices } = require('../scripts/package-notices.cjs');
const AdmZip = require('adm-zip');
const { bindAbout } = require('../src/main/about.cjs');
const { SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');

test('packaging excludes only optional Claude executables and preserves the SDK', () => {
  const packages = require('../package-lock.json').packages;
  const binaries = Object.keys(packages['node_modules/@anthropic-ai/claude-agent-sdk'].optionalDependencies);
  for (const name of binaries) {
    assert.match('/node_modules/' + name + '/claude', bundledClaude);
  }
  for (const name of ['@anthropic-ai/claude-agent-sdk/LICENSE.md', '@anthropic-ai/claude-agent-sdk/sdk.mjs',
    'sherpa-onnx-linux-x64/sherpa-onnx.node', 'onnxruntime-node/package.json']) {
    assert.doesNotMatch('/node_modules/' + name, bundledClaude);
  }
});

test('each target carries component, icon and runtime notices separately from project metadata', async t => {
  const base = await fs.mkdtemp(join(tmpdir(), 'artemio-notices-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const tinyAsrFile = 'third-party/tinyasr/src/lib.rs';
  t.mock.method(require('../scripts/tinyasr-source.cjs'), 'prepareTinyAsrSource',
    async () => new Map([[tinyAsrFile, Buffer.from('tinyasr fixture')]]));
  for (const platform of ['darwin', 'linux', 'win32']) {
    const root = join(__dirname, '..');
    const stage = join(base, platform);
    const buildPath = join(stage, platform === 'darwin' ? 'Electron.app/Contents/Resources/app' : 'resources/app');
    await fs.mkdir(buildPath, { recursive: true });
    await fs.writeFile(join(stage, 'LICENSE'), 'Electron');
    await fs.writeFile(join(stage, 'LICENSES.chromium.html'), 'Chromium');
    const extension = 'src/renderer/browser-extension';
    await fs.cp(join(root, extension), join(buildPath, extension), { recursive: true });
    const icons = 'src/renderer/panel/diagram-icons.LICENSE.txt';
    await fs.cp(join(root, icons), join(buildPath, icons));
    await copyNotices({ buildPath, platform });
    const archive = new AdmZip(join(buildPath, SOURCE_ARCHIVE));
    assert.equal(archive.readFile(tinyAsrFile)?.toString(), platform === 'linux' ? undefined : 'tinyasr fixture');
    for (const fixture of ['src/cli/index.cjs', 'tests/fixtures/capture.cjs', 'tests/fixtures/asr.cjs']) {
      assert.equal(archive.getEntry(fixture).header.fileAttr, 0o755, fixture);
    }
    assert.equal(archive.getEntry('package.json').header.fileAttr, 0o644);
    for (const video of ['docs/media/interview-en.mp4', 'docs/media/interview.mp4']) {
      assert.ok(archive.readFile(video)?.equals(await fs.readFile(join(root, video))), video);
    }
    for (const file of ['package.json', 'package-lock.json', 'requirements.lock', 'Makefile', 'LICENSE',
      'NOTICE.md', 'LICENSING_FAQ.md', 'THIRD_PARTY_NOTICES.md',
      '.github/workflows/test.yml', '.github/workflows/release.yml', 'docs/release-notes.md',
      'assets/artemio.png', 'assets/artemio.icns', 'assets/artemio.ico',
      'scripts/build.cjs', 'scripts/build-linux.cjs', 'scripts/build-windows.cjs', 'scripts/package-source.cjs',
      'scripts/package-runtime.cjs', 'scripts/bundle-python.py', 'scripts/compile-window-focus.cjs',
      'scripts/compile-tinyasr.cjs', 'scripts/tinyasr-source.cjs', 'native/tinyasr/source.json',
      'native/tinyasr/Cargo.lock', 'native/tinyasr/Cargo.toml', 'native/tinyasr/src/main.rs',
      'licenses/common/tinyasr-LICENSE.txt', 'licenses/common/tinyasr-LICENSE-EXCEPTION.md',
      'src/speech/echo-search.wasm', 'native/echo-search.c',
      'native/macos/DesktopIntents.swift', 'native/macos/DesktopMain.cc', 'scripts/compile-intents.cjs',
      'src/main/windows/linux-desktop.py', 'src/renderer/detached/preload.cjs',
      'src/main/krunner.py', 'src/main/windows/named-workspaces.cjs', 'src/main/background-tasks.cjs',
      'src/prompts/system/background-task.md', 'src/renderer/shared/fluent.css', 'src/renderer/detached/toolbar.html',
      'src/main/about.cjs', 'native/macos/Entry.swift', 'native/macos/WindowFocus.m', 'native/windows/Capture.csproj']) {
      assert.deepEqual(archive.readFile(file), await fs.readFile(join(root, file)), file);
    }
    for (const { entryName } of archive.getEntries()) {
      assert.doesNotMatch(entryName, /(^|\/)(?:\.env|\.venv|\.build|\.git\/|__pycache__|node_modules|runtime\.json)|\.(?:pem|pfx|key|p12|pyc)$/i);
    }
    for (const file of ['LICENSE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md', extension + '/NOTICE.txt']) {
      assert.deepEqual(await fs.readFile(join(buildPath, file)), await fs.readFile(join(root, file)));
    }
    assert.equal(await fs.readFile(join(stage, 'LICENSE'), 'utf8'), 'Electron');
    if (platform === 'darwin') {
      assert.equal(await fs.readFile(join(buildPath, 'licenses/Electron-LICENSE.txt'), 'utf8'), 'Electron');
      assert.equal(await fs.readFile(join(buildPath, 'licenses/LICENSES.chromium.html'), 'utf8'), 'Chromium');
    }
    const bundled = await fs.readFile(join(buildPath, 'licenses', 'NOTICE.md'));
    const original = await fs.readFile(join(root, 'licenses', 'common', 'NOTICE.md'));
    assert.deepEqual(bundled, original);
    assert.deepEqual(await fs.readFile(join(buildPath, 'licenses/sqlite-vec-LICENSE.txt')),
      await fs.readFile(join(root, 'licenses/common/sqlite-vec-LICENSE.txt')));
    const iconTerms = await fs.readFile(join(buildPath, icons));
    assert.equal(createHash('sha256').update(iconTerms).digest('hex'),
      '668dcc52803480e0a026b31140a4cae668772663cd764e5991d252eef03f98db',
      'Preserve both the Lucide and Feather notices');
    const extensionText = await fs.readFile(join(buildPath, extension, 'NOTICE.txt'), 'utf8');
    assert.match(extensionText, /AGPL-3\.0-only/);
    const files = await fs.readdir(join(buildPath, 'licenses'));
    assert.equal(files.includes('MLX-Examples-LICENSE.txt'), platform === 'darwin');
    for (const notice of ['NOTICE.md', 'Apache-2.0.txt', 'ONNX-Runtime-LICENSE.txt', 'Standard-Webhooks.txt',
      'KaTeX-Fonts-OFL.txt', 'Material-Icon-Theme-LICENSE.txt', 'GigaAM-NOTICE.txt', 'Pyannote-ONNX-LICENSE.txt']) {
      assert.ok(files.includes(notice));
    }
    for (const notice of await fs.readdir(join(root, 'licenses/common'))) {
      if (notice === '.DS_Store') continue;
      assert.deepEqual(await fs.readFile(join(buildPath, 'licenses', notice)),
        await fs.readFile(join(root, 'licenses/common', notice)), notice);
    }
    for (const notice of ['NAudio-LICENSE.txt', 'DotNet-LICENSE.txt', 'DotNet-THIRD-PARTY-NOTICES.txt']) {
      assert.equal(files.includes(notice), platform === 'win32');
    }
    await fs.writeFile(join(buildPath, icons), '');
    await assert.rejects(copyNotices({ buildPath, platform }), /differs from source/);
  }
});

test('About resolves offline resources from the project and the installed app', async t => {
  const project = join(__dirname, '..');
  const stage = await fs.mkdtemp(join(tmpdir(), 'artemio-about-'));
  t.after(() => fs.rm(stage, { recursive: true, force: true }));
  await fs.mkdir(join(stage, 'licenses'));
  await fs.copyFile(join(project, 'licenses/common/NOTICE.md'), join(stage, 'licenses/NOTICE.md'));
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) await fs.copyFile(join(project, file), join(stage, file));
  await fs.writeFile(join(stage, SOURCE_ARCHIVE), 'source');
  for (const packaged of [true, false]) {
    const root = packaged ? stage : project;
    const opened = [];
    let handle;
    const contents = { mainFrame: {}, ipc: { handle(channel, fn) {
      assert.equal(channel, 'about-resource');
      handle = fn;
    } } };
    bindAbout(contents, root, packaged, {
      openPath: async folder => { opened.push(folder); return ''; },
      showItemInFolder: file => opened.push(file),
    });
    const resource = action => handle({ senderFrame: contents.mainFrame }, action);
    assert.equal(await resource('license'), await fs.readFile(join(project, 'LICENSE'), 'utf8'));
    const notices = await resource('notices');
    assert.match(notices, /Artёmio third-party notices/);
    assert.match(notices, /Artёmio component notices/);
    assert.equal(await resource('source'), packaged ? SOURCE_ARCHIVE : '');
    await resource('show-source');
    await resource('show-licenses');
    assert.deepEqual(opened, [packaged ? join(root, SOURCE_ARCHIVE) : root, join(root, 'licenses')]);
    await assert.rejects(resource('../package.json'), /Unknown About resource/);
    await assert.rejects(handle({ senderFrame: {} }, 'license'), /Invalid About frame/);
  }
});

test('Artёmio identifies the same author and copyright holder across distributions', async () => {
  const { author } = require('../package.json');
  assert.equal(author, 'Artem Vasilyev');
  const root = join(__dirname, '..');
  for (const file of ['NOTICE.md', 'src/renderer/browser-extension/NOTICE.txt']) {
    const notice = await fs.readFile(join(root, file), 'utf8');
    const byline = notice.split('\n').find(line => /author and copyright holder/i.test(line));
    assert.ok(byline?.includes(author), file);
    assert.ok(notice.includes('AGPL-3.0-only'), file);
  }
  const installer = await fs.readFile(join(root, 'scripts/windows-installer.nsi'), 'utf8');
  assert.ok(installer.includes(`"LegalCopyright" "Copyright (c) ${author}"`));
});

test('Artёmio selects AGPL version 3 only and keeps the GNU text intact', async () => {
  const manifest = require('../package.json');
  const lock = require('../package-lock.json').packages[''];
  assert.equal(manifest.license, 'AGPL-3.0-only');
  const root = join(__dirname, '..');
  // GitHub's Licensee treats files like LICENSE_FAQ.md and COPYRIGHT.md as additional licenses.
  const candidates = (await fs.readdir(root)).filter(name => /^(?:licen[cs]e|copying|copyright)(?:[._-]|$)/i.test(name));
  assert.deepEqual(candidates, ['LICENSE']);
  const notice = await fs.readFile(join(root, 'NOTICE.md'), 'utf8');
  assert.match(notice, /^SPDX-License-Identifier: AGPL-3\.0-only$/m);
  const gnu = await fs.readFile(join(root, 'src/renderer/browser-extension/LICENSE'));
  assert.deepEqual(await fs.readFile(join(root, 'LICENSE')), gnu);
  assert.equal(createHash('sha256').update(gnu).digest('hex'),
    '0d96a4ff68ad6d4b6f1f30f713b18d5184912ba8dd389f86aa7710db079abcb0');
  assert.equal(lock.license, manifest.license);
});
