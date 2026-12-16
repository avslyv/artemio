const { spawn } = require('node:child_process');
const { readJsonLines } = require('../shared/json-lines.cjs');

const STARTUP_ERRORS = {
  win32: 'Audio capture timed out. Check your Windows microphone and playback settings, then try again.',
  linux: 'Audio capture timed out. Check your Linux sound settings and try again.',
  darwin: 'Audio capture timed out. Check access to the microphone and system audio in macOS, then retry.',
};

class CaptureProcess {
  #ready = false;
  #stopping = false;
  #sequence = 0;
  #flushes = new Map();
  #started = Promise.withResolvers();
  #exit = Promise.withResolvers();
  #deadline;

  constructor({ command, args, env, startupTimeout, onMessage, onClose }) {
    const child = this.child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env },
    });
    const lines = readJsonLines(child.stdout, message => {
      if (message.type === 'started') {
        this.#ready = true;
        clearTimeout(this.#deadline);
      }
      if (message.type === 'flushed') this.#flushes.get(message.id)?.resolve();
      onMessage(message);
      if (message.type === 'started') this.#started.resolve();
    });
    this.#deadline = setTimeout(() => {
      this.failStartup(new Error(STARTUP_ERRORS[process.platform] || STARTUP_ERRORS.darwin));
      child.kill();
    }, startupTimeout);
    child.stdin.on('error', () => {});
    child.stderr.resume();
    child.on('error', error => this.failStartup(error));
    child.once('close', (code, signal) => {
      clearTimeout(this.#deadline);
      lines.close();
      if (!this.#ready) this.failStartup(new Error('Audio capture stopped during startup. Check permission to record the microphone and system audio.'));
      onClose({ ready: this.#ready, expected: this.#stopping, code, signal });
      for (const wait of this.#flushes.values()) wait.reject(new Error('Audio capture stopped before it could flush. Try Assist again.'));
      this.#exit.resolve();
    });
  }

  get started() { return this.#started.promise; }

  get stopping() { return this.#stopping; }

  pushMicrophone(pcm) {
    if (!this.#stopping && this.child.stdin.writable && this.child.stdin.writableLength < 65536) {
      this.child.stdin.write(`mic-pcm:${pcm}\n`);
    }
  }

  failStartup(error) {
    clearTimeout(this.#deadline);
    this.#started.reject(error);
  }

  async flush() {
    if (!this.#ready || this.child.exitCode !== null || this.child.signalCode !== null) return;
    const id = String(++this.#sequence);
    const wait = Promise.withResolvers();
    const deadline = setTimeout(() => wait.reject(new Error('Processing the latest audio timed out. Try Assist again.')), 5000);
    this.#flushes.set(id, wait);
    try {
      this.child.stdin.write(`flush:${id}\n`);
      await wait.promise;
    } finally {
      clearTimeout(deadline);
      this.#flushes.delete(id);
    }
  }

  async stop() {
    if (this.#stopping) return this.#exit.promise;
    this.#stopping = true;
    if (this.child.exitCode !== null || this.child.signalCode !== null) return this.#exit.promise;
    const deadline = setTimeout(() => this.child.kill(), 3000);
    try {
      this.child.stdin.end('stop\n');
      await this.#exit.promise;
    } finally {
      clearTimeout(deadline);
    }
  }

  kill() {
    this.#stopping = true;
    this.child.kill();
  }
}

module.exports = { CaptureProcess };
