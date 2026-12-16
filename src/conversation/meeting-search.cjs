const { transcriptKey } = require('./transcript-groups.cjs');
const { selectedAnswer } = require('./answer-versions.cjs');
const { sessionTitle, chatMessageText } = require('../shared/i18n.js');

const fold = text => text.toLowerCase().replace(/ё/g, 'е');

function* fields(session, ui) {
  for (const entry of session.transcript || []) yield ['speech', entry.text, entry];
  if (session.notes) yield ['notes', session.notes.replace(/[ \t]*\[\[T\d+\]\]/g, '')];
  for (const message of session.messages) yield ['chat', chatMessageText(ui, selectedAnswer(message))];
  yield ['title', sessionTitle(ui, session)];
}

// A match can span several speakers, or a decision and its follow-up in the notes.
function searchMeetings(sessions, query, ui) {
  const words = [...new Set(fold(query.trim()).split(/\s+/u))];
  const result = [];
  for (const session of sessions) {
    const found = new Set();
    let best = 0, hit;
    for (const [source, text, entry] of fields(session, ui)) {
      if (!text) continue;
      const line = fold(text);
      let count = 0, offset = Infinity;
      for (const word of words) {
        const pos = line.indexOf(word);
        if (pos < 0) continue;
        offset = Math.min(pos, offset);
        found.add(word);
        count++;
      }
      if (count > best) {
        const start = Math.max(0, offset - 54);
        const excerpt = text.slice(start, start + 168).replace(/\s+/gu, ' ');
        hit = { id: session.id, source, snippet: (start ? '…' : '') + excerpt + (text.length > start + 168 ? '…' : '') };
        if (entry) hit.transcriptEntry = transcriptKey(entry);
        best = count;
        if (best === words.length) break;
      }
    }
    if (hit && found.size === words.length) result.push(hit);
  }
  return result;
}

module.exports = { searchMeetings };
