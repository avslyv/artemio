const { RATE } = require('./pcm.cjs');

const MAX_DELAY = RATE / 2;
const MAX_LEAD = RATE / 5; // The capture clocks can still have a fixed device offset.
const HOP = 960;
const FILTER_RADIUS = 3;
const MATCH_SCORE = 0.55;
const TRACKED_MATCH_SCORE = 0.50;
const REFLECTION_SEARCH = Math.round(RATE * 0.08);
const MAX_REFLECTIONS = 2;

class PlaybackReference {
  constructor() {
    this.samples = new Float32Array(20 * RATE);
    this.end = null;
  }

  append(at, samples) {
    let start = Math.round(at * RATE);
    if (!Number.isSafeInteger(start) || start < 0 || !samples.length) return;
    if (this.end !== null) {
      if (start < this.end - this.samples.length + samples.length) return;
      if (Math.abs(start - this.end) <= 48) start = this.end;
      const gap = start - this.end;
      if (gap >= this.samples.length) this.samples.fill(0);
      else for (let i = this.end; i < start; i++) this.samples[i % this.samples.length] = 0;
    }
    for (let i = 0; i < samples.length; i++) this.samples[(start + i) % this.samples.length] = samples[i];
    this.end = Math.max(this.end ?? 0, start + samples.length);
  }

  forMicrophone(at, length) {
    const start = Math.round(at * RATE) - MAX_DELAY;
    const size = length + MAX_DELAY + MAX_LEAD;
    if (this.end === null || start + size <= this.end - this.samples.length || start >= this.end) return null;
    const result = new Float32Array(size);
    for (let i = Math.max(0, start, this.end - this.samples.length); i < Math.min(start + size, this.end); i++) {
      result[i - start] = this.samples[i % this.samples.length];
    }
    return result;
  }
}

function correlation(mic, ref, offset, stride, energy) {
  let cross = 0, referenceEnergy = 0;
  for (let i = 0; i < mic.length; i += stride) {
    const sample = ref[offset + i];
    cross += mic[i] * sample;
    referenceEnergy += sample * sample;
  }
  if (referenceEnergy < 1e-8) return 0;
  return Math.abs(cross) / Math.sqrt(energy * referenceEnergy);
}

function refineEcho(mic, ref, offset, from, to) {
  let energy = 0;
  for (const sample of mic) energy += sample * sample;
  if (energy < 1e-5) return null;
  let best = offset, score = 0;
  for (let i = Math.max(from, offset - 3); i <= Math.min(to, offset + 3); i++) {
    const candidate = correlation(mic, ref, i, 1, energy);
    if (candidate > score) { best = i; score = candidate; }
  }
  return { offset: best, score };
}

function matchEcho(mic, ref, from, to) {
  let coarseEnergy = 0;
  for (let i = 0; i < mic.length; i += 8) coarseEnergy += mic[i] ** 2;
  if (coarseEnergy < 1e-5) return null;
  let offset = from, score = 0;
  for (let i = from; i <= to; i += 4) {
    const candidate = correlation(mic, ref, i, 8, coarseEnergy);
    if (candidate > score) { offset = i; score = candidate; }
  }
  return score >= 0.45 ? refineEcho(mic, ref, offset, from, to) : null;
}

function highPass(samples) {
  return samples.map((value, i) => value - (samples[i - 1] ?? value) * 0.9);
}

function echoGain(mic, ref, offset) {
  let cross = 0, energy = 0;
  for (let i = 0; i < mic.length; i++) {
    const playback = ref[offset + i];
    cross += mic[i] * playback;
    energy += playback * playback;
  }
  return Math.max(-4, Math.min(4, cross / energy));
}

function fitEchoPaths(mic, ref, offsets) {
  const count = offsets.length;
  const equations = Array.from({ length: count }, () => new Float64Array(count + 1));
  for (let tap = 0; tap < count; tap++) {
    const row = equations[tap];
    for (let sample = 0; sample < mic.length; sample++) {
      const value = ref[offsets[tap] + sample];
      for (let other = tap; other < count; other++) row[other] += value * ref[offsets[other] + sample];
      row[count] += value * mic[sample];
    }
  }

  // Fit nearby delays jointly. Regularization keeps the fit stable when
  // neighboring playback samples are almost identical.
  const regularization = 1e-4 * Math.max(...equations.map((row, i) => row[i]));
  for (let tap = 0; tap < count; tap++) {
    equations[tap][tap] += regularization;
    for (let other = tap + 1; other < count; other++) equations[other][tap] = equations[tap][other];
  }
  for (let tap = 0; tap < count; tap++) {
    const row = equations[tap];
    for (let other = tap + 1; other < count; other++) {
      const target = equations[other];
      const factor = target[tap] / row[tap];
      for (let column = tap + 1; column <= count; column++) target[column] -= factor * row[column];
    }
  }
  const gains = new Float64Array(count);
  for (let tap = count - 1; tap >= 0; tap--) {
    const row = equations[tap];
    let remaining = row[count];
    for (let other = tap + 1; other < count; other++) remaining -= row[other] * gains[other];
    gains[tap] = remaining / row[tap];
  }
  return offsets.map((offset, index) => ({ offset, gain: Math.max(-4, Math.min(4, gains[index])) }));
}

function echoOffsets(mic, ref, offset, first, last) {
  const gain = echoGain(mic, ref, offset);
  const offsets = [offset];
  const residual = mic.map((sample, i) => sample - ref[offset + i] * gain);
  const from = Math.max(first, offset - REFLECTION_SEARCH);
  const to = Math.min(last, offset + REFLECTION_SEARCH);

  // Start with the strongest path. Search nearby in the residual for reflections
  // and require a stronger match before subtracting any additional copy.
  for (let reflectionCount = 0; reflectionCount < MAX_REFLECTIONS; reflectionCount++) {
    const reflection = matchEcho(residual, ref, from, to);
    if (!reflection || reflection.score < 0.6 || offsets.some(offset => Math.abs(offset - reflection.offset) < 4)) break;
    const gain = echoGain(residual, ref, reflection.offset);
    offsets.push(reflection.offset);
    for (let sample = 0; sample < residual.length; sample++) residual[sample] -= ref[reflection.offset + sample] * gain;
  }
  const filterStart = Math.max(first, offset - FILTER_RADIUS);
  const filterEnd = Math.min(last, offset + FILTER_RADIUS);
  for (let tap = filterStart; tap <= filterEnd; tap++) if (tap !== offset) offsets.push(tap);
  return offsets;
}

// Estimate the delayed playback paths on overlapping windows. Subtract only
// correlated audio so independent speech on the microphone survives double-talk.
function suppressEcho(microphone, reference) {
  if (!reference.some(value => Math.abs(value) >= 0.002)) {
    return { samples: microphone, changed: false, silent: false };
  }
  const mic = highPass(microphone);
  const ref = highPass(reference);
  const echo = new Float32Array(mic.length);
  let delay, changed = false;
  for (let center = 0; center < mic.length + HOP; center += HOP) {
    const start = Math.max(0, center - HOP);
    const end = Math.min(mic.length, center + HOP);
    if (end - start < HOP / 2) continue;
    const block = mic.subarray(start, end);
    const last = start + MAX_DELAY + MAX_LEAD;
    let match;
    const trackedOffset = delay === undefined ? undefined : start + MAX_DELAY - delay;
    if (trackedOffset !== undefined) match = refineEcho(block, ref, trackedOffset, start, last);
    if (!match || match.score < TRACKED_MATCH_SCORE) {
      if (trackedOffset !== undefined) {
        match = matchEcho(block, ref, Math.max(start, trackedOffset - 128), Math.min(last, trackedOffset + 128));
      }
      if (!match || match.score < MATCH_SCORE) match = matchEcho(block, ref, start, last);
      if (!match || match.score < MATCH_SCORE) continue;
    }
    if (match.score >= MATCH_SCORE) delay = start + MAX_DELAY - match.offset;
    const offsets = echoOffsets(block, ref, match.offset, start, last);
    for (const { offset, gain } of fitEchoPaths(block, ref, offsets)) {
      for (let i = start; i < end; i++) {
        const weight = 1 - Math.abs(i - center) / HOP;
        echo[i] += reference[offset + i - start] * gain * weight;
      }
    }
    changed = true;
  }
  if (!changed) return { samples: microphone, changed, silent: false };
  const samples = microphone.map((sample, i) => sample - echo[i]);
  // Keep even a short standalone near-end utterance.
  let voiced = 0;
  for (let start = 0; start + 320 <= samples.length; start += 320) {
    let energy = 0;
    for (let i = start; i < start + 320; i++) energy += samples[i] ** 2;
    if (energy / 320 > 0.004 ** 2) voiced += 320;
  }
  return { samples, changed, silent: voiced < RATE / 10 };
}

module.exports = { PlaybackReference, suppressEcho };
