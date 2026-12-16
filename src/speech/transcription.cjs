const { EventEmitter } = require('node:events');
const { localEngine, modelName } = require('./speech-model.cjs');
const { launchRecognizer } = require('./recognizer-worker.cjs');
const { UiError } = require('../shared/errors.cjs');
const { textMessage } = require('../shared/i18n.js');

const QUEUE_LIMIT = 8;
const DEFAULT_IDLE_TIMEOUT = 45 * 60 * 1000;

class SpeechTranscription extends EventEmitter {
  inFlight = new Set();
  pending = new Map();
  sequence = 0;

  constructor(options) {
    super();
    this.workerLaunch = options.workerLaunch;
    this.prepareModel = options.prepareModel;
    this.dictation = options.dictation;
    this.engine = options.engine;
    this.whisperLanguage = options.whisperLanguage;
    this.captureBusy = options.captureBusy;
    this.idleTimeoutMs = options.idleTimeoutMs === undefined ? DEFAULT_IDLE_TIMEOUT : options.idleTimeoutMs;
  }

  usesCodex() {
    return Boolean(this.dictation && !this.fallback && this.engine === 'codex');
  }

  engineLabel() {
    if (this.usesCodex()) return 'Codex dictation';
    return modelName(this.engine);
  }

  async prepareForRecording(prepare = () => this.prepare()) {
    this.fallback = false;
    this.cancelIdleUnload();
    if (this.usesCodex()) {
      try { await this.dictation.prepare(); }
      catch (error) { this.fallBack(error); }
    }
    if (!this.usesCodex()) await prepare();
  }

  setEngine(engine, whisperLanguage = this.whisperLanguage) {
    const changed = localEngine(engine) !== localEngine(this.engine) ||
      (engine === 'whisper' && whisperLanguage !== this.whisperLanguage);
    this.engine = engine;
    this.whisperLanguage = whisperLanguage;
    this.fallback = false;
    if (!changed) return;
    this.cancelIdleUnload();
    this.unloadWorker();
  }

  fallBack({ message }) {
    this.fallback = true;
    const notice = `Codex dictation failed (${message}) · using local Parakeet`;
    this.emit('status', notice);
  }

  cancelIdleUnload() {
    const timeout = this.idleTimer;
    this.idleTimer = null;
    clearTimeout(timeout);
  }

  unloadWorker() {
    const worker = this.asr;
    if (this.unloading || !worker) return this.unloading;
    const stopped = Promise.withResolvers();
    this.unloading = stopped.promise.finally(() => { this.unloading = null; });
    worker.once('close', stopped.resolve);
    worker.kill();
    return this.unloading;
  }

  get canUnload() {
    if (this.closed || this.captureBusy() || this.unloading) return false;
    return Boolean(this.workerReady && this.asr && !this.inFlight.size && !this.pending.size);
  }

  scheduleIdleUnload() {
    this.cancelIdleUnload();
    if (this.canUnload) {
      this.idleTimer = setTimeout(() => this.#expireIdleWorker(), this.idleTimeoutMs);
      this.idleTimer.unref();
    }
  }

  async #expireIdleWorker() {
    this.idleTimer = null;
    if (!this.canUnload) return;
    const previous = this.engine;
    await this.unloadWorker();
    if (this.closed || this.captureBusy() || previous !== this.engine) return;
    const label = { model: modelName(previous) };
    this.emit('status', textMessage('{model} unloaded · resumes with Listen', label));
  }

  #requireOpen() {
    if (this.closed) throw new Error('Audio pipeline is closed.');
  }

  async prepare() {
    this.#requireOpen();
    this.cancelIdleUnload();
    const stopping = this.unloading;
    if (stopping) {
      await stopping;
      this.#requireOpen();
    }
    if (this.loading) return this.loading;
    const startup = this.startWorker();
    this.loading = startup;
    try {
      return await startup;
    } catch (error) {
      // A child owns its own cleanup. Model preparation may fail before spawn.
      if (!this.asr && startup === this.loading) this.loading = null;
      throw error;
    }
  }

  async startWorker() {
    let engine, language, modelPath;
    // A settings change can supersede an in-progress model download.
    do {
      engine = localEngine(this.engine);
      language = this.whisperLanguage;
      modelPath = this.prepareModel ? await this.prepareModel(engine) : '';
      this.#requireOpen();
    } while (engine !== localEngine(this.engine) || (engine === 'whisper' && language !== this.whisperLanguage));

    const launch = typeof this.workerLaunch === 'function' ? this.workerLaunch(engine) : this.workerLaunch;
    const label = { model: modelName(engine) };
    const worker = launchRecognizer(launch, { engine, language, modelPath, label }, {
      receive: frame => {
        if (frame.type === 'ready') this.workerReady = true;
        if (frame.type === 'status') this.emit('status', frame.message);
        this.finishRequest(frame, engine);
        this.scheduleIdleUnload();
      },
      closed: () => this.#workerClosed(label),
    });
    this.workerReady = false;
    this.asr = worker.child;
    return worker.ready;
  }

  #workerClosed(label) {
    this.cancelIdleUnload();
    Object.assign(this, { asr: null, workerReady: false, loading: null });
    this.inFlight.clear();
    // Null slots belong to remote dictation. Those jobs are still in progress.
    for (const [id, waiter] of this.pending) {
      if (!waiter) continue;
      this.pending.delete(id);
      clearTimeout(waiter.timer);
      waiter.reject(new UiError('{model} stopped.', label));
    }
    this.emit('pending');
    this.emit('worker-stopped', label);
  }

  finishRequest(message, engine) {
    const { id, type } = message;
    if (!this.inFlight.delete(id)) return;
    const job = this.pending.get(id);
    // A reply after the caller's timeout still frees the worker for idle unload.
    if (job) {
      clearTimeout(job.timer);
      this.pending.delete(id);
      if (type !== 'error') job.resolve({ ...message, engine });
      else job.reject(new Error(message.message));
    }
    this.emit('pending');
  }

  #reserve(job) {
    if (this.pending.size >= QUEUE_LIMIT) {
      throw new Error('Speech recognition cannot keep up. Stop Listen and start it again.');
    }
    const id = ++this.sequence;
    this.pending.set(id, job);
    // Remote dictation holds a queue slot but never produces a worker frame.
    if (job) {
      this.inFlight.add(id);
      job.timer = setTimeout(() => {
        this.#release(id);
        job.reject(new Error('Transcription timed out. Restart Listen to continue.'));
      }, 60_000);
    }
    this.emit('pending');
    return id;
  }

  #release(id) {
    this.pending.delete(id);
    this.emit('pending');
  }

  async transcribe(file, source, hint) {
    if (this.usesCodex()) {
      const remote = this.#reserve(null);
      try {
        return await this.dictation.transcribe(file, source);
      } catch (error) {
        this.fallBack(error);
      } finally {
        this.#release(remote);
      }
    }

    await this.prepare();
    const job = Promise.withResolvers();
    const id = this.#reserve(job);
    try {
      const frame = JSON.stringify({ id, path: file, source, ...(this.engine === 'whisper' && hint && {hint}) });
      this.asr.stdin.write(frame + '\n');
    } catch (error) {
      clearTimeout(job.timer);
      this.inFlight.delete(id);
      this.#release(id);
      job.reject(error);
    }
    return job.promise;
  }

  close() {
    this.closed = true;
    this.cancelIdleUnload();
    this.asr?.kill();
  }
}

module.exports = { SpeechTranscription };
