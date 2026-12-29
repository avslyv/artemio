const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { AudioProcessing } = require('./processing.cjs');
const { MeetingRefinement } = require('./meeting-refinement.cjs');
const { CaptureProcess } = require('./capture-process.cjs');
const { AnswerPlayback } = require('./answer-playback.cjs');
const { transcribeCapturedSegment } = require('./captured-segment.cjs');
const { SpeechTranscription } = require('./transcription.cjs');
const { decodePcm, writeWav } = require('./pcm.cjs');
const { UiError } = require('../shared/errors.cjs');

class AudioPipeline extends EventEmitter {
  constructor({ helper, captureLaunch = {}, python, worker, workerLaunch, prepareModel, speechHint, directory, journal, dictation = null, browserMicrophone,
    hardwareAcceleration = true, engine = 'parakeet', whisperLanguage = 'auto', startupTimeout = 15000, idleTimeoutMs }) {
    super();
    Object.assign(this, { helper, directory, journal, dictation, browserMicrophone, startupTimeout });
    this.captureLaunch = captureLaunch;
    this.hardwareAcceleration = hardwareAcceleration;
    this.speechHint = speechHint;
    this.jobs = new Set();
    this.committing = 0;
    this.listening = false;
    this.transcription = new SpeechTranscription({
      workerLaunch: workerLaunch || { command: python, args: ['-u', worker], env: { TOKENIZERS_PARALLELISM: 'false' } },
      prepareModel, dictation, engine, whisperLanguage, idleTimeoutMs,
      captureBusy: () => this.starting || this.captureProcess || this.listening || this.jobs.size,
    });
    this.transcription.on('status', status => this.emit('status', status));
    this.transcription.on('pending', () => this.emit('pending'));
    this.transcription.on('worker-stopped', label => {
      if (this.listening && !this.closed && !this.captureProcess?.stopping) {
        this.lastError = new UiError('{model} stopped. Listening has stopped.', label);
        this.emit('problem', this.lastError);
        void this.stop({ workerFailure: true });
      }
    });
    this.playback = new AnswerPlayback(helper);
    this.playback.on('change', () => {
      if (this.playback.active && this.microphoneSpeaking) this.micDuringPlayback = true;
      if (!this.playback.active) this.voiceEndedAt = performance.now();
      this.emit('voice');
    });
    this.playback.on('problem', message => this.emit('voice-problem', message));
  }
  get engine() { return this.transcription.engine; }
  get whisperLanguage() { return this.transcription.whisperLanguage; }
  get idleTimeoutMs() { return this.transcription.idleTimeoutMs; }
  get pending() { return this.transcription.pending; }
  get pendingCount() { return Math.max(this.transcription.pendingCount, this.jobs.size); }
  // Draining a recording still waits for durable journal commits. A reply
  // only depends on the complete, synchronously published batch of turns.
  get pendingTranscripts() { return Math.max(this.transcription.pendingCount, this.jobs.size - this.committing); }
  get asr() { return this.transcription.asr; }
  get unloading() { return this.transcription.unloading; }
  usesCodex() { return this.transcription.usesCodex(); }
  engineLabel() { return this.transcription.engineLabel(); }
  get capture() { return this.captureProcess?.child; }
  get browserMicrophoneWaiting() { return this.browserMicrophoneReady === false; }
  get voiceActive() { return this.playback.active; }
  get speakerProvider() {
    const worker = this.processing;
    return worker?.diarization && worker.diarizationReady && !worker.closed ? worker.provider : undefined;
  }
  playVoice(text, device, language) {
    this.stopVoice();
    if (this.closed || this.starting || this.captureProcess?.stopping) return;
    this.playback.play(this.capture, text, device, language);
  }
  enqueueVoice(text, device, language, onStarted) {
    if (!this.closed && !this.starting && !this.captureProcess?.stopping) {
      this.playback.enqueue(this.capture, text, device, language, onStarted);
    }
  }
  stopVoice() { this.playback.stop(); }
  setEngine(engine, language) { this.transcription.setEngine(engine, language); }
  prepare() { return this.transcription.prepare(); }
  transcribe(file, source, hint) { return this.transcription.transcribe(file, source, hint); }

  queueSegment(segment, sessionId, processing, echo, diarization) {
    const options = { processing, echo, diarization };
    const job = this.publishSegment(segment, sessionId, options).catch(error => {
      this.lastError = error;
      this.emit('problem', error);
      if (!this.captureProcess?.stopping) void this.stop();
    });
    void this.#trackSegment(job);
  }

  async #trackSegment(job) {
    this.jobs.add(job);
    this.emit('pending');
    try {
      await job;
    } finally {
      this.jobs.delete(job);
      this.emit('pending');
      this.transcription.scheduleIdleUnload();
    }
  }

  async publishSegment(segment, sessionId, options) {
    const turn = this.speechTurn;
    // The local voice can leak into the microphone even when the system tap excludes it.
    const duringVoicePlayback = segment.source === 'Me' && (this.micDuringPlayback || this.voiceActive);
    const hint = this.engine === 'whisper' ? this.speechHint?.(sessionId) : undefined;
    const transcribe = (file, source) => this.transcribe(file, source, hint);
    const commit = await this.journal?.register(segment, sessionId, duringVoicePlayback);
    if (segment.source === 'Computer' && this.refinement && this.refinement.sessionId === sessionId) {
      await this.refinement.capture(segment.path, segment.at);
    }
    const wordAligned = this.engine === 'gigaam' || this.engine === 'tinyasr';
    // Publish all speaker turns synchronously so no save can split a segment.
    const turns = await Array.fromAsync(transcribeCapturedSegment(segment, { ...options, transcribe, wordAligned, keepSource: !!commit }));
    for (const transcript of turns) {
      this.emit('transcript', { ...transcript, sessionId, ...(duringVoicePlayback && { duringVoicePlayback: true }),
        ...(turn !== this.speechTurn && { superseded: true }) });
    }
    if (commit) {
      const saved = commit();
      this.committing++;
      try {
        this.emit('pending');
        await saved;
      } finally { this.committing--; }
    }
  }

  recoverPending() {
    if (this.recovering) return this.recovering;
    this.recovering = this.journal.recover(async (wav, sessionId, entry) => {
      // Replaying an interrupted upload must never send audio to a provider twice.
      const { source, at, duration, voicedDuration, speechEndedAt, duringVoicePlayback } = entry;
      const hint = this.engine === 'whisper' ? this.speechHint?.(sessionId) : undefined;
      const result = await this.transcription.transcribeLocal(wav, source, hint);
      if (result.text?.trim()) this.emit('transcript', {
        ...result, source, at, duration, voicedDuration, speechEndedAt, duringVoicePlayback, sessionId, recovered: true,
      });
    }).finally(() => { this.recovering = undefined; });
    // Let the recovery caller report errors. A simultaneous recording start
    // must wait for these jobs but can still use a different speech engine.
    void this.#trackSegment(this.recovering.catch(() => {}));
    return this.recovering;
  }

  setSpeech(active, source) {
    if (source === 'Me') {
      if (active && !this.microphoneSpeaking) {
        this.micDuringPlayback = this.voiceActive || performance.now() - this.voiceEndedAt < 250;
        this.nextPreview = performance.now() + (this.usesCodex() ? 550 : 280);
      }
      this.microphoneSpeaking = active;
    } else if (source === 'Computer') this.computerSpeaking = active;
    else return;
    if (active) this.speechTurn = Symbol();
    this.emit('speech', active, source);
  }

  setSpeechPreviews(enabled) {
    this.previewsEnabled = enabled;
    if (!enabled) this.cancelPreview();
  }

  cancelPreview() {
    this.previewController?.abort();
    this.lastPreviewEnd = undefined;
  }

  canPreview(capture) {
    return this.previewsEnabled && this.microphoneSpeaking && !this.computerSpeaking &&
      !this.voiceActive && !this.micDuringPlayback && this.listening && !this.closed &&
      capture === this.captureProcess && !capture.stopping && !this.previewController && !this.pendingCount;
  }

  async previewMicrophone(capture, message, sessionId, processing, echo) {
    if (!this.canPreview(capture) || !Number.isFinite(message.at) || !Number.isFinite(message.speechEndedAt) ||
        message.speechEndedAt === this.lastPreviewEnd || typeof message.pcm !== 'string' || message.pcm.length > 700000) return;
    const controller = this.previewController = new AbortController();
    this.lastPreviewEnd = message.speechEndedAt;
    try {
      let wav = writeWav(decodePcm(Buffer.from(message.pcm, 'base64')));
      if (echo) {
        const cleaned = await processing?.process('echo', wav, message.at);
        if (!cleaned || cleaned.skip) return;
        if (cleaned.audio) wav = Buffer.from(cleaned.audio);
      }
      if (controller.signal.aborted || this.pendingCount) return;
      const hint = this.engine === 'whisper' ? this.speechHint?.(sessionId) : undefined;
      const result = await this.transcription.preview(wav, hint, controller.signal);
      if (!controller.signal.aborted && result?.text?.trim()) {
        this.emit('speech-preview', { sessionId, source: 'Me', text: result.text, at: message.at, speechEndedAt: message.speechEndedAt });
      }
    } catch { /* Speculative recognition must never stop the recording. */ }
    finally { this.previewController = undefined; }
  }

  stopBrowserMicrophone() {
    this.browserMicrophone?.stop();
    this.browserMicrophoneReady = undefined;
  }

  onCaptureMessage(capture, message, { sessionId, processing, echo, diarization }) {
    switch (message.type) {
      case 'status':
        this.emit('status', message.message.replace('local Parakeet', this.engineLabel()));
        break;
      case 'started':
        this.listening = true;
        this.emit('listening', true);
        break;
      case 'level':
        this.emit('level', message);
        // Meter packets arrive about every 150 ms. Ask only while the worker is idle.
        if (message.source === 'Me' && this.canPreview(capture) && performance.now() >= this.nextPreview) {
          // GigaAM is fast enough for every other meter packet. The idle
          // check prevents a preview backlog on slower machines.
          const interval = this.usesCodex() ? 1200 : this.engine === 'gigaam' ? 270 : 420;
          this.nextPreview = performance.now() + interval;
          capture.previewMicrophone();
        }
        break;
      case 'mic-preview':
        void this.previewMicrophone(capture, message, sessionId, processing, echo);
        break;
      case 'speech':
        this.setSpeech(message.active === true, message.source ?? 'Computer');
        break;
      case 'voice-playing':
        this.playback.started(capture.child, message);
        break;
      case 'voice-finished':
        this.playback.finished(capture.child, message);
        break;
      case 'reference':
        processing?.reference(message);
        break;
      case 'error':
        this.lastError = new Error(message.message);
        capture.failStartup(this.lastError);
        if (this.listening) this.emit('problem', this.lastError);
        void this.stop();
        break;
      case 'segment':
        if (message.source === 'Me') this.cancelPreview();
        this.queueSegment(message, sessionId, processing, echo, diarization);
        break;
    }
  }

  resetSpeech() {
    this.cancelPreview();
    this.computerSpeaking = false;
    this.microphoneSpeaking = false;
    this.micDuringPlayback = false;
  }

  onCaptureClose(capture, result, sessionId) {
    const active = this.listening && !this.starting;
    const workerFailure = this.failedCapture === capture;
    this.failedCapture = undefined;
    this.stopBrowserMicrophone();
    this.playback.childClosed(capture.child);
    this.captureProcess = null;
    this.resetSpeech();
    this.listening = false;
    this.emit('listening', false);
    this.transcription.scheduleIdleUnload();

    // Startup and explicit stops already have their own error paths.
    if (!result.ready || this.closed) return;
    if (!result.expected && !this.lastError) {
      const reason = result.signal || `exit ${result.code}`;
      this.lastError = `Audio capture stopped unexpectedly (${reason}). Check the microphone connection and retry Listen.`;
      this.emit('problem', this.lastError);
    } else if (!workerFailure) return;
    if (active) this.emit('capture-crashed', sessionId);
  }

  processingFor(engine) {
    if (!this.processing || this.processing.closed || this.processing.engine !== engine) {
      this.processing?.close();
      this.processing = new AudioProcessing(path.join(this.directory, '../models'),
        message => this.emit('processing', message), engine, path.join(path.dirname(this.helper), 'ArtemioDiarize'),
        this.hardwareAcceleration);
    }
    return this.processing;
  }

  prepareSpeakers(engine) {
    if (this.closed || this.capture || this.starting) return;
    if (!engine) {
      this.processing?.close();
      this.processing = null;
      this.emit('processing', '');
      return;
    }
    try { this.processingFor(engine).prepare(); }
    catch { this.emit('processing', 'Could not load the speaker model. Start recording to retry.'); }
  }

  async start({ microphone = '', microphoneBrowser = '', pid = '', sessionId, echo = false, diarization = false,
    diarizationEngine = 'community-1', refineSpeakers = false, speaker = 1 } = {}) {
    if (this.closed) throw new Error('Audio pipeline is closed.');
    if (this.capture || this.starting) throw new Error('Audio capture has already started or is starting.');
    if (microphoneBrowser && !this.browserMicrophone) throw new Error('Browser microphones require macOS.');
    if (microphoneBrowser) echo = diarization = false;
    const startup = this.starting = new AbortController();
    this.transcription.cancelIdleUnload();
    try {
      this.stopVoice();
      await this.playback.detachedHelperClosed;
      await this.drain();
      startup.signal.throwIfAborted();
      this.lastError = null;
      const shareCpu = diarization && diarizationEngine === 'community-1' && this.hardwareAcceleration &&
        process.platform === 'darwin' && process.arch === 'arm64';
      await this.transcription.prepareForRecording(() => this.prepare(), shareCpu);
      startup.signal.throwIfAborted();
      this.emit('status', microphoneBrowser ? 'Starting computer audio…' : 'Starting microphone and system audio recording…');
      await fs.mkdir(this.directory, { recursive: true });
      startup.signal.throwIfAborted();
      const { args: prefix = [], env } = this.captureLaunch;
      const inputs = microphoneBrowser ? ['--computer-only'] : ['--microphone', microphone];
      const args = [...prefix, '--listen', this.directory, ...inputs, '--pid', String(pid)];
      const status = message => this.emit('processing', message);
      status('');
      const cache = path.join(this.directory, '../models');
      if (!diarization || !refineSpeakers || this.refinement?.sessionId !== sessionId) this.discardRefinement();
      if (diarization && refineSpeakers && !this.refinement) {
        try { this.refinement = new MeetingRefinement(cache, sessionId, this.hardwareAcceleration); }
        catch { status('Speaker refinement unavailable. Recording continues.'); }
      }
      let processing;
      if (echo || diarization) {
        try {
          processing = this.processingFor(diarizationEngine);
          processing.start({ diarization, speaker, sessionId });
        } catch {
          status('Audio processing unavailable. Recording continues.');
        }
      } else if (this.processing) {
        this.processing.close();
        this.processing = null;
      }
      if (echo && processing) args.push('--echo-reference');
      this.resetSpeech();
      this.browserMicrophoneReady = microphoneBrowser ? false : undefined;
      const capture = new CaptureProcess({
        command: this.helper, args, env, startupTimeout: this.startupTimeout,
        onMessage: message => this.onCaptureMessage(capture, message, { sessionId, processing, echo, diarization }),
        onClose: result => this.onCaptureClose(capture, result, sessionId),
      });
      this.captureProcess = capture;
      await capture.started;
      this.#checkCapture(startup.signal);
      if (microphoneBrowser) {
        try {
          await this.browserMicrophone.start({ browser: microphoneBrowser,
            onPCM: pcm => capture.pushMicrophone(pcm),
            onDisconnect: error => {
              this.emit('problem', error);
              void this.stop();
            },
          });
        } catch (error) {
          await this.stop();
          throw error;
        }
        // Stopping the browser microphone also resolves its pending start.
        this.#checkCapture(startup.signal);
        this.browserMicrophoneReady = true;
        this.emit('microphone-status');
      }
    } finally { this.starting = null; this.transcription.scheduleIdleUnload(); }
  }

  #checkCapture(signal) {
    if (this.lastError) throw this.lastError instanceof Error ? this.lastError : new Error(this.lastError);
    signal?.throwIfAborted();
  }

  async flush() {
    try {
      if (this.listening) await this.captureProcess?.flush();
    } catch (error) {
      if (!this.lastError) throw error;
    }
    await this.drain();
    this.#checkCapture();
  }

  async drain() { await Promise.all(this.jobs); }

  trackSpeaker(sessionId, entry) {
    if (entry.source === 'Computer' && this.refinement && !this.refinement.closed && this.refinement.sessionId === sessionId) {
      this.refinement.entries.add(entry);
    }
  }

  discardRefinement() {
    const termination = this.refinement?.close();
    this.refinement = null;
    return termination;
  }

  async finishRefinement(sessionId, nextSpeaker) {
    const refinement = this.refinement;
    if (!refinement || refinement.sessionId !== sessionId) return;
    this.emit('processing', 'Refining speakers with Community-1…');
    let updated = false;
    try { updated = await refinement.finish(nextSpeaker); }
    catch { /* An optional review must never prevent session notes. */ }
    finally {
      this.discardRefinement();
      // The final pass can renumber voices. Never reuse stale live centroids.
      this.processing?.close();
      this.processing = null;
      this.emit('processing', updated ? 'Speaker labels updated.' : 'Could not refine speakers. Original labels kept.');
    }
  }

  async stop({ workerFailure = false } = {}) {
    // A user stop while a failed worker's capture is winding down must win.
    this.failedCapture = workerFailure ? this.captureProcess : undefined;
    if (this.listening && !this.captureProcess?.stopping) this.emit('stopping');
    this.starting?.abort(new Error('The operation was cancelled.'));
    this.cancelPreview();
    this.stopBrowserMicrophone();
    this.stopVoice();
    await this.captureProcess?.stop();
    await this.drain();
    this.transcription.scheduleIdleUnload();
  }

  close() {
    if (this.closing) return this.closing;
    this.starting?.abort(new Error('Audio pipeline is closed.'));
    this.cancelPreview();
    this.closed = true;
    const review = this.discardRefinement();
    this.stopBrowserMicrophone();
    this.stopVoice();
    this.captureProcess?.kill();
    this.transcription.close();
    // Let worker threads release native model and device resources before
    // Electron tears down the process.
    this.closing = Promise.allSettled([review, this.processing?.close()]);
    return this.closing;
  }
}
module.exports = { AudioPipeline };
