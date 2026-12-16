const SPEECH_OPENERS = new Set(['та', 'так', 'ну']);
const FILLER_WORD = /^(?:[a-zа-яё]|[аоуэ]+|э+м+|[хг]?м+|u+[hm]+|h+m+|[ao]+h+)$/u;
const QUESTION_END = /[?？][»”’"')\]*_]*$/u;
const CONTINUATION_WORDS = new Set(['и', 'или', 'но', 'для', 'чтобы', 'без', 'на', 'в', 'с', 'если', 'and', 'or', 'but', 'because', 'with', 'the']);
const INCOMPLETE_REQUEST = /(?:^| )(?:(?:можешь|можете|можно) (?:реализовать|написать|сравнить|добавить)|(?:can|could|would) you (?:implement|write|compare|add))$/u;
const COMBINE_NUMBERS = /(?:^| )(?:в сумме|сложи(?:те)?|вычти(?:те)?|умножь(?:те)?|раздели(?:те)?|add|subtract|multiply|divide)(?: |$)/u;
const NUMBER_WORD = /^\p{Nd}+$/u;

function speechWords(text) {
  return text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
}

function isFillerWord(word, allowOpeners = true) {
  return FILLER_WORD.test(word) || (allowOpeners && SPEECH_OPENERS.has(word));
}

function isSpeechFiller(text, voicedDuration) {
  const words = speechWords(text);
  // The recognizer can turn a brief hesitation into a standalone digit.
  if (words.length === 1 && /^\p{Nd}$/u.test(words[0]) && Number.isFinite(voicedDuration) && voicedDuration < 0.35) return true;
  const allowOpeners = !QUESTION_END.test(text);
  return words.every(word => isFillerWord(word, allowOpeners));
}

function expectsContinuation(text, words = speechWords(text)) {
  const spoken = words.join(' ');
  if (INCOMPLETE_REQUEST.test(spoken)) return true;
  // Recognizers may supply a question mark after the first number in a calculation.
  if (NUMBER_WORD.test(words.at(-1)) && COMBINE_NUMBERS.test(spoken) && words.filter(word => NUMBER_WORD.test(word)).length === 1) return true;
  return !QUESTION_END.test(text) && (/(?:[,，、—–…]|\.\.\.)$/u.test(text) || CONTINUATION_WORDS.has(words.at(-1)));
}

module.exports = { QUESTION_END, expectsContinuation, isFillerWord, isSpeechFiller, speechWords };
