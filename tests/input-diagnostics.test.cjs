const { WindowHealthMonitor } = require('../src/main/windows/window-health.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { EventEmitter } = require('node:events');
const { runInNewContext } = require('node:vm');

async function observe(t, options) {
  const directory = await mkdtemp(join(tmpdir(), 'artemio-input-'));
  const ipc = new EventEmitter();
  const view = new EventEmitter();
  const window = new EventEmitter();
  const yes = () => true;
  const ping = t.mock.fn();
  Object.assign(view, { isFocused: yes, send: ping });
  Object.assign(window, {
    webContents: view, isDestroyed: () => false, isVisible: yes, isEnabled: yes, isFocusable: yes, isFocused: yes,
  });
  const monitor = new WindowHealthMonitor({ win: window, directory, ipcMain: ipc, ...options });
  t.after(async () => {
    await monitor.dispose();
    await rm(directory, { recursive: true, force: true });
  });
  const read = (file = 'input.jsonl') => readFile(join(directory, file), 'utf8');
  return { view, ipc, window, monitor, read, ping };
}

test('Health samples correlate native and DOM counters without recording input or inventing replies', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { view, ipc, monitor, read, ping } = await observe(t);
  const inputs = [
    ['before-input-event', { type: 'keyDown', key: 'PRIVATE KEY' }],
    ['before-mouse-event', { type: 'mouseDown', x: 999, y: 888 }],
  ];
  for (const [channel, event] of inputs) view.emit(channel, {}, event);
  t.mock.timers.tick(5000);
  const [channel, sequence] = ping.mock.calls[0].arguments;
  assert.equal(channel, 'input-health-ping');
  const valid = { keys: 1, clicks: 1, inputs: 1, focused: true, visible: true, text: 'PRIVATE TEXT' };
  const invalid = { keys: 900 };
  for (const [sender, payload] of [[{}, invalid], [view, valid], [view, invalid]]) {
    ipc.emit('input-health', { sender }, { ...payload, sequence });
  }
  t.mock.timers.tick(5000);
  await monitor.dispose();
  const log = await read();
  assert.doesNotMatch(log, /PRIVATE/);
  const records = log.trim().split('\n').map(JSON.parse);
  const reports = records.filter(({ event }) => event === 'renderer-health');
  assert.equal(reports.length, 1);
  const [report] = reports;
  for (const counter of ['nativeKeys', 'nativeClicks', 'domKeys', 'domClicks', 'domInputs']) {
    assert.equal(report[counter], 1, counter);
  }
  assert.equal(records.at(-2).event, 'main-health');
  for (const row of records) {
    for (const field of ['key', 'text', 'x', 'y']) assert.equal(field in row, false);
  }
});

test('Disposal removes every listener after rotating and bounding both diagnostic logs', async t => {
  const maxBytes = 700;
  const { monitor, view, window, ipc, read } = await observe(t, { maxBytes });
  for (let count = 30; count; --count) monitor.record('focus');
  monitor.record('large-event', { detail: 'x'.repeat(800) });
  await monitor.dispose();
  const logs = await Promise.all([read(), read('input.previous.jsonl')]);
  for (const contents of logs) {
    assert.ok(Buffer.byteLength(contents) <= maxBytes);
    assert.doesNotMatch(contents, /large-event/);
  }
  for (const emitter of [view, window, ipc]) assert.deepEqual(emitter.eventNames(), []);
});

test('A preload health reply contains activity totals and window state only', async t => {
  const renderer = new EventEmitter();
  const dom = new EventEmitter();
  renderer.send = t.mock.fn();
  const electron = { ipcRenderer: renderer, contextBridge: { exposeInMainWorld() {} } };
  const preload = await readFile(require.resolve('../src/main/preload.cjs'), 'utf8');
  runInNewContext(preload, {
    window: { addEventListener: dom.on.bind(dom) },
    document: { visibilityState: 'visible', hasFocus: () => true },
    require: () => electron,
  });
  dom.emit('keydown', { key: 'SECRET' });
  dom.emit('input', { target: { value: 'SECRET' } });
  renderer.emit('input-health-ping', {}, 4);
  assert.equal(renderer.send.mock.callCount(), 1);
  const [channel, data] = renderer.send.mock.calls[0].arguments;
  assert.equal(channel, 'input-health');
  assert.deepEqual({ ...data }, {
    sequence: 4, focused: true, visible: true, clicks: 0, inputs: 1, keys: 1, rejections: 0, errors: 0,
  });
});
