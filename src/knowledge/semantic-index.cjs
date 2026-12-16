const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { DIMENSIONS, REVISION } = require('./embedding-model.cjs');

const BATCH_SIZE = 8;
const SEARCH_LIMIT = 12;
const MIN_SIMILARITY = 0.785;
const MAX_DISTANCE_FROM_BEST = 0.025;

class SemanticIndex {
  constructor({ documents, directory, onChange }) {
    this.documents = documents;
    this.cache = path.join(directory, 'vectors');
    this.model = path.join(directory, REVISION);
    this.onChange = onChange;
    this.vectors = new Map();
    this.requests = new Map();
    this.sequence = 0;
    this.status = 'idle';
  }

  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onChange();
  }

  refresh() {
    if (this.closed || this.indexing) return;
    if (!this.documents.size) { this.setStatus('idle'); return; }
    this.setStatus('indexing');
    this.indexing = this.indexAll().then(
      () => this.setStatus(this.documents.size ? 'ready' : 'idle'),
      () => { if (!this.closed) this.setStatus('unavailable'); },
    ).finally(() => {
      this.indexing = null;
      if (this.status === 'ready' && this.vectors.size < this.documents.size) this.refresh();
    });
  }

  async indexAll() {
    await fs.mkdir(this.cache, { recursive: true, mode: 0o700 });
    for (const [id, document] of this.documents) {
      if (this.closed) return;
      if (this.vectors.has(id)) continue;
      const { name, chunks } = document;
      const passages = chunks.map(chunk => `${name}\n${chunk.text}`);
      const hash = createHash('sha256').update(REVISION).update(JSON.stringify(passages)).digest();
      const target = path.join(this.cache, `${id}.bin`);
      const cached = await fs.readFile(target).catch(() => null);
      const length = chunks.length * DIMENSIONS;
      let vectors;
      if (cached?.length === hash.length + length * Float32Array.BYTES_PER_ELEMENT && cached.subarray(0, hash.length).equals(hash)) {
        vectors = new Float32Array(cached.buffer, cached.byteOffset + hash.length, length);
      } else {
        vectors = new Float32Array(length);
        for (let offset = 0; offset < passages.length && this.documents.get(id) === document; offset += BATCH_SIZE) {
          const batch = await this.embed(passages.slice(offset, offset + BATCH_SIZE));
          this.setStatus('indexing');
          vectors.set(batch, offset * DIMENSIONS);
        }
        if (this.documents.get(id) !== document || this.closed) continue;
        const temporary = `${target}.${randomUUID()}.tmp`;
        try {
          await fs.writeFile(temporary, Buffer.concat([hash, Buffer.from(vectors.buffer)]), { mode: 0o600, flag: 'wx' });
          if (this.documents.get(id) === document) await fs.rename(temporary, target);
        } finally {
          await fs.rm(temporary, { force: true }).catch(() => {});
        }
        if (this.documents.get(id) !== document) await fs.rm(target, { force: true }).catch(() => {});
      }
      if (this.documents.get(id) === document && !this.closed) this.vectors.set(id, vectors);
    }
  }

  async remove(id) {
    this.vectors.delete(id);
    await fs.rm(path.join(this.cache, `${id}.bin`), { force: true });
    if (!this.documents.size && !this.indexing) this.setStatus('idle');
  }

  embed(texts, query = false) {
    if (this.closed) return Promise.reject(new Error('The local search model is closed.'));
    if (!this.worker) {
      const worker = new Worker(require.resolve('./embedding-model.cjs'), { workerData: { directory: this.model } });
      this.worker = worker;
      worker.on('message', ({ id, vectors, error, downloading }) => {
        if (downloading) { this.setStatus('downloading'); return; }
        const request = this.requests.get(id);
        if (!request) return;
        this.requests.delete(id);
        if (error) {
          if (!this.indexing) this.setStatus('unavailable');
          request.reject(new Error(error));
        } else {
          if (!this.indexing && this.status === 'downloading') this.setStatus('ready');
          request.resolve(vectors);
        }
      });
      worker.on('error', error => this.fail(worker, error));
      worker.on('exit', () => this.fail(worker, new Error('The local search model stopped.')));
    }
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject });
      this.worker.postMessage({ id, texts, query });
    });
  }

  fail(worker, error) {
    if (this.worker !== worker) return;
    this.worker = null;
    for (const request of this.requests.values()) request.reject(error);
    this.requests.clear();
  }

  async search(query, documentIds) {
    if (!this.vectors.size || this.status === 'downloading' || this.status === 'unavailable') return [];
    let timer;
    try {
      const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000); });
      const vector = await Promise.race([this.embed([query], true), deadline]);
      if (!vector) return [];
      const candidates = [];
      for (const [id, vectors] of this.vectors) {
        if (documentIds && !documentIds.has(id)) continue;
        const document = this.documents.get(id);
        if (!document) continue;
        for (const [index, chunk] of document.chunks.entries()) {
          const offset = index * DIMENSIONS;
          let similarity = 0;
          for (let column = 0; column < DIMENSIONS; column++) similarity += vectors[offset + column] * vector[column];
          if (similarity >= MIN_SIMILARITY) candidates.push({ chunk, similarity });
        }
      }
      candidates.sort((a, b) => b.similarity - a.similarity);
      const cutoff = (candidates[0]?.similarity ?? 0) - MAX_DISTANCE_FROM_BEST;
      return candidates.slice(0, SEARCH_LIMIT).filter(({ similarity }) => similarity >= cutoff).map(({ chunk }) => chunk);
    } catch {
      if (!this.closed) this.setStatus('unavailable');
      return [];
    } finally { clearTimeout(timer); }
  }

  close() {
    this.closed = true;
    if (!this.worker) return;
    void this.worker.terminate();
    this.fail(this.worker, new Error('The local search model is closed.'));
  }
}

module.exports = { SemanticIndex };
