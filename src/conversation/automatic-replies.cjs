const { groupTranscript, transcriptKey } = require('./transcript-groups.cjs');
const { automaticTranscriptEntries } = require('./transcript-window.cjs');
const { QUESTION_END, expectsContinuation, isFillerWord, speechWords } = require('./speech-content.cjs');

const REPLY_WINDOW_SECONDS = 20;
const CONFIRMATIONS = new Set(['да', 'нет', 'ок', 'окей', 'ага', 'угу', 'согласен', 'согласна', 'yes', 'no', 'ok', 'okay', 'sure', 'yep', 'nope']);
const ACKNOWLEDGMENTS = new Set(['спасибо', 'понял', 'поняла', 'понятно', 'ясно', 'хорошо', 'ладно', 'thanks', 'right', 'understood']);
const SHORT_REQUEST = /^(?:покажи(?:те)?|объясни(?:те)?|поясни(?:те)?|уточни(?:те)?|повтори(?:те)?|продолжай(?:те)?|помоги(?:те)?|explain|clarify|continue|repeat|help)$/u;
const OPEN_QUESTION = /^(?:а )?(?:(?:в|на|с|у|для|по) )?(?:кто|кого|кому|кем|что|чего|чем|где|когда|почему|зачем|как(?:ой|ая|ое|ие|ого|ому|им|ую|ом|ими|их)?|сколько|куда|откуда|who|what|where|when|why|how|which)(?: |$)/u;
const QUESTION_START = /^(?:do|did|can|could|would|will|are|is|should|have) (?:you|we|it|i)(?: |$)/u;

function turnKind(text) {
  const words = speechWords(text);
  const meaningful = words.filter(word => !isFillerWord(word));
  const content = meaningful.filter(word => !CONFIRMATIONS.has(word) && !ACKNOWLEDGMENTS.has(word));
  if (!content.length) {
    return meaningful.some(word => CONFIRMATIONS.has(word)) ? 'confirmation' : 'background';
  }
  if (expectsContinuation(text, words)) return 'unfinished';
  if (content.length > 1 || (content[0].length > 2 && QUESTION_END.test(text)) ||
      OPEN_QUESTION.test(content[0]) || SHORT_REQUEST.test(content[0])) return 'substantive';
  return 'short';
}

function questionWords(text = '') {
  const lastSentence = text.split(/(?<=[.!?…])\s+|\n+/u).filter(part => speechWords(part).length).at(-1)?.trim();
  if (!lastSentence || turnKind(lastSentence) !== 'substantive') return '';
  const words = speechWords(lastSentence).join(' ');
  return QUESTION_END.test(lastSentence) || OPEN_QUESTION.test(words) || QUESTION_START.test(words) ? words : '';
}

function isRecent(at, previousAt) {
  const age = at - previousAt;
  // Capture includes up to a quarter second before the first voiced frame.
  return age >= -0.25 && age <= REPLY_WINDOW_SECONDS;
}

function previousQuestion(session, group, lastSpeech, previousGroup) {
  const lastMessage = session.messages.findLast(message => !message.transcriptQuote);
  if (group.source === 'Me' && lastMessage?.role === 'assistant' && lastMessage.state === 'completed' &&
      !['notes', 'recap', 'email'].includes(lastMessage.kind) && lastMessage.completedAt >= (lastSpeech?.at ?? -Infinity) &&
      isRecent(group.at, lastMessage.completedAt)) return questionWords(lastMessage.text);
  if (!lastSpeech || (lastSpeech.source === group.source && lastSpeech.speaker === group.speaker)) return '';
  const previousEnd = lastSpeech.at + (lastSpeech.duration || 0);
  if (!isRecent(group.at, Math.min(group.at, previousEnd))) return '';
  const text = previousGroup?.keys.at(-1) === transcriptKey(lastSpeech) ? previousGroup.text : lastSpeech.text;
  return questionWords(text);
}

function planAutomaticReply(session, pendingKeys) {
  // Evaluate the current turn. Earlier short speech still provides transcript context.
  const entries = automaticTranscriptEntries(session).filter(entry => pendingKeys.has(transcriptKey(entry)));
  const groups = groupTranscript(entries, { legacyGaps: false });
  const speech = session.transcript.filter(entry => !entry.duringVoicePlayback);
  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index];
    const kind = turnKind(group.text);
    if (kind === 'unfinished') return { awaitContinuation: true };
    if (kind === 'substantive') return { end: group.keys.at(-1) };
    if (kind === 'background') continue;
    const first = speech.findIndex(entry => transcriptKey(entry) === group.keys[0]);
    const question = previousQuestion(session, group, speech[first - 1], groups[index - 1]);
    const needsDetails = OPEN_QUESTION.test(question) || /(?:^| )(?:или|or)(?: |$)/u.test(question);
    if (question && (kind === 'short' || !needsDetails)) return { end: group.keys.at(-1) };
  }
}

module.exports = { planAutomaticReply };
