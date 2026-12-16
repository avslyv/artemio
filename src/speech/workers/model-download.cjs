const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

async function downloadModelFile(url, target, [size, checksum], { signal, onProgress } = {}) {
  const tmp = `${target}.${randomUUID()}.partial`;
  const stalled = new AbortController();
  const timeout = setTimeout(() => stalled.abort(new Error('The model download stopped receiving data.')), 120000);
  try {
    const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    const hash = createHash('sha256');
    let bytes = 0;
    await pipeline(Readable.fromWeb(response.body), async function* (chunks) {
      for await (const chunk of chunks) {
        timeout.refresh();
        bytes += chunk.length;
        if (bytes > size) throw new Error('File exceeds the expected size');
        hash.update(chunk);
        onProgress?.(bytes);
        yield chunk;
      }
    }, createWriteStream(tmp, { flags: 'wx' }));
    if (bytes !== size || hash.digest('hex') !== checksum) throw new Error('Model checksum mismatch');
    await fs.rename(tmp, target);
  } finally {
    clearTimeout(timeout);
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}

module.exports = { downloadModelFile };
