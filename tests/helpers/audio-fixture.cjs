const { AudioPipeline } = require('../../src/speech/pipeline.cjs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

async function settled(predicate) {
  const started = performance.now();
  while (!predicate()) {
    if (performance.now() - started > 3000) throw new Error('Audio lifecycle did not settle');
    await delay(10);
  }
}

async function audioFolder(t) {
  const folder = await mkdtemp(join(tmpdir(), 'artemio-audio-test-'));
  t.after(() => rm(folder, { force: true, recursive: true }));
  return folder;
}

async function writeSample(folder) {
  const file = join(folder, 'segment.wav');
  await writeFile(file, 'RIFF fixture');
  return file;
}

async function audioFixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'artemio-pipeline-'));
  const fixtures = join(__dirname, '../fixtures');
  const audio = new AudioPipeline({
    directory, startupTimeout: 2000, helper: join(fixtures, 'capture.cjs'),
    workerLaunch: { command: process.execPath, args: [join(fixtures, 'asr.cjs')] },
    ...options,
  });
  const events = { problem: [], status: [], transcript: [], listening: [] };
  for (const [type, records] of Object.entries(events)) {
    audio.on(type, event => records.push(event));
  }
  t.after(async () => {
    try {
      await audio.stop();
    } finally {
      audio.close();
      await settled(() => !audio.asr && !audio.capture);
      await rm(directory, { force: true, recursive: true });
    }
  });
  return { audio, events };
}

module.exports = { audioFixture, audioFolder, writeSample, settled };
