const fs = require('node:fs/promises');

async function* transcribeCapturedSegment({ path: file, source, at, duration, voicedDuration, speechEndedAt }, { processing, echo, diarization, transcribe }) {
  const temporary = [];
  try {
    let parts = [{}];
    if (echo && source === 'Me') {
      const cleaned = await processing?.process('echo', file, at);
      if (cleaned?.skip) return;
      if (cleaned?.audio) parts = [{ audio: cleaned.audio }];
    }
    if (diarization && source === 'Computer') {
      const labeled = await processing?.process('diarization', file, at);
      if (labeled?.turns.length) parts = labeled.turns;
    }
    try {
      for (const [index, part] of parts.entries()) {
        if (!part.audio) continue;
        part.file = `${file}.processed-${index}.wav`;
        temporary.push(part.file);
        await fs.writeFile(part.file, part.audio);
      }
    } catch {
      parts = [{}];
    }
    for (const part of parts) {
      const result = await transcribe(part.file || file, source);
      if (result.text?.trim()) {
        yield { ...result, source, at: at + (part.offset || 0), duration: part.duration ?? duration, speaker: part.speaker,
          ...(Number.isFinite(speechEndedAt) && { speechEndedAt: part.duration
            ? Math.min(speechEndedAt, at + (part.offset || 0) + part.duration) : speechEndedAt }),
          ...(parts.length === 1 && { voicedDuration }) };
      }
    }
  } finally {
    await Promise.all([file, ...temporary].map(name => fs.rm(name, { force: true }).catch(() => {})));
  }
}

module.exports = { transcribeCapturedSegment };
