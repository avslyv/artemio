const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { downloadModelFile } = require('../src/speech/workers/model-download.cjs');
const source = require('../native/tinyasr/source.json');

// The upstream archive includes over a gigabyte of model weights. Fetch just
// the pinned crate files and keep them separate from the on-demand models.
const archivePath = 'third-party/tinyasr';

async function verified(file, [size, checksum]) {
  const data = await fs.readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (data?.length === size && createHash('sha256').update(data).digest('hex') === checksum) return data;
}

async function prepareTinyAsrSource(root = path.resolve(__dirname, '..'), { revision, files } = source) {
  const cache = path.join(root, '.build', 'tinyasr');
  const entries = Object.entries(files);
  // Cargo automatically runs build.rs if present, even when Cargo.toml omits it.
  if (!Object.hasOwn(files, 'build.rs') && existsSync(path.join(cache, 'build.rs'))) {
    throw new Error('Unexpected tinyASR build.rs in the source cache');
  }
  async function prepare([name, spec]) {
    const target = path.join(cache, name);
    const cached = await verified(target, spec);
    if (cached) return cached;
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Release source ZIPs include a verified copy for offline rebuilds.
    const bundled = await verified(path.join(root, archivePath, name), spec);
    if (bundled) {
      await fs.writeFile(target, bundled);
      return bundled;
    }
    try {
      await downloadModelFile(`https://raw.githubusercontent.com/dkaraush/tinyasr/${revision}/${name}`, target, spec);
    } catch (error) {
      throw new Error(`Could not download tinyASR ${name}: ${error.message}`, { cause: error });
    }
    return fs.readFile(target);
  }
  const sources = new Map();
  for (let i = 0; i < entries.length; i += 6) {
    const batch = entries.slice(i, i + 6);
    const data = await Promise.all(batch.map(prepare));
    batch.forEach(([name], index) => sources.set(`${archivePath}/${name}`, data[index]));
  }
  return sources;
}

module.exports = { prepareTinyAsrSource };
