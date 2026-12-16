const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { readJsonLines } = require('../shared/json-lines.cjs');

class AnswerPlayback extends EventEmitter {
  #playing;
  #standalone;
  #sequence = 0;

  constructor(helper) {
    super();
    this.helper = helper;
  }

  get active() { return !!this.#playing; }

  get detachedHelperClosed() { return this.#standalone?.closed; }

  play(capture, text, device, language) {
    const child = capture || this.#startHelper();
    const id = String(++this.#sequence);
    this.#playing = { child, id, standalone: !capture };
    child.stdin.write(`speak:${JSON.stringify({ id, text, device, language })}\n`);
    this.emit('change');
  }

  #startHelper() {
    const child = spawn(this.helper, ['--play-answers'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    child.stdin.on('error', () => {});
    child.on('error', () => {}); // The close event also covers spawn failure.
    const lines = readJsonLines(child.stdout, message => {
      if (message.type === 'voice-finished') this.finished(child, message);
    });
    const exit = Promise.withResolvers();
    const helper = { child, closed: exit.promise };
    this.#standalone = helper;
    child.once('close', () => {
      lines.close();
      if (helper === this.#standalone) this.#standalone = null;
      this.childClosed(child);
      exit.resolve();
    });
    return child;
  }

  finished(child, { id, message }) {
    if (this.#playing?.child !== child || this.#playing.id !== id) return;
    const { standalone } = this.#playing;
    this.#clear();
    if (standalone) child.stdin.end();
    if (message) this.emit('problem', message);
  }

  childClosed(child) {
    if (this.#playing?.child !== child) return;
    this.#clear();
    this.emit('problem', 'Voice playback stopped unexpectedly.');
  }

  stop() {
    if (!this.#playing) return;
    const { child, standalone } = this.#playing;
    this.#clear();
    if (standalone) child.stdin.end('stop-speaking\n');
    else child.stdin.write('stop-speaking\n');
  }

  #clear() {
    this.#playing = null;
    this.emit('change');
  }
}

module.exports = { AnswerPlayback };
