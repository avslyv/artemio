const { audioFixture, settled } = require('./helpers/audio-fixture.cjs');
const { AudioPipeline } = require('../src/speech/pipeline.cjs');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const test = require('node:test');

test('A default pipeline retains the speech model for 45 minutes of inactivity', () => {
  const minutes = new AudioPipeline({}).idleTimeoutMs / 60_000;
  assert.equal(minutes, 45);
});

const idleTimeoutMs = 80;
async function listen(t, options) {
  const fixture = await audioFixture(t, { idleTimeoutMs });
  await fixture.audio.start(options);
  return { ...fixture, original: fixture.audio.asr };
}

const unloaded = audio => settled(() => !audio.asr && !audio.unloading);

test('Resuming within the grace period keeps the same speech process past its idle deadline', async t => {
  const { audio, original } = await listen(t);
  await audio.stop();
  await delay(idleTimeoutMs / 4);
  await audio.start();
  await delay(idleTimeoutMs + 70);
  assert.equal(audio.asr, original);
  assert.ok(original.pid);
  assert.equal(audio.listening, true);
  assert.equal(audio.unloading, undefined);
});

test('The next Listen session starts a new worker and tags both transcripts with the same chat', async t => {
  const sessionId = 'same-chat';
  const { audio, events, original } = await listen(t, { sessionId });
  await audio.flush();
  await audio.stop();
  await unloaded(audio);
  assert.throws(() => process.kill(original.pid, 0));
  await audio.start({ sessionId });
  assert.notEqual(audio.asr.pid, original.pid);
  await audio.flush();
  assert.equal(events.transcript.length, 2);
  for (const segment of events.transcript) {
    assert.equal(segment.sessionId, sessionId);
    assert.equal(segment.text, 'preserved speech');
  }
});

test('Pending recognition delays the idle countdown until the final words arrive', async t => {
  const { audio, events, original } = await listen(t);
  const transcription = audio.flush();
  await settled(() => audio.pending.size === 1);
  const pause = audio.stop();
  await delay(idleTimeoutMs + 40);
  assert.equal(audio.asr, original);
  assert.equal(audio.pending.size, 1);
  await Promise.all([pause, transcription]);
  assert.equal(events.transcript.at(-1).text, 'preserved speech');
  assert.equal(audio.asr, original);
  await unloaded(audio);
});

test('Listen requested mid-unload starts a usable worker after the previous one exits', async t => {
  const { audio, original } = await listen(t);
  await audio.stop();
  await settled(() => audio.unloading);
  await audio.start();
  assert.notEqual(audio.asr.pid, original.pid);
  assert.equal(audio.listening, true);
  await audio.flush();
});
