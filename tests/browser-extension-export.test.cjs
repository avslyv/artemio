const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, createPublicKey, verify } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { BrowserMicrophone, YANDEX_BROWSER } = require('../src/speech/browser-microphone.cjs');

test('export copies the bundled extension to the chosen folder and preserves existing folders', async t => {
  const directory = await testDirectory(t, 'extension-export');
  const original = path.join(directory, 'Artёmio Microphone');
  await fs.mkdir(original);
  await fs.writeFile(path.join(original, 'manifest.json'), 'existing');

  let revealed;
  const microphone = new BrowserMicrophone({ directory, revealExtension: folder => { revealed = folder; } });
  await microphone.exportTo(directory);
  const exported = path.join(directory, 'Artёmio Microphone (2)');
  assert.equal(revealed, exported);
  assert.equal(microphone.exportedFolder, exported);
  assert.equal(await fs.readFile(path.join(original, 'manifest.json'), 'utf8'), 'existing');

  const bundled = path.join(__dirname, '../src/renderer/browser-extension');
  const files = await fs.readdir(bundled);
  assert.deepEqual((await fs.readdir(exported)).sort(), files.sort());
  for (const file of files) assert.deepEqual(await fs.readFile(path.join(exported, file)), await fs.readFile(path.join(bundled, file)));
});

test('browser setup writes the native host and opens the extensions page for the selected browser', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-extension-browsers-'));
  const appData = path.join(directory, 'Application Support');
  const launches = [];
  const microphone = new BrowserMicrophone({
    directory: path.join(directory, 'host'), appData, executable: process.execPath,
    revealExtension() {}, openBrowser: async (id, url) => { launches.push([id, url]); },
  });
  t.after(async () => { await microphone.close(); await fs.rm(directory, { recursive: true, force: true }); });

  for (const [id, profile, url] of [
    ['com.brave.Browser', 'BraveSoftware/Brave-Browser', 'brave://extensions/'],
    ['com.operasoftware.OperaGX', 'com.operasoftware.OperaGX', 'opera://extensions/'],
    ['com.vivaldi.Vivaldi', 'Vivaldi', 'vivaldi://extensions/'],
    ['com.microsoft.edgemac', 'Microsoft Edge', 'edge://extensions/'],
    ['company.thebrowser.Browser', 'Arc/User Data', 'chrome://extensions/'],
    ['org.chromium.Chromium', 'Chromium', 'chrome://extensions/'],
  ]) {
    await microphone.setup(id);
    const manifest = JSON.parse(await fs.readFile(path.join(appData, profile, 'NativeMessagingHosts/com.artemio.microphone.json'), 'utf8'));
    assert.equal(manifest.path, path.join(directory, 'host', id));
    assert.deepEqual(launches.at(-1), [id, url]);
  }
});

function protobufFields(bytes) {
  const result = new Map();
  let offset = 0;
  function readNumber() {
    let number = 0, shift = 0, byte;
    do { byte = bytes[offset++]; number |= (byte & 127) << shift; shift += 7; } while (byte & 128);
    return number;
  }
  while (offset < bytes.length) {
    const tag = readNumber();
    assert.equal(tag & 7, 2);
    const length = readNumber();
    result.set(tag >>> 3, bytes.subarray(offset, offset + length));
    offset += length;
  }
  return result;
}

test('Yandex setup and export use a signed CRX3 with the native host extension ID', { skip: process.platform !== 'darwin' }, async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-yandex-'));
  const launches = [];
  const microphone = new BrowserMicrophone({
    directory: path.join(parent, 'host'), appData: path.join(parent, 'profiles'), executable: process.execPath,
    revealExtension() {}, openBrowser: async (id, url) => { launches.push([id, url]); },
  });
  t.after(async () => { await microphone.close(); await fs.rm(parent, { recursive: true, force: true }); });
  await microphone.setup(YANDEX_BROWSER);
  assert.deepEqual(launches, [[YANDEX_BROWSER, 'browser://tune/']]);
  const existing = path.join(parent, 'Artёmio Microphone.crx');
  await fs.writeFile(existing, 'existing');
  await microphone.exportTo(parent, YANDEX_BROWSER);
  assert.equal(await fs.readFile(existing, 'utf8'), 'existing');
  assert.equal(path.basename(microphone.exportedYandexPackage), 'Artёmio Microphone (2).crx');
  const crx = await fs.readFile(microphone.exportedYandexPackage);
  assert.equal(crx.subarray(0, 4).toString(), 'Cr24');
  assert.equal(crx.readUInt32LE(4), 3);
  const end = 12 + crx.readUInt32LE(8);
  const header = protobufFields(crx.subarray(12, end));
  const proof = protobufFields(header.get(2));
  const key = proof.get(1);
  const id = createHash('sha256').update(key).digest().subarray(0, 16);
  const signedHeader = header.get(10000);
  assert.deepEqual(protobufFields(signedHeader).get(1), id);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(signedHeader.length);
  const archive = crx.subarray(end);
  const zipPath = path.join(parent, 'archive.zip');
  await fs.writeFile(zipPath, archive);
  const extensionManifest = JSON.parse(execFileSync('/usr/bin/unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' }));
  assert.equal(extensionManifest.key, key.toString('base64'));
  assert.equal(verify('sha256', Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, signedHeader, archive]),
    createPublicKey({ key, format: 'der', type: 'spki' }), proof.get(2)), true);
  const expectedId = id.toString('hex').replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  const hostFile = path.join(parent, 'profiles/Yandex/YandexBrowser/NativeMessagingHosts/com.artemio.microphone.json');
  const hostManifest = JSON.parse(await fs.readFile(hostFile, 'utf8'));
  assert.deepEqual(hostManifest.allowed_origins, [`chrome-extension://${expectedId}/`]);
});
