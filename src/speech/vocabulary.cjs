const { UiError } = require('../shared/errors.cjs');

const normalize = text => text.replace(/\s+/gu, ' ').toLowerCase();
const literal = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Aliases are plain text. One pass keeps a correction from triggering a second rule.
function prepareVocabulary(source) {
  if (typeof source !== 'string' || source.length > 20000) throw new UiError('Use at most 20,000 characters for this dictionary.');
  const terms = new Map();
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const [alias, target, extra] = raw.split('=').map(text => text.trim());
    const key = normalize(alias);
    if (!key || !target || extra !== undefined || key.length > 100 || target.length > 100 || terms.has(key) || terms.size >= 300) {
      throw new UiError('Check line {line}. Use unique phrases, one phrase = term per line, up to 300 lines and 100 characters per field.', { line: index + 1 });
    }
    terms.set(key, target);
  }
  if (!terms.size) return {apply: text => text, hint:''};
  const alternatives = [...terms.keys()].sort((a, b) => b.length - a.length)
    .map(key => key.split(' ').map(literal).join('\\s+')).join('|');
  const pattern = new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])(?:' + alternatives + ')(?![\\p{L}\\p{M}\\p{N}_])', 'giu');
  // Whisper accepts a short text prefix. Bound the UTF-8 bytes conservatively
  // and never send control-token syntax or aliases to the decoder.
  let hint = '';
  for (const word of new Set(terms.values())) {
    if (word.includes('<|')) continue;
    const candidate = hint ? hint + ', ' + word : word;
    if (Buffer.byteLength(candidate) <= 180) hint = candidate;
  }
  return {hint, apply: text => text.replace(pattern, match => terms.get(normalize(match)) ?? match)};
}

const compileVocabulary = source => prepareVocabulary(source).apply;
module.exports = { compileVocabulary, prepareVocabulary };
