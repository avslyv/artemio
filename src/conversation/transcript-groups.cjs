const { UiError } = require('../shared/errors.cjs');
const { expectsContinuation } = require('./speech-content.cjs');

const PAUSE_SECONDS = 2.5;
const UNFINISHED_PAUSE_SECONDS = 5;
const LEGACY_CONTINUATION_SECONDS = 8;
const MAX_TURN_SECONDS = 30;
const MAX_GROUP_CHARS = 600;
const LETTER_GAP_SECONDS = 45;
const LETTER_RUN_SECONDS = 120;
const singleLetter = text => /^\p{L}\p{M}*[.!?,…]?$/u.test(text.trim());
const endsSentence = text => /[.!?…][»”’"')\]]*$/u.test(text.trimEnd());

function transcriptKey({ id, at, source, text }) {
  if (id) return id;
  // The serialized tuple is also used by sessions saved before IDs were added.
  const legacy = [at, source, text];
  return JSON.stringify(legacy);
}

function sameSpeaker(first, other) {
  if (first.source !== other.source || first.speaker !== other.speaker) return false;
  return !!first.duringVoicePlayback === !!other.duringVoicePlayback;
}

function joinFragments(text, next) {
  const preceding = /[?？]$/u.test(text) && expectsContinuation(text) ? text.slice(0, -1) : text;
  return !preceding || /^[,.!?;:…]/u.test(next) ? preceding + next : preceding + ' ' + next;
}

function withinPause(last, gap, combined, legacy) {
  const { duration } = last;
  const timed = Number.isFinite(duration) && duration > 0;
  if (!timed && legacy && !endsSentence(last.text)) return gap <= LEGACY_CONTINUATION_SECONDS;
  const silence = timed ? gap - duration : gap;
  const limit = expectsContinuation(combined) ? UNFINISHED_PAUSE_SECONDS : PAUSE_SECONDS;
  return silence <= limit;
}

function continues(run, next, legacy) {
  const { group, last } = run;
  const delta = next.entry.at - last.at;
  if (delta < 0 || !Number.isFinite(delta)) return false;
  if (!sameSpeaker(last, next.entry)) return false;
  // Leave room for the separator even if punctuation later absorbs it.
  if (next.text.length + group.text.length >= MAX_GROUP_CHARS) return false;
  const elapsed = next.entry.at - group.at;
  if (legacy && run.spelling && next.letter && elapsed <= LETTER_RUN_SECONDS && delta <= LETTER_GAP_SECONDS) {
    return true;
  }
  if (elapsed > MAX_TURN_SECONDS) return false;
  return withinPause(last, delta, group.text, legacy);
}

function groupTranscript(entries, { legacyGaps = true } = {}) {
  const result = [];
  let run;
  for (const entry of entries) {
    const text = entry.text?.trim();
    if (!text) continue;
    const letter = singleLetter(text);
    if (!run || !continues(run, { entry, text, letter }, legacyGaps)) {
      const { at, source, speaker } = entry;
      const group = { at, source, speaker, text, keys: [] };
      result.push(group);
      run = { group, spelling: letter };
    } else {
      run.spelling = run.spelling && letter;
      run.group.text = joinFragments(run.group.text, text);
    }
    if (entry.originalText) (run.group.corrections ||= []).push(entry.originalText);
    run.group.keys.push(transcriptKey(entry));
    run.last = entry;
  }
  return result;
}

function selectTranscriptGroup(session, request) {
  const keys = request?.transcriptEntries;
  if (keys === undefined) return;
  const unavailable = () => new UiError('This transcript entry is no longer available.');
  if (request.sessionId !== session.id || !Array.isArray(keys) || !keys.length) throw unavailable();
  const selected = new Set(keys);
  const entries = session.transcript.filter(entry => selected.has(transcriptKey(entry)));
  if (entries.length !== keys.length || entries.some((entry, index) =>
    transcriptKey(entry) !== keys[index] || !sameSpeaker(entries[0], entry))) throw unavailable();
  const [first] = entries;
  return {
    source: first.source, speaker: first.speaker, firstKey: keys[0], lastKey: keys.at(-1),
    text: entries.reduce((text, entry) => joinFragments(text, entry.text.trim()), ''),
  };
}

module.exports = { groupTranscript, selectTranscriptGroup, transcriptKey };
