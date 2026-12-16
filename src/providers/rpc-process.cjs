const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { UiError } = require('../shared/errors.cjs');
const { readJsonLines } = require('../shared/json-lines.cjs');

const unsupported = {
  error: { code: -32601, message: 'Interactive tools are not available in Artёmio. Answer using supplied context.' },
};

function stopped(provider, code, signal, log) {
  if (code === 127 && provider === 'Codex' && /env: (?:.*\/)?node: (?:No such file|not found)/i.test(log)) {
    return new Error('Codex CLI could not start because Node.js was not found.');
  }
  return new Error(`${provider} stopped (${signal || code}). Reconnect to continue.`);
}

function deadline(provider, method) {
  if (provider === 'Codex') return new UiError('Codex request {method} timed out. Try reconnecting.', { method });
  return new UiError('{provider} request {method} timed out. Try reconnecting.', { provider, method });
}

class RpcProcess extends EventEmitter {
  pending = new Map();
  sequence = 0;
  closed = false;
  stderr = '';

  constructor(command, args, settings = {}) {
    super();
    const { provider = 'Codex', jsonrpc, replyToRequest, ...options } = settings;
    this.provider = provider;
    this.jsonrpc = jsonrpc;
    this.replyToRequest = replyToRequest;
    const child = spawn(command, args, { ...options, windowsHide: true, stdio: 'pipe' });
    this.child = child;
    const reader = readJsonLines(child.stdout, frame => this.#receive(frame));
    child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-4000); });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') this.fail(error);
    });
    child.on('error', error => this.fail(error));
    child.once('close', (code, signal) => {
      this.fail(stopped(provider, code, signal, this.stderr));
      reader.close();
    });
  }

  async #reply(frame) {
    let response;
    try { response = await this.replyToRequest?.(frame); }
    catch { response = unsupported; }
    if (!this.closed) this.send({ id: frame.id, ...(response || unsupported) });
  }

  #receive(frame) {
    if (this.closed) return;
    const { id, method, result, error } = frame;
    if (id == null) {
      this.emit('notification', frame);
    } else if (method) {
      void this.#reply(frame).catch(error => this.fail(error));
    } else if (this.pending.has(id)) {
      if (!error) return this.#settle(id, null, result);
      const failure = new Error(error.message || JSON.stringify(error));
      failure.code = error.code;
      this.#settle(id, failure);
    }
  }

  send(frame) {
    if (this.closed) throw new Error(`${this.provider} is disconnected. Reconnect to continue.`);
    const envelope = this.jsonrpc ? { jsonrpc: this.jsonrpc, ...frame } : frame;
    this.child.stdin.write(JSON.stringify(envelope) + '\n');
  }

  #settle(id, failure, value) {
    const complete = this.pending.get(id);
    if (!complete) return;
    this.pending.delete(id);
    complete(failure, value);
  }

  request(method, params = {}, timeout = 30_000) {
    const frame = { id: ++this.sequence, method, params };
    return new Promise((resolve, reject) => {
      const expire = () => {
        this.#settle(frame.id, deadline(this.provider, method));
        this.emit('diagnostic', this.stderr);
      };
      const deadlineTimer = setTimeout(expire, timeout);
      this.pending.set(frame.id, (error, value) => {
        clearTimeout(deadlineTimer);
        if (error) reject(error);
        else resolve(value);
      });
      try {
        this.send(frame);
      } catch (failure) {
        this.#settle(frame.id, failure);
      }
    });
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    const calls = Array.from(this.pending.values());
    this.pending.clear();
    for (const finish of calls) finish(error);
    this.emit('disconnected', error);
  }

  close() {
    this.fail(new Error(this.provider + ' connection closed.'));
    this.child.stdin.end();
    this.child.kill();
  }
}

module.exports = { RpcProcess };
