const fs = require('node:fs/promises');
const path = require('node:path');

const WINDOW_EVENTS = [
  ['focus', 'blur'], ['show', 'hide', 'resized'],
  ['unresponsive', 'responsive'], ['sheet-begin', 'sheet-end'],
].flat();
const DEFAULT_INTERVAL_MS = 5_000;
const LOG_CAPACITY = 1024 ** 2;

function openDiagnosticLog(directory, maxBytes) {
  const current = path.join(directory, 'input.jsonl');
  const previous = path.join(directory, 'input.previous.jsonl');
  let bytes;
  let pending = Promise.resolve();

  function append(entry) {
    const line = JSON.stringify(entry) + '\n';
    const length = Buffer.byteLength(line);
    if (length > maxBytes) return;

    pending = pending.then(async () => {
      if (bytes === undefined) {
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        bytes = await fs.stat(current).then(stat => stat.size, error => {
          if (error.code === 'ENOENT') return 0;
          throw error;
        });
      }
      if (bytes + length > maxBytes) {
        await fs.rename(current, previous).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        bytes = 0;
      }
      await fs.appendFile(current, line, { mode: 0o600 });
      bytes += length;
    }).catch(() => {
      // Re-read the file size on the next entry after a write failure.
      bytes = undefined;
    });
  }

  return { append, flush: () => pending };
}

function inputCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

class WindowHealthMonitor {
  #win;
  #getContext;
  #now;
  #log;
  #unlisten = [];
  #timer;
  #disposed = false;
  #counts = { nativeKeys: 0, nativeClicks: 0 };
  #sequence = 0;
  #pendingPing = null;

  constructor(options) {
    const { win, ipcMain, directory, getContext = () => ({}), now = Date.now } = options;
    const { intervalMs = DEFAULT_INTERVAL_MS, maxBytes = LOG_CAPACITY } = options;
    this.#win = win;
    this.#getContext = getContext;
    this.#now = now;
    this.#log = openDiagnosticLog(directory, maxBytes);

    for (const event of WINDOW_EVENTS) this.#listen(win, event, () => this.record(event));
    this.#countEvents('before-input-event', 'keyDown', 'nativeKeys');
    this.#countEvents('before-mouse-event', 'mouseDown', 'nativeClicks');
    this.#listen(win.webContents, 'render-process-gone', (_event, { reason, exitCode }) => {
      this.#pendingPing = null;
      this.record('renderer-exit', { reason, exitCode });
    });
    this.#listen(ipcMain, 'input-health', (event, data) => this.#recordReply(event.sender, data));

    this.record('start', { pid: process.pid, electron: process.versions.electron });
    this.#timer = setInterval(() => this.#sendPing(), intervalMs);
    this.#timer.unref?.();
  }

  #countEvents(channel, kind, field) {
    this.#listen(this.#win.webContents, channel, (_, { type }) => {
      if (type === kind) this.#counts[field]++;
    });
  }

  #listen(source, event, listener) {
    source.on(event, listener);
    this.#unlisten.push(() => source.removeListener(event, listener));
  }

  record(event, extra = {}) {
    const win = this.#win;
    if (this.#disposed || win.isDestroyed()) return;

    this.#log.append({
      at: this.#now(), event,
      focused: win.isFocused(), focusable: win.isFocusable(), enabled: win.isEnabled(),
      visible: win.isVisible(), webFocused: win.webContents.isFocused(),
      ...this.#counts,
      ...this.#getContext(), ...extra,
    });
  }

  #sendPing() {
    const win = this.#win;
    if (this.#disposed || win.isDestroyed()) return;
    const sequence = ++this.#sequence;
    this.#pendingPing = { sequence, sentAt: this.#now() };
    this.record('main-health', { sequence });
    win.webContents.send('input-health-ping', sequence);
  }

  #recordReply(sender, data) {
    const ping = this.#pendingPing;
    if (!ping || sender !== this.#win.webContents || data?.sequence !== ping.sequence) return;

    this.#pendingPing = null;
    const { keys, clicks, inputs, errors, rejections, focused, visible } = data;
    this.record('renderer-health', {
      roundTripMs: this.#now() - ping.sentAt,
      domKeys: inputCount(keys), domClicks: inputCount(clicks), domInputs: inputCount(inputs),
      errors: inputCount(errors), rejections: inputCount(rejections),
      documentFocused: focused === true, documentVisible: visible === true,
    });
  }

  dispose() {
    if (!this.#disposed) {
      this.record('stop');
      this.#disposed = true;
      this.#pendingPing = null;
      clearInterval(this.#timer);
      for (const unlisten of this.#unlisten.splice(0)) unlisten();
    }
    return this.#log.flush();
  }
}

module.exports = { WindowHealthMonitor };
