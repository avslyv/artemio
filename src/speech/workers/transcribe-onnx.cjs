const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { SpeechModel, localEngine } = require('../speech-model.cjs');
const { textMessage } = require('../../shared/i18n.js');

const emit = message => process.stdout.write(`${JSON.stringify(message)}\n`);

async function main() {
  const cache = process.argv[2];
  const engine = localEngine(process.env.ARTEMIO_SPEECH_ENGINE);
  const whisper = engine === 'whisper';
  const modelPath = process.env.ARTEMIO_SPEECH_MODEL_PATH || (engine === 'parakeet' && process.env.ARTEMIO_PARAKEET_MODEL_PATH);
  if (!cache && !modelPath) throw new Error('Missing speech model cache directory.');
  const sherpa = require('sherpa-onnx-node');
  const { readWaveFromBinary } = require('sherpa-onnx-node/addon.js');
  const model = new SpeechModel({ cache: cache || path.dirname(modelPath), engine, useMlx: false });
  const directory = modelPath || await model.prepare();
  const file = name => path.join(directory, name);
  const featureDim = { whisper: 128, parakeet: 80, gigaam: 64 }[engine];
  const modelConfig = {
    tokens: file(whisper ? 'turbo-tokens.txt' : 'tokens.txt'),
    provider: 'cpu',
    numThreads: Math.min(4, os.availableParallelism()),
  };
  if (whisper) {
    const language = process.env.ARTEMIO_WHISPER_LANGUAGE;
    modelConfig.whisper = {
      encoder: file('turbo-encoder.int8.onnx'),
      decoder: file('turbo-decoder.int8.onnx'),
      language: language === 'ru' || language === 'en' ? language : '',
      task: 'transcribe',
    };
  } else if (engine === 'gigaam') {
    modelConfig.nemoCtc = { model: file('model.int8.onnx') };
  } else {
    modelConfig.transducer = Object.fromEntries(['encoder', 'decoder', 'joiner'].map(name => [name, file(`${name}.int8.onnx`)]));
  }
  emit({ type: 'status', message: textMessage('Loading {model} locally…', { model: model.name }) });
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim },
    modelConfig,
    decodingMethod: 'greedy_search',
  });
  emit({ type: 'ready', model: model.info.model });
  for await (const line of createInterface({ input: process.stdin })) {
    let request;
    try {
      request = JSON.parse(line);
      const start = performance.now();
      // Node opens Unicode paths on Windows and provides a V8-owned sample buffer in Electron.
      const waveform = readWaveFromBinary(await fs.readFile(request.path), false);
      if (!waveform?.samples?.length || waveform.sampleRate !== 16000) throw new Error('Use a mono WAV recording with 16-bit PCM audio at 16 kHz.');
      const stream = recognizer.createStream();
      stream.acceptWaveform(waveform);
      recognizer.decode(stream);
      emit({ type: 'transcript', id: request.id, source: request.source || 'Computer',
        text: recognizer.getResult(stream).text.trim(), seconds: Math.round(performance.now() - start) / 1000 });
    } catch (error) {
      emit({ type: 'error', id: request?.id, message: error.message });
    }
  }
}

main().catch(error => { emit({ type: 'fatal', message: error.message }); process.exitCode = 1; });
