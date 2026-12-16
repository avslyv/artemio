const { execFile } = require('node:child_process');
const { createHash, createPublicKey, generateKeyPair, randomUUID, sign } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const runFile = promisify(execFile);
const createKeyPair = promisify(generateKeyPair);

function varint(value) {
  const bytes = [];
  while (value >= 128) {
    bytes.push((value & 127) | 128);
    value >>>= 7;
  }
  bytes.push(value);
  return Buffer.from(bytes);
}

function field(number, data) {
  return Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
}

function littleEndian(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

async function loadSigningKey(directory) {
  const file = path.join(directory, 'yandex-extension.pem');
  try { return await fs.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const { privateKey } = await createKeyPair('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, privateKey, { mode: 0o600, flag: 'wx' });
    await fs.link(temporary, file).catch(error => { if (error.code !== 'EEXIST') throw error; });
    return await fs.readFile(file);
  } finally { await fs.rm(temporary, { force: true }); }
}

async function yandexSigningKey(directory) {
  const privateKey = await loadSigningKey(directory);
  return { privateKey, publicKey: createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) };
}

async function packExtension(extension, { privateKey, publicKey }) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-crx-'));
  try {
    const staged = path.join(temporary, 'extension');
    await fs.cp(extension, staged, { recursive: true });
    const manifestFile = path.join(staged, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    manifest.key = publicKey.toString('base64');
    await fs.writeFile(manifestFile, JSON.stringify(manifest));
    const zip = path.join(temporary, 'extension.zip');
    await runFile('/usr/bin/zip', ['-q', '-r', '-X', zip, '.', '-x', '*/.DS_Store', '.DS_Store'], { cwd: staged, timeout: 10000 });
    const archive = await fs.readFile(zip);

    // Chromium's CRX3 header carries an RSA proof and the signed extension ID.
    const id = createHash('sha256').update(publicKey).digest().subarray(0, 16);
    const signedHeader = field(1, id);
    const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0'), littleEndian(signedHeader.length), signedHeader, archive]);
    const proof = Buffer.concat([field(1, publicKey), field(2, sign('sha256', signed, privateKey))]);
    const header = Buffer.concat([field(2, proof), field(10000, signedHeader)]);
    return Buffer.concat([Buffer.from('Cr24'), littleEndian(3), littleEndian(header.length), header, archive]);
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

module.exports = { packExtension, yandexSigningKey };
