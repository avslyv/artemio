const { createHash, createPublicKey, verify } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');

const extensions = { setup: '.exe', deb: '.deb', zip: '.zip', tar: '.tar.gz', mac: '.zip' };

function baseURL(input) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Invalid update URL.');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

function isNewer(version, current) {
  const parts = value => {
    if (typeof value !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(value)) throw new Error('Invalid version.');
    return value.split('.').map(Number);
  };
  const old = parts(current);
  for (const [i, n] of parts(version).entries()) if (n !== old[i]) return n > old[i];
  return false;
}

function verifyRelease(envelope, config, current) {
  const { payload, signature } = envelope;
  const key = createPublicKey(config.publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || typeof payload !== 'string' ||
      !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64'))) throw new Error('Invalid update signature.');
  const info = JSON.parse(payload);
  if (info.channel !== config.channel || !/^[a-f0-9]{64}$/.test(info.sha256) ||
      !Number.isSafeInteger(info.size) || info.size < 1 || info.size > 4 * 1024 ** 3 ||
      !/^[a-zA-Z0-9._-]+$/.test(info.file) || !info.file.endsWith(extensions[config.kind])) throw new Error('Invalid update metadata.');
  return isNewer(info.version, current) ? info : null;
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function downloadUpdate(config, current, directory, signal, request = fetch) {
  const root = baseURL(config.url);
  const get = async name => {
    const response = await request(new URL(name, root), { redirect: 'error', signal });
    if (!response.ok) throw new Error('Update unavailable.');
    return response.body;
  };
  let body = '';
  for await (const chunk of await get(config.channel + '.json')) {
    body += Buffer.from(chunk).toString('ascii');
    if (body.length > 16384) throw new Error('Update metadata too large.');
  }
  const info = verifyRelease(JSON.parse(body), config, current);
  if (!info) return null;
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, info.sha256 + extensions[config.kind]);
  const valid = async () => (await fs.stat(file)).size === info.size && await digest(file) === info.sha256;
  if (await valid().catch(() => false)) return { ...info, file };
  const stage = await fs.mkdtemp(path.join(directory, 'pending-'));
  const temp = path.join(stage, 'download');
  try {
    let count = 0;
    const hash = createHash('sha256');
    async function* checked() {
      for await (const chunk of await get(info.file)) {
        count += chunk.length;
        if (count > info.size) throw new Error('Size mismatch.');
        hash.update(chunk);
        yield chunk;
      }
    }
    await pipeline(checked(), createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal });
    if (count !== info.size || hash.digest('hex') !== info.sha256) throw new Error('Damaged update.');
    await fs.rename(temp, file);
    return { ...info, file };
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}

module.exports = { baseURL, digest, isNewer, verifyRelease, downloadUpdate };
