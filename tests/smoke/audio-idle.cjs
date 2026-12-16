// Explicit check against a known mono 16 kHz PCM sample and the local Parakeet model.
const { once } = require('node:events');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const { saveReport, workDirectory } = require('../helpers/smoke-session.cjs');
const { AudioPipeline } = require('../../src/speech/pipeline.cjs');

const sample = process.argv[2];
if (!sample) throw Error('Pass a known mono 16 kHz PCM WAV.');
const directory = workDirectory('audio-idle-smoke');
const idleTimeoutMs = 300;
const audio = new AudioPipeline({
  directory, idleTimeoutMs,
  helper: resolve(__dirname, '../fixtures/capture.cjs'),
  worker: resolve(__dirname, '../../src/speech/workers/transcribe.py'),
  python: resolve(__dirname, '../../.venv/bin/python'),
});

async function play(previous) {
  await audio.start();
  const worker = audio.asr;
  if (previous) assert.notEqual(worker.pid, previous.pid);
  const { text } = await audio.transcribe(sample, 'Computer');
  if (previous) assert.equal(text, previous.text);
  else assert.ok(text);
  // Subscribe before stop so a quick worker exit cannot be missed.
  const closed = previous ? null : once(worker, 'close');
  await audio.stop();
  if (closed) {
    await closed;
    assert.throws(() => process.kill(worker.pid, 0));
  }
  return { pid: worker.pid, text };
}

async function verify() {
  const started = Date.now();
  const first = await play();
  const next = await play(first);
  const report = {
    status: 'passed', idleTimeoutMs, firstPid: first.pid, nextPid: next.pid,
    transcriptPreserved: true, elapsedMs: Date.now() - started,
  };
  saveReport(directory, 'result.json', report);
  console.log(report);
}

const timer = setTimeout(() => {
  audio.close();
  process.exitCode = 1;
  console.error('Lifecycle check timed out');
}, 90000);
verify().catch(error => {
  process.exitCode = 1;
  console.error(error);
}).finally(() => {
  clearTimeout(timer);
  audio.close();
});
