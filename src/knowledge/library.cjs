const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const GLOBAL_MATERIAL_PROFILE = 'global';
const CHUNK_SIZE = 1200;
const OVERLAP = 160;
const STOP_WORDS = new Set((
  'a an and are as am at be been but by can could do does for from had has have how i if in is it its me my of on or our please ' +
  'should so than that the their them then there these they this to up was we were what when where which who why will with would you your ' +
  'а без бы был была были было быть в вам вас весь во вот вы где да для до его ее если есть еще же за зачем и из или им их к как какая ' +
  'какие какой ко когда кто ли мне мы на над нам наш не него нее нет но ну о об он она они от по под при про с себя сколько со так там ' +
  'те то того тоже тот тут ты у уже чем что чтобы это этой этот я'
).split(' '));
const RUSSIAN_ENDING = /^([а-я]{4,}?)(?:иями|ями|ами|ого|ему|ому|ыми|ими|ая|яя|ое|ее|ые|ие|ей|ой|ий|ый|ою|ею|ов|ев|ам|ям|ах|ях|ию|ия|ии|ь|а|я|ы|и|у|ю|е|о)$/u;

function terms(text) {
  const words = text.toLowerCase().replaceAll('ё', 'е').match(/[\p{L}\p{N}]+[+#]*/gu) || [];
  return words.filter(word => word.length > 1 && !STOP_WORDS.has(word))
    .map(word => word.replace(/^([a-z]{3,})ies$/, '$1y').replace(/^([a-z]{4,}[^isu])s$/, '$1'))
    .map(word => word.replace(RUSSIAN_ENDING, '$1'));
}

function* excerpts(text) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + CHUNK_SIZE, text.length);
    if (end < text.length) {
      for (const boundary of ['\n\n', '\n', ' ']) {
        const index = text.lastIndexOf(boundary, end - boundary.length);
        if (index >= start + CHUNK_SIZE * 0.7) {
          end = index + boundary.length;
          break;
        }
      }
    }
    const excerpt = text.slice(start, end).trim();
    if (excerpt) yield excerpt;
    if (end === text.length) break;
    const next = text.indexOf(' ', end - OVERLAP);
    start = next !== -1 && next < end ? next + 1 : end - OVERLAP;
  }
}

class KnowledgeBase {
  constructor(directory) {
    this.directory = directory;
    this.documents = new Map();
    this.index = new Map();
    this.chunkCount = 0;
    this.totalLength = 0;
  }

  async load() {
    const files = await fs.readdir(this.directory).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    let unreadable = 0;
    for (const file of files.filter(file => /^[0-9a-f-]{36}\.json$/.test(file))) {
      try {
        const { name, text, profileId = GLOBAL_MATERIAL_PROFILE } = JSON.parse(await fs.readFile(path.join(this.directory, file), 'utf8'));
        if (typeof name !== 'string' || typeof text !== 'string' || !text.trim()) throw new Error('Invalid document');
        this.indexDocument(file.slice(0, -5), name, text, profileId);
      } catch {
        unreadable++;
      }
    }
    return unreadable;
  }

  list() {
    return Array.from(this.documents.values(), ({ id, name, chars, profileId }) => ({
      id, name, chars, profileId,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }

  async add(name, text, profileId = GLOBAL_MATERIAL_PROFILE) {
    const id = randomUUID();
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(this.directory, `${id}.tmp`);
    try {
      await fs.writeFile(temporary, JSON.stringify({ name, text, profileId }), { mode: 0o600 });
      await fs.rename(temporary, path.join(this.directory, `${id}.json`));
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {});
    }
    this.indexDocument(id, name, text, profileId);
    return id;
  }

  async remove(id) {
    await fs.rm(path.join(this.directory, `${id}.json`), { force: true });
    const document = this.documents.get(id);
    if (!document) return;
    this.documents.delete(id);
    for (const chunk of document.chunks) {
      for (const term of chunk.frequencies.keys()) {
        const postings = this.index.get(term);
        postings.delete(chunk);
        if (!postings.size) this.index.delete(term);
      }
      this.chunkCount--;
      this.totalLength -= chunk.length;
    }
  }

  indexDocument(id, name, text, profileId) {
    const titleTerms = terms(path.parse(name).name);
    const chunks = [];
    let length = 0;
    for (const textChunk of excerpts(text)) {
      const chunkTerms = [...titleTerms, ...terms(textChunk)];
      const chunk = { documentId: id, name, number: chunks.length + 1, text: textChunk, length: chunkTerms.length, frequencies: new Map() };
      for (const term of chunkTerms) chunk.frequencies.set(term, (chunk.frequencies.get(term) || 0) + 1);
      for (const [term, frequency] of chunk.frequencies) {
        if (!this.index.has(term)) this.index.set(term, new Map());
        this.index.get(term).set(chunk, frequency);
      }
      this.chunkCount++;
      this.totalLength += chunk.length;
      length += chunk.length;
      chunks.push(chunk);
    }
    this.documents.set(id, { id, name, chars: text.length, chunks, length, profileId });
  }

  rank(query, documentIds) {
    if (!this.totalLength || !query) return [];
    let { chunkCount, totalLength } = this;
    if (documentIds) {
      chunkCount = 0;
      totalLength = 0;
      for (const id of documentIds) {
        const document = this.documents.get(id);
        if (!document) continue;
        chunkCount += document.chunks.length;
        totalLength += document.length;
      }
    }
    if (!totalLength) return [];
    const scores = new Map();
    const averageLength = totalLength / chunkCount;
    // BM25 rewards matching terms that are uncommon in the library.
    for (const term of Array.from(new Set(terms(query))).slice(0, 256)) {
      const postings = this.index.get(term);
      if (!postings) continue;
      const matches = documentIds ? [...postings].filter(([chunk]) => documentIds.has(chunk.documentId)) : postings;
      const count = documentIds ? matches.length : postings.size;
      const weight = Math.log1p((chunkCount - count + 0.5) / (count + 0.5));
      for (const [chunk, frequency] of matches) {
        const lengthPenalty = 1.2 * (0.25 + 0.75 * chunk.length / averageLength);
        const score = weight * 2.2 * frequency / (frequency + lengthPenalty);
        scores.set(chunk, (scores.get(chunk) || 0) + score);
      }
    }
    return Array.from(scores.keys()).sort((a, b) => scores.get(b) - scores.get(a)).slice(0, 12);
  }

  search(query) {
    return this.rank(query).slice(0, 5).map(({ name, number, text }) => ({ name, number, text }));
  }
}

module.exports = { KnowledgeBase, GLOBAL_MATERIAL_PROFILE };
