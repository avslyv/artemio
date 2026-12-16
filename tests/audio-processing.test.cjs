const test = require('node:test');
const assert = require('node:assert/strict');
const { PlaybackReference, suppressEcho } = require('../src/speech/echo.cjs');
const { RATE, readWav, writeWav } = require('../src/speech/pcm.cjs');
const { SpeakerDiarization } = require('../src/speech/diarization.cjs');

function speechLike(seed, length) {
  let low = 0, smooth = 0;
  return Float32Array.from({ length }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    low = 0.8 * low + 0.2 * (seed / 2 ** 31 - 1);
    smooth = 0.65 * smooth + 0.35 * low;
    return smooth * (0.25 + 0.15 * Math.sin(i / 1100));
  });
}

test('playback reference follows capture timestamps and suppresses delayed echo while retaining local speech', () => {
  const reference = new PlaybackReference();
  const playback = speechLike(42, RATE * 2);
  const start = 100;
  for (let i = 0; i < playback.length; i += 320) {
    reference.append(start + i / RATE, playback.subarray(i, i + 320));
  }
  const at = start + 0.3;
  const length = RATE;
  const aligned = reference.forMicrophone(at, length);
  const echo = Float32Array.from({ length }, (_, i) => 0.7 * playback[4800 - 1573 + i]);
  assert.equal(suppressEcho(echo, aligned).silent, true);

  const voice = speechLike(79, length);
  const clean = suppressEcho(voice, aligned);
  assert.equal(clean.changed, false);

  const near = voice.map(value => value * 0.4);
  const mixed = echo.map((value, i) => value + near[i]);
  const cleaned = suppressEcho(mixed, aligned);
  assert.equal(cleaned.silent, false);
  assert.ok(cleaned.samples.reduce((sum, value, i) => sum + (value - near[i]) ** 2, 0)
    < 0.12 * echo.reduce((sum, value) => sum + value ** 2, 0));
});

test('echo suppression removes overlapping reflections without discarding local speech', () => {
  const length = RATE * 2;
  const reference = speechLike(42, length + RATE * 0.7);
  const echo = Float32Array.from({ length }, (_, i) =>
    0.65 * reference[i + 6400] + 0.36 * reference[i + 5964] - 0.16 * reference[i + 5223]);
  const voice = speechLike(79, length).map(sample => sample * 0.25);
  const mixed = echo.map((sample, i) => sample + voice[i]);
  const energy = samples => samples.reduce((sum, sample) => sum + sample ** 2, 0);

  assert.equal(suppressEcho(echo, reference).silent, true, 'reflections alone should not reach speech recognition');
  const cleaned = suppressEcho(mixed, reference);
  assert.equal(cleaned.silent, false);
  assert.ok(energy(cleaned.samples.map((sample, i) => sample - voice[i])) < 0.06 * energy(echo));
});

test('playback filtered by the microphone path does not reach speech recognition as local speech', () => {
  const length = RATE * 2;
  const reference = speechLike(13, length + RATE * 0.7);
  const echo = Float32Array.from({ length }, (_, i) =>
    0.13 * reference[i + 6400] + 0.26 * reference[i + 6401] +
    0.17 * reference[i + 6402] + 0.09 * reference[i + 6403]);
  assert.equal(suppressEcho(echo, reference).silent, true);

  const voice = speechLike(79, length).map(sample => sample * 0.25);
  const mixed = echo.map((sample, i) => sample + voice[i]);
  const cleaned = suppressEcho(mixed, reference);
  assert.equal(cleaned.silent, false);
  const residual = cleaned.samples.reduce((sum, sample, i) => sum + (sample - voice[i]) ** 2, 0);
  assert.ok(residual < 0.03 * echo.reduce((sum, sample) => sum + sample ** 2, 0));
});

test('echo suppression tracks a small delay change when playback becomes broadband', () => {
  const length = RATE * 2;
  const transition = Math.round(RATE / 3);
  const reference = speechLike(149, length + RATE * 0.7);
  let seed = 41;
  for (let i = 6400 + transition; i < reference.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    reference[i] = 0.11 * (seed / 2 ** 31 - 1);
  }
  const echo = Float32Array.from({ length }, (_, i) => 0.62 * reference[i + (i < transition ? 6400 : 6398)]);
  assert.equal(suppressEcho(echo, reference).silent, true);
});

test('PCM slicing round-trips signed 16-bit samples', () => {
  const samples = Float32Array.of(-1, -0.5, 0, 0.25, 32767 / 32768);
  assert.deepEqual(readWav(writeWav(samples)), samples);
});

test('Speech input rejects stereo, mismatched sample rates and non-PCM WAV data', () => {
  for (const [offset, value] of [[22, 2], [24, 8000], [20, 3], [34, 8]]) {
    const bytes = writeWav(Float32Array.of(0, -0.5, 0.5));
    bytes.writeUInt16LE(value, offset);
    assert.throws(() => readWav(bytes), /mono WAV.*16-bit PCM.*16 kHz/);
  }
});

function diarizationRuntime(process, compute) {
  return {
    OfflineSpeakerDiarization: class {
      process(samples) { return process(samples); }
    },
    SpeakerEmbeddingExtractor: class {
      createStream() {
        return { acceptWaveform({ samples }) { this.samples = samples; }, inputFinished() {} };
      }
      isReady() { return true; }
      compute({ samples }, externalBuffer) {
        assert.equal(externalBuffer, false);
        return compute(samples);
      }
    },
  };
}

test('diarization partitions a clip once and maps local labels to consistent speaker numbers', () => {
  const runtime = diarizationRuntime(samples => {
    if (samples.length === 2 * RATE) return [{ start: 0.1, end: 1.9, speaker: 0 }];
    return [
      { start: 0.1, end: 2.1, speaker: 0 },
      { start: 2, end: 5.3, speaker: 1 },
      { start: 5.4, end: 7.1, speaker: 0 },
    ];
  }, samples => samples[samples.length >> 1] > 0 ? Float32Array.of(1, 0) : Float32Array.of(0, 1));
  const diarizer = new SpeakerDiarization(runtime);
  diarizer.reset(4);
  const mixed = new Float32Array(8 * RATE).fill(0.1);
  mixed.fill(-0.1, 2.05 * RATE, 5.3 * RATE);
  const turns = diarizer.turns(mixed);
  const [first, second, third] = turns;
  assert.equal(first.speaker, 4);
  assert.equal(first.speaker, third.speaker);
  assert.equal(second.speaker, 5);
  assert.deepEqual([first.start, first.end, second.end, third.end], [0, second.start, third.start, mixed.length]);
  assert.equal(diarizer.turns(new Float32Array(2 * RATE).fill(-0.1))[0].speaker, second.speaker);
});

test('one known voice split into two local clusters keeps one speaker number', () => {
  const diarizer = new SpeakerDiarization(diarizationRuntime(samples => samples.length === 4 * RATE
    ? [{ start: 0, end: 4, speaker: 0 }]
    : [{ start: 0, end: 1.2, speaker: 0 }, { start: 1.3, end: 3.5, speaker: 1 }],
  () => Float32Array.of(1, 0)));
  assert.equal(diarizer.turns(new Float32Array(4 * RATE))[0].speaker, 1);
  assert.deepEqual(diarizer.turns(new Float32Array(3.5 * RATE)), [{ start: 0, end: 3.5 * RATE, speaker: 1 }]);
});

test('brief or ambiguous computer speech does not reserve a speaker number', () => {
  const diarizer = new SpeakerDiarization(diarizationRuntime(samples => [{ start: 0, end: samples.length / RATE, speaker: 0 }],
    samples => [Float32Array.of(1, 0), Float32Array.of(0, 1), Float32Array.of(0.48, 0.877)][samples[0]]));
  const clip = (seconds, voice) => diarizer.turns(new Float32Array(seconds * RATE).fill(voice))[0].speaker;
  assert.equal(clip(4, 0), 1);
  assert.equal(clip(1, 1), undefined);
  assert.equal(clip(4, 2), undefined);
  assert.equal(clip(4, 1), 2);
  assert.equal(clip(1, 1), 2);
});
