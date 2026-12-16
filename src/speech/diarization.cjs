const { RATE } = require('./pcm.cjs');

const MIN_EMBEDDING_SAMPLES = 0.6 * RATE;
const MIN_NEW_SPEAKER_SAMPLES = 3 * RATE;
const MATCH_SIMILARITY = 0.55;
const STRONG_SIMILARITY = 0.75;
const DISTINCT_SIMILARITY = 0.40;
const MATCH_MARGIN = 0.08;

class SpeakerDiarization {
  constructor({ OfflineSpeakerDiarization, SpeakerEmbeddingExtractor }, segmentationModel, embeddingModel) {
    const embedding = { model: embeddingModel, numThreads: 2, provider: 'cpu' };
    this.model = new OfflineSpeakerDiarization({
      segmentation: { pyannote: { model: segmentationModel }, numThreads: 2, provider: 'cpu' },
      embedding,
      clustering: { numClusters: -1, threshold: 0.5 },
      minDurationOn: 0.3,
      minDurationOff: 0.35,
    });
    this.extractor = new SpeakerEmbeddingExtractor(embedding);
    this.reset(1);
  }

  reset(firstSpeaker) {
    this.nextSpeaker = firstSpeaker;
    this.centroids = new Map();
  }

  embedding(samples) {
    const stream = this.extractor.createStream();
    stream.acceptWaveform({ samples, sampleRate: RATE });
    stream.inputFinished();
    if (!this.extractor.isReady(stream)) return null;
    // Electron does not allow the native addon's external ArrayBuffers.
    const vector = this.extractor.compute(stream, false);
    const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    return length > 0 ? vector.map(value => value / length) : null;
  }

  identify(vector, length, used) {
    let best, similarity = -Infinity, second = -Infinity;
    for (const [speaker, centroid] of this.centroids) {
      const score = centroid.reduce((sum, value, i) => sum + value * vector[i], 0);
      if (score > similarity) {
        second = similarity;
        similarity = score;
        best = speaker;
      } else {
        second = Math.max(second, score);
      }
    }
    const enoughAudio = length >= MIN_NEW_SPEAKER_SAMPLES;
    if (similarity < MATCH_SIMILARITY) {
      if (!enoughAudio || similarity >= DISTINCT_SIMILARITY || this.centroids.size >= 32) return undefined;
      const speaker = this.nextSpeaker++;
      this.centroids.set(speaker, vector);
      return speaker;
    }
    // The local model can split a single voice. A short cluster or one that
    // duplicates an assigned identity needs a stronger match.
    const alreadyAssigned = used.has(best);
    if (similarity - second < MATCH_MARGIN || ((!enoughAudio || alreadyAssigned) && similarity < STRONG_SIMILARITY)) return undefined;
    if (enoughAudio && !alreadyAssigned && similarity >= STRONG_SIMILARITY) {
      const updated = this.centroids.get(best).map((value, i) => 0.8 * value + 0.2 * vector[i]);
      const norm = Math.sqrt(updated.reduce((sum, value) => sum + value * value, 0));
      this.centroids.set(best, updated.map(value => value / norm));
    }
    return best;
  }

  turns(samples) {
    if (samples.length < MIN_EMBEDDING_SAMPLES) return [];
    const regions = this.model.process(samples).map(({ start, end, speaker }) => ({
      start: Math.max(0, Math.round(start * RATE)), end: Math.min(samples.length, Math.round(end * RATE)), speaker,
    })).filter(region => region.end > region.start).sort((a, b) => a.start - b.start || b.end - a.end);
    const turns = [];
    for (const region of regions) {
      const last = turns.at(-1);
      if (last?.speaker === region.speaker) last.end = Math.max(last.end, region.end);
      else if (!last || region.end > last.end) {
        // Partition overlaps once. The recognizer receives a contiguous timeline
        // and does not transcribe the overlapping PCM twice.
        if (last && region.start < last.end) {
          last.end = region.start = Math.round((last.end + region.start) / 2);
        }
        turns.push(region);
      }
    }
    const clusters = new Map();
    for (const turn of turns) {
      const audio = samples.subarray(turn.start, turn.end);
      if (!clusters.has(turn.speaker)) clusters.set(turn.speaker, { speaker: turn.speaker, clips: [], length: 0 });
      const cluster = clusters.get(turn.speaker);
      cluster.clips.push(audio);
      cluster.length += audio.length;
    }
    const identities = new Map(), used = new Set();
    for (const { speaker, clips, length } of [...clusters.values()].sort((a, b) => b.length - a.length)) {
      if (length < MIN_EMBEDDING_SAMPLES) continue;
      let audio = clips[0];
      if (clips.length > 1) {
        audio = new Float32Array(length);
        let offset = 0;
        for (const clip of clips) { audio.set(clip, offset); offset += clip.length; }
      }
      const vector = this.embedding(audio);
      const id = vector && this.identify(vector, length, used);
      if (!id) continue;
      identities.set(speaker, id);
      used.add(id);
    }

    // Keep the whole utterance, including any speech missed by the segmentation model.
    const labeled = [];
    for (const [index, turn] of turns.entries()) {
      const end = index + 1 < turns.length ? Math.round((turn.end + turns[index + 1].start) / 2) : samples.length;
      const speaker = identities.get(turn.speaker);
      const previous = labeled.at(-1);
      if (speaker !== undefined && previous?.speaker === speaker) previous.end = end;
      else labeled.push({ start: previous?.end ?? 0, end, speaker });
    }
    return labeled;
  }
}

module.exports = { SpeakerDiarization };
