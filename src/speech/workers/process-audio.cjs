const { parentPort, workerData } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { PlaybackReference, suppressEcho } = require('../echo.cjs');
const { RATE, decodePcm, readWav, writeWav } = require('../pcm.cjs');
const { SpeakerDiarization } = require('../diarization.cjs');
const { downloadModelFile } = require('./model-download.cjs');

const MODELS = [
  ['pyannote-segmentation-3.0.onnx',
    'https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/9403a6902bb58e3d5ae8c7e77c3422de279db2e0/model.onnx',
    5992913, '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079'],
  ['wespeaker_en_voxceleb_resnet34_LM.onnx',
    'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34_LM.onnx',
    26530589, 'ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b'],
];

let reference = new PlaybackReference();
let diarizer, loading, firstSpeaker = 1, scope = Symbol('unset');
const emit = message => parentPort.postMessage(message);

function prepareDiarization() {
  if (diarizer || loading) return;
  loading = (async () => {
    const directory = path.join(workerData.cache, 'diarization');
    await fs.mkdir(directory, { recursive: true });
    const models = await Promise.all(MODELS.map(async ([name, url, size, hash]) => {
      const target = path.join(directory, name);
      if ((await fs.stat(target).catch(() => null))?.size !== size) await downloadModelFile(url, target, [size, hash]);
      return target;
    }));
    diarizer = new SpeakerDiarization(require('sherpa-onnx-node'), ...models);
    diarizer.reset(firstSpeaker);
    emit({ type: 'diarization-ready' });
  })().catch(error => emit({ type: 'diarization-error', message: error.message })).finally(() => { loading = null; });
}

parentPort.on('message', ({ type, id, file, at, pcm, diarization, speaker, sessionId }) => {
  if (type === 'setup') {
    reference = new PlaybackReference();
    if (sessionId !== scope) {
      scope = sessionId;
      firstSpeaker = speaker;
      diarizer?.reset(firstSpeaker);
    }
    if (diarization) prepareDiarization();
    return;
  }
  if (type === 'reference') {
    reference.append(at, decodePcm(Buffer.from(pcm, 'base64')));
    return;
  }
  try {
    const samples = readWav(readFileSync(file));
    if (type === 'echo') {
      const playback = reference.forMicrophone(at, samples.length);
      const result = playback && suppressEcho(samples, playback);
      emit({ id, skip: result?.silent, audio: result?.changed && !result.silent ? writeWav(result.samples) : undefined });
    } else {
      const turns = diarizer?.turns(samples) || [];
      emit({ id, turns: turns.map(({ start, end, speaker }) => ({
        speaker, offset: start / RATE, duration: (end - start) / RATE,
        audio: turns.length > 1 ? writeWav(samples.subarray(start, end)) : undefined,
      })) });
    }
  } catch (error) {
    emit({ id, error: error.message });
  }
});
