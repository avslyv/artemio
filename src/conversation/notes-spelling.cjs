// Skip code and link destinations. Latin letters are common in product names
// (including Artёmio) and Russian technical jargon.
const tokens = /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`|https?:\/\/\S+|\]\([^\n)]*\)|([\p{L}\p{M}]+)/gu;
const foreignLetter = /[\p{Letter}--[\p{Script=Cyrillic}\p{Script=Latin}\p{Script=Common}]]/v;
const cyrillicWord = /^[\p{Letter}&&\p{Script=Cyrillic}]{2,64}$/v;
const contextLength = 120;
const normalize = value => value.toLowerCase().replaceAll('ё', 'е');

function fitsWord(word, replacement) {
  if (typeof replacement !== 'string' || !cyrillicWord.test(replacement)) return false;
  const [prefix] = word.match(/^\p{Script=Cyrillic}*/u);
  const [suffix] = word.match(/\p{Script=Cyrillic}*$/u);
  const candidate = normalize(replacement);
  return candidate.length > prefix.length + suffix.length &&
    candidate.startsWith(normalize(prefix)) && candidate.endsWith(normalize(suffix));
}

// Only copy from the transcript when the four preceding words identify one
// occurrence and the source word agrees with the surviving letters.
function originalWord(before, word, transcript) {
  const phrase = before.match(/(?<!\p{L})(?:\p{Script=Cyrillic}+ ){4}$/u)?.[0];
  if (!phrase) return;
  // The pattern above restricts the interpolated phrase to Cyrillic and spaces.
  const pattern = new RegExp('(?<!\\p{L})' + phrase + '([\\p{L}\\p{M}]+)', 'giu');
  const [first, second] = transcript.matchAll(pattern);
  if (!first || second) return;
  const candidate = first[1];
  if (fitsWord(word, candidate)) return candidate;
}

function checkNoteSpelling(text, transcript = '') {
  const words = [];
  let result = '', cursor = 0, count = 0;
  for (const { 1: word, index } of text.matchAll(tokens)) {
    if (!word || !/\p{Script=Cyrillic}/u.test(word) || !foreignLetter.test(word)) continue;
    // Bound the transcript scans and the size of the single correction request.
    if (++count > 12 || word.length > 64) return;
    result += text.slice(cursor, index);
    const original = originalWord(text.slice(Math.max(0, index - contextLength), index), word, transcript);
    if (!original) words.push({ word, index: result.length });
    result += original || word;
    cursor = index + word.length;
  }
  return { text: result + text.slice(cursor), words };
}

function wordContexts(text, words) {
  return words.map(({ word, index }) => ({
    before: text.slice(Math.max(0, index - contextLength), index).split('\n').at(-1),
    word,
    after: text.slice(index + word.length, index + word.length + contextLength).split('\n')[0],
  }));
}

function replaceWords(text, words, output) {
  const replacements = JSON.parse(output);
  if (!Array.isArray(replacements) || replacements.length !== words.length) return;
  // Only the flagged spans can change, even if the model returns extra markup.
  for (let i = words.length - 1; i >= 0; i--) {
    const { word, index } = words[i];
    const replacement = replacements[i];
    if (!fitsWord(word, replacement)) return;
    text = text.slice(0, index) + replacement + text.slice(index + word.length);
  }
  return text;
}

module.exports = { checkNoteSpelling, wordContexts, replaceWords };
