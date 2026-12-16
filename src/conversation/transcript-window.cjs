const { prompt } = require('../prompts/registry.cjs');
const { transcriptSpeaker, translator } = require('../shared/i18n.js');
const { groupTranscript, transcriptKey } = require('./transcript-groups.cjs');

const WHOLE_TRANSCRIPT_ACTIONS = new Set(['notes', 'recap', 'email']);
const english = translator('en');
const TRANSCRIPT_HEADING = 'Transcript';
const NEW_TRANSCRIPT_HEADING = 'New transcript fragments';
const SELECTED_TRANSCRIPT_HEADING = 'Selected transcript (address the final entry)';
const SELECTED_TRANSCRIPT_PROMPT = prompt('actions/selected-line');
const RECENT_CHAR_LIMIT = 24_000;
const WHOLE_CHAR_LIMIT = 160_000;
const LEAD_IN_ENTRIES = 12;

const usesWholeTranscript = kind => WHOLE_TRANSCRIPT_ACTIONS.has(kind);

function coveredNotesKeys(session) {
  if (!session.notes) return [];
  if (Array.isArray(session.notesTranscriptKeys)) return session.notesTranscriptKeys;
  // Older histories only saved the time when the notes were completed.
  return (session.transcript || []).filter(entry => entry.at <= session.notesAt).map(transcriptKey);
}

function newNotesTranscript(session) {
  const covered = new Set(coveredNotesKeys(session));
  return (session.transcript || []).filter(entry => !covered.has(transcriptKey(entry)));
}

function candidatesFor(session, wholeTranscript, index, group) {
  const entries = session.transcript || [];
  if (group) return [...entries.slice(Math.max(0, index - LEAD_IN_ENTRIES), index), group];
  if (Number.isInteger(index)) return entries.slice(Math.max(0, index - LEAD_IN_ENTRIES), index + 1);
  if (wholeTranscript) return entries;
  const sent = new Set(session.sentTranscriptKeys || []);
  return entries.filter(entry => !sent.has(transcriptKey(entry)));
}

function automaticTranscriptEntries(session, endKey) {
  const entries = candidatesFor(session, false).filter(entry => !entry.duringVoicePlayback);
  if (endKey === undefined) return entries;
  return entries.slice(0, entries.findIndex(entry => transcriptKey(entry) === endKey) + 1);
}

function promptSpeaker(entry) {
  return transcriptSpeaker(entry, english, true);
}

function promptLine(entry) {
  return `${promptSpeaker(entry)}: ${entry.text}`;
}

function selectTranscript(session, kind, index, newNotesOnly = false, group, autoReplyEnd) {
  const whole = usesWholeTranscript(kind);
  const grouped = !whole && !Number.isInteger(index);
  const entries = kind === 'auto-reply' && grouped ? automaticTranscriptEntries(session, autoReplyEnd)
    : newNotesOnly ? newNotesTranscript(session) : candidatesFor(session, whole, index, group);
  const utterances = grouped ? groupTranscript(entries, { legacyGaps: kind !== 'auto-reply' }) : entries;
  const limit = whole ? WHOLE_CHAR_LIMIT : RECENT_CHAR_LIMIT;
  const lines = [];
  // Allow for source references before trimming at the character budget.
  const referenceLength = kind === 'notes' ? 16 : 0;
  let length = 0;
  for (let i = utterances.length - 1; i >= 0; i--) {
    const line = promptLine(utterances[i]);
    if (length + line.length + referenceLength > limit) break;
    lines.push(line);
    length += line.length + 1 + referenceLength;
  }
  const included = utterances.slice(utterances.length - lines.length);
  lines.reverse();
  if (kind === 'notes') {
    // Numbers refer to the append-only coverage list, never the current timestamp order.
    const numbers = new Map([...new Set(coveredNotesKeys(session))].map((id, i) => [id, i + 1]));
    included.forEach((entry, i) => {
      const key = transcriptKey(entry);
      if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
      lines[i] = '[[T' + numbers.get(key) + ']] ' + lines[i];
    });
  }
  const includedEntries = grouped ? included.reduce((count, utterance) => count + utterance.keys.length, 0) : included.length;
  return {
    text: lines.join('\n'),
    count: lines.length,
    omitted: entries.length - includedEntries,
    lines: included.map(({ source, speaker, text }) => ({ source, speaker, text })),
    keys: Number.isInteger(index) ? [] : entries.map(transcriptKey),
    ...(kind === 'auto-reply' && included.length && { latestSpeaker: promptSpeaker(included.at(-1)) }),
    ...(kind === 'notes' && { includedKeys: included.map(transcriptKey) }),
  };
}

function restoreTranscriptLabels(session) {
  let entriesByFirstLine;
  function restore(message, text) {
    if (message.labelKey || message.transcriptLabel || !message.context?.transcriptCount || !message.prompt) return;
    const heading = [TRANSCRIPT_HEADING, NEW_TRANSCRIPT_HEADING, SELECTED_TRANSCRIPT_HEADING]
      .find(value => message.prompt.startsWith(value + ':\n'));
    if (!heading) return;
    if (heading === SELECTED_TRANSCRIPT_HEADING && text === SELECTED_TRANSCRIPT_PROMPT) {
      message.labelKey = 'Ask about this line';
      return;
    }

    // Older histories kept only flattened labels. Match the prompt against recorded entries
    // so text typed by the user or recognized from a screenshot is never relabeled.
    if (!entriesByFirstLine) {
      entriesByFirstLine = new Map();
      for (const { source, speaker, text } of session.transcript || []) {
        const entry = { source, speaker, text };
        const line = promptLine(entry);
        const first = line.split('\n', 1)[0];
        if (!entriesByFirstLine.has(first)) entriesByFirstLine.set(first, []);
        entriesByFirstLine.get(first).push({ line, entry });
      }
      for (const candidates of entriesByFirstLine.values()) candidates.sort((a, b) => b.line.length - a.line.length);
    }
    const { prompt, context } = message;
    const lines = [];
    const transcriptStart = heading.length + 2;
    let end = transcriptStart - 1;
    for (let i = 0; i < context.transcriptCount; i++) {
      const start = end + 1;
      const newline = prompt.indexOf('\n', start);
      const first = newline === -1 ? prompt.slice(start) : prompt.slice(start, newline);
      const match = entriesByFirstLine.get(first)?.find(({ line }) =>
        prompt.startsWith(line, start) && (start + line.length === prompt.length || prompt[start + line.length] === '\n'));
      if (!match) return;
      lines.push(match.entry);
      end = start + match.line.length;
    }
    const rest = prompt.slice(end);
    if (rest && !rest.startsWith('\n\n')) return;
    const transcript = prompt.slice(transcriptStart, end);
    const length = transcript.length;
    let offset = 0;
    if (context.screenTranscription) {
      offset = text.indexOf(transcript);
      if (offset < 0 || text.lastIndexOf(transcript) !== offset || !text.startsWith('\n\n', offset + length)) return;
    } else if (context.screen) {
      if (!text.endsWith(transcript)) return;
      offset = text.length - length;
    } else if (text !== transcript || rest.includes('\n\n' + transcript)) return;
    if (offset && text.slice(offset - 2, offset) !== '\n\n') return;
    message.transcriptLabel = { offset, length, lines };
  }

  for (const message of session.messages) {
    if (message.role === 'user' && typeof message.text === 'string') restore(message, message.text);
  }
  const first = session.messages[0];
  if (!session.titleKey && session.titleFromTranscript === undefined && first?.role === 'user'
      && session.title === first.text?.slice(0, 65)) {
    if (first.transcriptLabel) session.titleFromTranscript = true;
    else if (first.text === SELECTED_TRANSCRIPT_PROMPT && first.labelKey) session.titleKey = first.labelKey;
  }
  const prepared = session.lastPreparedRequest;
  if (typeof prepared?.label === 'string') restore(prepared, prepared.label);
}

module.exports = {
  automaticTranscriptEntries, coveredNotesKeys, newNotesTranscript, selectTranscript, transcriptKey, usesWholeTranscript, restoreTranscriptLabels,
  TRANSCRIPT_HEADING, NEW_TRANSCRIPT_HEADING, SELECTED_TRANSCRIPT_HEADING, SELECTED_TRANSCRIPT_PROMPT,
};
