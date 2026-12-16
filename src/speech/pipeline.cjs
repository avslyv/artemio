const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { AudioProcessing } = require('./processing.cjs');
const { CaptureProcess } = require('./capture-process.cjs');
const { AnswerPlayback } = require('./answer-playback.cjs');
const { transcribeCapturedSegment } = require('./captured-segment.cjs');
const { SpeechTranscription } = require('./transcription.cjs');
const { UiError } = require('../shared/errors.cjs');

class AudioPipeline extends EventEmitter {
  constructor({ helper, captureLaunch = {}, python, worker, workerLaunch, prepareModel, speechHint, directory, dictation = null, browserMicrophone, engine = 'parakeet', whisperLanguage = 'auto', startupTimeout = 15000, idleTimeoutMs }) {
    super();
    Object.assign(this, { helper, directory, dictation, browserMicrophone, startupTimeout });
    this.captureLaunch = captureLaunch;
    this.speechHint = speechHint;
    this.jobs = new Set();
    this.listening = false;
    this.transcription = new SpeechTranscription({
      workerLaunch: workerLaunch || { command: python, args: ['-u', worker], env: { TOKENIZERS_PARALLELISM: 'false' } },
      prepareModel, dictation, engine, whisperLanguage, idleTimeoutMs,
      captureBusy: () => this.starting || this.captureProcess || this.listening || this.jobs.size,
    });
    this.transcription.on('status', status => this.emit('status', status));
    this.transcription.on('pending', () => this.emit('pending'));
    this.transcription.on('worker-stopped', label => {
      if (this.listening && !this.closed) {
        this.lastError = new UiError('{model} stopped. Listening has stopped.', label);
        this.emit('problem', this.lastError);
        void this.stop();
      }
    });
    this.playback = new AnswerPlayback(helper);
    this.playback.on('change', () => {
      if (!this.playback.active) this.voiceEndedAt = performance.now();
      this.emit('voice');
    });
    this.playback.on('problem', message => this.emit('voice-problem', message));
  }
  get engine() { return this.transcription.engine; }
  get whisperLanguage() { return this.transcription.whisperLanguage; }
  get idleTimeoutMs() { return this.transcription.idleTimeoutMs; }
  get pending() { return this.transcription.pending; }
  get pendingCount() { return Math.max(this.pending.size, this.jobs.size); }
  get asr() { return this.transcription.asr; }
  get unloading() { return this.transcription.unloading; }
  usesCodex() { return this.transcription.usesCodex(); }
  engineLabel() { return this.transcription.engineLabel(); }
  get capture() { return this.captureProcess?.child; }
  get browserMicrophoneWaiting() { return this.browserMicrophoneReady === false; }
  get voiceActive() { return this.playback.active; }
  playVoice(text, device, language) {
    this.stopVoice();
    if (this.closed || this.starting || this.captureProcess?.stopping) return;
    this.playback.play(this.capture, text, device, language);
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
    // The local voice can leak into the microphone even when the system tap excludes it.
    const duringVoicePlayback = segment.source === 'Me' && (this.micDuringPlayback || this.voiceActive);
    const hint = this.engine === 'whisper' ? this.speechHint?.(sessionId) : undefined;
    const transcribe = (file, source) => this.transcribe(file, source, hint);
    for await (const transcript of transcribeCapturedSegment(segment, { ...options, transcribe })) {
      this.emit('transcript', { ...transcript, sessionId, ...(duringVoicePlayback && { duringVoicePlayback: true }) });
    }
  }

  setSpeech(active, source) {
    if (source === 'Me') {
      if (active && !this.microphoneSpeaking) {
        this.micDuringPlayback = this.voiceActive || performance.now() - this.voiceEndedAt < 250;
      }
      this.microphoneSpeaking = active;
    } else if (source === 'Computer') this.computerSpeaking = active;
    else return;
    this.emit('speech', active, source);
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
        break;
      case 'speech':
        this.setSpeech(message.active === true, message.source ?? 'Computer');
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
        this.queueSegment(message, sessionId, processing, echo, diarization);
        break;
    }
  }

  resetSpeech() {
    this.computerSpeaking = false;
    this.microphoneSpeaking = false;
    this.micDuringPlayback = false;
  }

  onCaptureClose(capture, result) {
    this.stopBrowserMicrophone();
    this.playback.childClosed(capture.child);
    this.captureProcess = null;
    this.resetSpeech();
    this.listening = false;
    this.emit('listening', false);
    this.transcription.scheduleIdleUnload();

    // Startup and explicit stops already have their own error paths.
    if (!result.ready || result.expected || this.closed || this.lastError) return;
    const reason = result.signal || `exit ${result.code}`;
    this.lastError = `Audio capture stopped unexpectedly (${reason}). Check the microphone connection and retry Listen.`;
    this.emit('problem', this.lastError);
  }

  async start({ microphone = '', microphoneBrowser = '', pid = '', sessionId, echo = false, diarization = false, speaker = 1 } = {}) {
    if (this.capture || this.starting) throw new Error('Audio capture has already started or is starting.');
    if (microphoneBrowser && !this.browserMicrophone) throw new Error('Browser microphones require macOS.');
    if (microphoneBrowser) echo = false;
    this.starting = true;
    this.transcription.cancelIdleUnload();
    try {
      this.stopVoice();
      await this.playback.detachedHelperClosed;
      await this.drain();
      this.lastError = null;
      await this.transcription.prepareForRecording(() => this.prepare());
      if (this.closed) throw new Error('Audio pipeline is closed.');
      this.emit('status', microphoneBrowser ? 'Starting computer audio…' : 'Starting microphone and system audio recording…');
      await fs.mkdir(this.directory, { recursive: true });
      if (this.closed) throw new Error('Audio pipeline is closed.');
      const { args: prefix = [], env } = this.captureLaunch;
      const inputs = microphoneBrowser ? ['--computer-only'] : ['--microphone', microphone];
      const args = [...prefix, '--listen', this.directory, ...inputs, '--pid', String(pid)];
      const status = message => this.emit('processing', message);
      status('');
      let processing;
      if (echo || diarization) {
        try {
          if (!this.processing || this.processing.closed) {
            this.processing = new AudioProcessing(path.join(this.directory, '../models'), status);
          }
          processing = this.processing;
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
        onClose: result => this.onCaptureClose(capture, result),
      });
      this.captureProcess = capture;
      await capture.started;
      if (microphoneBrowser && this.captureProcess === capture && !capture.stopping) {
        try {
          await this.browserMicrophone.start({ browser: microphoneBrowser,
            onPCM: pcm => capture.pushMicrophone(pcm),
            onDisconnect: error => {
              this.emit('problem', error);
              void this.stop();
            },
          });
          if (this.captureProcess === capture && !capture.stopping) {
            this.browserMicrophoneReady = true;
            this.emit('microphone-status');
          }
        } catch (error) {
          await this.stop();
          throw error;
        }
      }
    } finally { this.starting = false; this.transcription.scheduleIdleUnload(); }
  }
  async flush() {
    try {
      if (this.listening) await this.captureProcess?.flush();
    } catch (error) {
      if (!this.lastError) throw error;
    }
    await this.drain();
    if (this.lastError) throw this.lastError instanceof Error ? this.lastError : new Error(this.lastError);
  }

  async drain() { await Promise.all(this.jobs); }

  async stop() {
    this.stopBrowserMicrophone();
    this.stopVoice();
    await this.captureProcess?.stop();
    await this.drain();
    this.transcription.scheduleIdleUnload();
  }

  close() {
    this.closed = true;
    this.stopBrowserMicrophone();
    this.stopVoice();
    this.captureProcess?.kill();
    this.transcription.close();
    this.processing?.close();
  }
}
module.exports = { AudioPipeline };
