const path = require('node:path');
const { Worker } = require('node:worker_threads');

class AudioProcessing {
  constructor(cache, setStatus) {
    this.worker = new Worker(path.join(__dirname, 'workers', 'process-audio.cjs'), { workerData: { cache } });
    this.setStatus = setStatus;
    this.requests = new Map();
    this.sequence = 0;
    this.worker.on('message', message => {
      if (message.type === 'diarization-ready') {
        this.diarizationReady = true;
        if (this.diarization) this.setStatus('Speaker labels are ready.');
      } else if (message.type === 'diarization-error') {
        if (this.diarization) this.setStatus('Speaker labeling unavailable. Recording continues.');
      } else {
        this.requests.get(message.id)?.(message.error ? null : message);
      }
    });
    this.worker.on('error', () => this.failed());
    this.worker.on('exit', () => this.failed());
    this.worker.unref();
  }

  start({ diarization, speaker, sessionId }) {
    this.diarization = diarization;
    if (diarization) this.setStatus(this.diarizationReady ? 'Speaker labels are ready.' : 'Preparing local speaker labels…');
    this.worker.postMessage({ type: 'setup', diarization, speaker, sessionId });
  }

  reference({ at, pcm }) {
    if (!this.closed) this.worker.postMessage({ type: 'reference', at, pcm });
  }

  process(type, file, at) {
    if (this.closed || (type === 'diarization' && !this.diarizationReady)) return null;
    const id = ++this.sequence;
    return new Promise(resolve => {
      const finish = result => {
        this.requests.delete(id);
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        this.failed();
        this.worker.terminate();
      }, 12000);
      this.requests.set(id, finish);
      this.worker.postMessage({ type, id, file, at });
    });
  }

  failed() {
    if (this.closed) return;
    this.closed = true;
    for (const resolve of this.requests.values()) resolve(null);
    this.setStatus('Audio processing unavailable. Recording continues.');
  }

  close() {
    this.closed = true;
    for (const resolve of this.requests.values()) resolve(null);
    this.worker.terminate();
  }
}

module.exports = { AudioProcessing };
