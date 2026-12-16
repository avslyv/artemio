const { groupTranscript } = require('./transcript-groups.cjs');
const { usesWholeTranscript } = require('./transcript-window.cjs');
const { isSpeechFiller } = require('./speech-content.cjs');

const REPLY_PACES = ['off', 'auto', 'always'];
const FOLLOW_UP_SECONDS = 12;
const SLOW_FOLLOW_UP_SECONDS = 60;
const SPEECH_WINDOW_SECONDS = 20;
const SLOW_START_MS = 10_000;

const wantsDetail = /(?:^|[^\p{L}])(?:подробн\p{L}*|детальн\p{L}*|пошагов\p{L}*|по шагам|разв[её]рнут\p{L}*|докажи\p{L}*|обоснуй\p{L}*|не (?:спеши|торопись|сокращай|кратко|коротко)|in depth|in detail|detailed|step[ -]by[ -]step|thoroughly|prove|take your time)(?!\p{L})/iu;
const wantsBrief = /(?:^|[^\p{L}])(?:кратко|коротко|покороче|быстро|побыстрее|срочно|в двух словах|briefly|quick answer|quickly|tl;?dr)(?!\p{L})/iu;

function conversational(kind) {
  return !usesWholeTranscript(kind) && kind !== 'factcheck';
}

function livelySpeech(transcript, now) {
  // Count speaker changes, not chunks from a single speaker or playback of our own answer.
  const recent = transcript.slice(-32).filter(entry => !entry.duringVoicePlayback &&
    now >= entry.at && now - entry.at <= SPEECH_WINDOW_SECONDS && entry.text && !isSpeechFiller(entry.text, entry.voicedDuration));
  const turns = groupTranscript(recent, { legacyGaps: false });
  const last = turns.at(-1);
  if (!last || now - last.at > FOLLOW_UP_SECONDS) return false;
  return turns.some(turn => turn.source !== last.source || turn.speaker !== last.speaker);
}

function shouldReplyBriefly({ pace, session, prepared, text = '', previous, now }) {
  if (!conversational(prepared.kind)) return false;
  if (pace === 'always') return true;
  if (pace !== 'auto') return false;

  const { context, transcriptLabel, images } = prepared;
  const speech = transcriptLabel?.lines?.at(-1)?.text || '';
  const question = String(text).trim() || speech || (prepared.labelKey ? '' : prepared.label || '');
  if (question.length > 240 || wantsDetail.test(question) || question.includes('```')) return false;
  if (wantsBrief.test(question)) return true;
  if (images.length || context.attachedDocuments?.length || context.screenTranscription) return false;

  const elapsed = now - previous?.at;
  if (elapsed >= 0 && elapsed <= (previous.slow ? SLOW_FOLLOW_UP_SECONDS : FOLLOW_UP_SECONDS)) return true;
  return context.transcriptCount > 0 && livelySpeech(session.transcript, now);
}

module.exports = { REPLY_PACES, SLOW_START_MS, conversational, shouldReplyBriefly };
