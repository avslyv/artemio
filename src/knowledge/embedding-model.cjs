const fs = require('node:fs/promises');
const path = require('node:path');
const { createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { parentPort, workerData } = require('node:worker_threads');
const { downloadModelFile } = require('../speech/workers/model-download.cjs');

const REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const DIMENSIONS = 384;
const MODEL_URL = `https://huggingface.co/Xenova/multilingual-e5-small/resolve/${REVISION}/`;
const MODEL_FILES = {
  'model.onnx': ['onnx/model_int8.onnx', 118054593, '4d24e2bc01a447951524466ef533e52944bf48509e6552810bcee1a2711cb02c'],
  'tokenizer.json': ['tokenizer.json', 17082730, '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39'],
  'tokenizer_config.json': ['tokenizer_config.json', 443, 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b'],
};

async function matchesFile(file, size, checksum) {
  if ((await fs.stat(file).catch(() => null))?.size !== size) return false;
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex') === checksum;
}

async function loadModel(directory, onDownload) {
  const { Tokenizer } = require('@huggingface/tokenizers');
  const { InferenceSession, Tensor } = require('onnxruntime-node');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  for (const [file, [source, size, hash]] of Object.entries(MODEL_FILES)) {
    const target = path.join(directory, file);
    if (!await matchesFile(target, size, hash)) {
      onDownload();
      await downloadModelFile(MODEL_URL + source, target, [size, hash]);
    }
  }
  const [definition, config] = await Promise.all(['tokenizer.json', 'tokenizer_config.json']
    .map(file => fs.readFile(path.join(directory, file), 'utf8').then(JSON.parse)));
  const tokenizer = new Tokenizer(definition, config);
  const session = await InferenceSession.create(path.join(directory, 'model.onnx'), {
    executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1,
  });
  const pad = BigInt(tokenizer.token_to_id(config.pad_token));
  const end = tokenizer.token_to_id(config.eos_token);

  return async (texts, query) => {
    // E5 uses distinct prefixes for questions and documents, in every language.
    const prefix = query ? 'query: ' : 'passage: ';
    const tokens = texts.map(text => {
      const { ids } = tokenizer.encode(prefix + text, { add_special_tokens: true });
      return ids.length <= config.model_max_length ? ids : [...ids.slice(0, config.model_max_length - 1), end];
    });
    const width = Math.max(...tokens.map(ids => ids.length));
    const shape = [texts.length, width];
    const ids = new BigInt64Array(texts.length * width).fill(pad);
    const masks = new BigInt64Array(ids.length);
    for (const [row, sequence] of tokens.entries()) {
      ids.set(sequence.map(BigInt), row * width);
      masks.fill(1n, row * width, row * width + sequence.length);
    }
    const { last_hidden_state: hidden } = await session.run({
      input_ids: new Tensor('int64', ids, shape),
      attention_mask: new Tensor('int64', masks, shape),
      token_type_ids: new Tensor('int64', new BigInt64Array(ids.length), shape),
    });
    const vectors = new Float32Array(texts.length * DIMENSIONS);
    const data = hidden.data;
    for (const [row, sequence] of tokens.entries()) {
      const vector = vectors.subarray(row * DIMENSIONS, (row + 1) * DIMENSIONS);
      for (let token = 0; token < sequence.length; token++) {
        const offset = (row * width + token) * DIMENSIONS;
        for (let column = 0; column < DIMENSIONS; column++) vector[column] += data[offset + column];
      }
      const magnitude = Math.hypot(...vector);
      if (magnitude > 0) for (let column = 0; column < DIMENSIONS; column++) vector[column] /= magnitude;
    }
    return vectors;
  };
}

if (parentPort) {
  let model;
  let queue = Promise.resolve();
  parentPort.on('message', ({ id, texts, query }) => {
    queue = queue.then(async () => {
      try {
        model ||= await loadModel(workerData.directory, () => parentPort.postMessage({ downloading: true }));
        const vectors = await model(texts, query);
        parentPort.postMessage({ id, vectors }, [vectors.buffer]);
      } catch (error) {
        parentPort.postMessage({ id, error: error.message });
      }
    });
  });
}

module.exports = { REVISION, DIMENSIONS };
