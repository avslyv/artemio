const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { errorNotice } = require('../shared/errors.cjs');
const { interfaceLocales } = require('../shared/i18n.js');
const { downloadModelFile } = require('./workers/model-download.cjs');

const ONNX = {
  model: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  revision: 'ed5d745623472f97cfc2e6c2916ee248798fc5a8',
  files: {
    'decoder.int8.onnx': [11845274, '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'],
    'encoder.int8.onnx': [652282294, '1afbe69c1ffdabee94755f42e4daf1d93549131a3da11356bda84fcef0f2c479'],
    'joiner.int8.onnx': [6355277, 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'],
    'tokens.txt': [93939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
  },
};
const MLX = {
  model: 'mlx-community/parakeet-tdt-0.6b-v3',
  revision: 'ed2b7e8c15f9aaa0b5772e2efb986255eaef7e15',
  files: {
    'config.json': [244093, 'f320f1292511f34ec47f513755fe20fd01dbfc09a925d42730e66059a6e1ef4c'],
    'model.safetensors': [2508288736, '05e01c7f396c298cf7d23f61da7b504adeab698f0aaeafd9c82d198625464592'],
  },
};
const WHISPER_ONNX = {
  model: 'csukuangfj/sherpa-onnx-whisper-turbo',
  revision: '2ca6ff69fc878651b770880507669577ac41c2ff',
  files: {
    'turbo-encoder.int8.onnx': [674716297, 'b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b'],
    'turbo-decoder.int8.onnx': [361080764, '20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547'],
    'turbo-tokens.txt': [816730, 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'],
  },
};
const WHISPER_MLX = {
  model: 'mlx-community/whisper-large-v3-turbo',
  revision: 'a4aaeec0636e6fef84abdcbe3544cb2bf7e9f6fb',
  files: {
    'config.json': [268, 'b34fc29e4e11e0a25e812775dd67f4dd16fc2c8eb43d28ae25ff7d660ecb6379'],
    'weights.safetensors': [1613977612, '951ed3fc1203e6a62467abb2144a96ce7eafca8fa77e3704fdb8635ff3e7f8a6'],
  },
};
const GIGAAM_ONNX = {
  model: 'ai-babai/gigaam-v4-onnx',
  revision: 'd39e2a200f596315acef7003d246b65a73e9a327',
  filePrefix: 'ctc-e2e/',
  files: {
    'model.int8.onnx': [242080937, '0f61ec8ca69517cb68e24531c5000053b80ab84cf7071cc294571edfae493462'],
    'tokens.txt': [843, 'c6a37fab667d53c37e66835c90083808daa116c3993c5e93ce518b5a3896de6e'],
  },
};
// tinyasr (https://github.com/dkaraush/tinyasr) ships .gz files on GitHub, not Hugging Face.
// Each spec: [gzSize, gzSha256, plainSize, plainSha256]. The worker (native/tinyasr)
// loads the uncompressed .tzf + Silero VAD and uses tinylid to pick en/ru/uk per segment.
const TINYASR = {
  model: 'dkaraush/tinyasr',
  revision: '8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0',
  download: 'github',
  files: {
    'en-ru-uk.tzf': [33400935, '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53', 38257705, '78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69'],
    'silero_vad.onnx': [1936861, '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', 2204103, 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31'],
    'tinylid.bin': [3878012, '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79', 4443098, 'fd4535843d26625a3267b5ca269e145007c62188da718672930bb409653e64bc'],
  },
};
const MODELS = {
  whisper: { name: 'Whisper large-v3-turbo', mlx: WHISPER_MLX, onnx: WHISPER_ONNX },
  parakeet: { name: 'Parakeet TDT v3', mlx: MLX, onnx: ONNX },
  gigaam: { name: 'GigaAM v4', onnx: GIGAAM_ONNX },
  // The Rust worker is built and shipped for macOS and Windows; on
  // Linux the engine is not offered instead of failing at spawn time.
  ...(['darwin', 'win32'].includes(process.platform) ? { tinyasr: { name: 'tinyASR en-ru-uk', onnx: TINYASR } } : {}),
};
const LOCAL_ENGINES = Object.keys(MODELS);
const SUPPORTED_ENGINES = [...LOCAL_ENGINES, 'codex'];
const WHISPER_LANGUAGES = ['auto', ...interfaceLocales.filter(item => item.whisper).map(item => item.id)];
const localEngine = engine => LOCAL_ENGINES.includes(engine) ? engine : 'parakeet';
const modelName = engine => MODELS[localEngine(engine)].name;

function mlxSnapshot({ model, revision }) {
  const { HF_HUB_CACHE, HUGGINGFACE_HUB_CACHE, HF_HOME, XDG_CACHE_HOME } = process.env;
  const home = HF_HOME || path.join(XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'huggingface');
  const hub = HF_HUB_CACHE || HUGGINGFACE_HUB_CACHE || path.join(home, 'hub');
  return path.join(hub, `models--${model.replace('/', '--')}`, 'snapshots', revision);
}

async function missingFiles(directory, files) {
  const scanned = await Promise.all(files.map(async ([name, spec]) => {
    const local = await fs.stat(path.join(directory, name)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    return local?.isFile() && local.size === spec[0] ? null : [name, spec];
  }));
  return scanned.filter(Boolean);
}

class SpeechModel {
  constructor({ cache, engine = 'parakeet', useMlx = process.platform === 'darwin', onChange = () => {} }) {
    const model = MODELS[localEngine(engine)];
    this.info = useMlx && model.mlx && engine !== 'tinyasr' ? model.mlx : model.onnx;
    this.useMlx = this.info === model.mlx;
    this.name = model.name;
    this.directory = path.resolve(cache, `${this.info.model.split('/')[1]}-${this.info.revision.slice(0, 7)}`);
    this.onChange = onChange;
    this.controller = new AbortController();
    this.status = null;
  }

  setStatus(status) {
    const visibilityChanged = Boolean(this.status) !== Boolean(status);
    this.status = status;
    this.onChange(visibilityChanged);
  }

  prepare() {
    this.pending ||= this.findOrDownload().catch(error => {
      this.pending = null;
      if (!this.controller.signal.aborted) {
        this.setStatus({ phase: 'failed', error: errorNotice(error, 'Check your connection and try downloading again.') });
      }
      throw error;
    });
    return this.pending;
  }

  async cachedPath() {
    const entries = Object.entries(this.info.files);
    if (this.info.download === 'github') {
      const missing = await Promise.all(entries.map(async ([name, spec]) => {
        const local = await fs.stat(path.join(this.directory, name)).catch(() => null);
        return !local?.isFile() || local.size !== spec[2];
      }));
      return missing.every(value => !value) ? this.directory : undefined;
    }
    if (!(await missingFiles(this.directory, entries)).length) return this.directory;
    if (!this.useMlx) return;
    const snapshot = mlxSnapshot(this.info);
    if (!(await missingFiles(snapshot, entries)).length) return snapshot;
  }

  async findOrDownload() {
    if (this.info.download === 'github') return this.findOrDownloadGithub();
    const { model, revision, files, filePrefix = '' } = this.info;
    const entries = Object.entries(files);
    const missing = await missingFiles(this.directory, entries);
    if (!missing.length) {
      if (this.status) this.setStatus(null);
      return this.directory;
    }
    if (this.useMlx) {
      const snapshot = mlxSnapshot(this.info);
      if (!(await missingFiles(snapshot, entries)).length) {
        if (this.status) this.setStatus(null);
        return snapshot;
      }
    }
    const total = entries.reduce((sum, [, [size]]) => sum + size, 0);
    let completed = total - missing.reduce((sum, [, [size]]) => sum + size, 0);
    const publish = downloaded => this.setStatus({ phase: 'downloading', downloaded, total });
    publish(completed);
    await fs.mkdir(this.directory, { recursive: true });
    let lastUpdate = -Infinity;
    for (const [file, spec] of missing) {
      try {
        await downloadModelFile(`https://huggingface.co/${model}/resolve/${revision}/${filePrefix}${file}`, path.join(this.directory, file), spec, {
          signal: this.controller.signal,
          onProgress: bytes => {
            const now = performance.now();
            if (now - lastUpdate < 200) return;
            lastUpdate = now;
            publish(Math.min(completed + bytes, total - 1));
          },
        });
      } catch (error) {
        throw new Error(`Could not download ${this.name} (${file}): ${error.message}`, { cause: error });
      }
      completed += spec[0];
      publish(completed);
    }
    this.setStatus(null);
    return this.directory;
  }

  async findOrDownloadGithub() {
    const { model, revision, files } = this.info;
    const entries = Object.entries(files);
    const missing = [];
    for (const [file, spec] of entries) {
      const local = await fs.stat(path.join(this.directory, file)).catch(() => null);
      if (!local?.isFile() || local.size !== spec[2]) missing.push([file, spec]);
    }
    if (!missing.length) {
      if (this.status) this.setStatus(null);
      return this.directory;
    }
    const total = entries.reduce((sum, [, [, , plainSize]]) => sum + plainSize, 0);
    let completed = total - missing.reduce((sum, [, spec]) => sum + spec[2], 0);
    const publish = downloaded => this.setStatus({ phase: 'downloading', downloaded, total });
    publish(completed);
    await fs.mkdir(this.directory, { recursive: true });
    for (const [file, spec] of missing) {
      try {
        const target = path.join(this.directory, file);
        const gz = `${target}.gz`;
        await downloadModelFile(`https://raw.githubusercontent.com/${model}/${revision}/models/${file}.gz`, gz, spec.slice(0, 2), { signal: this.controller.signal });
        const { gunzip } = await import('node:zlib');
        const { promisify } = await import('node:util');
        const { createHash } = await import('node:crypto');
        const plain = await promisify(gunzip)(await fs.readFile(gz));
        if (plain.length !== spec[2] || createHash('sha256').update(plain).digest('hex') !== spec[3]) {
          throw new Error('Model checksum mismatch after decompression');
        }
        await fs.writeFile(target, plain);
        await fs.rm(gz, { force: true });
      } catch (error) {
        throw new Error(`Could not download ${this.name} (${file}): ${error.message}`, { cause: error });
      }
      completed += spec[2];
      publish(completed);
    }
    this.setStatus(null);
    return this.directory;
  }

  close() {
    this.controller.abort();
    return this.pending?.catch(() => {});
  }
}

module.exports = { SpeechModel, LOCAL_ENGINES, SUPPORTED_ENGINES, WHISPER_LANGUAGES, localEngine, modelName };
