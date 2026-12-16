const { test } = require('node:test');
const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { EventEmitter } = require('node:events');
const { runInNewContext } = require('node:vm');
const { createDictation } = require('../src/providers/codex/dictation.cjs');
const { RpcProcess } = require('../src/providers/rpc-process.cjs');
const { routeRequest, routeState, chatProvider } = require('../src/providers/chat-routing.cjs');
const { encodeClaudeMessage } = require('../src/providers/claude/print-request.cjs');

test('preload keeps its channel allowlist and passes only the payload to each listener', async () => {
  const ipc = new EventEmitter();
  ipc.invoke = (...args) => args;
  let api;
  const contextBridge = { exposeInMainWorld(name, value) { assert.equal(name, 'artemio'); api = value; } };
  runInNewContext(readFileSync(require.resolve('../src/main/preload.cjs'), 'utf8'), {
    require: () => ({ ipcRenderer: ipc, contextBridge, webUtils: { getPathForFile: file => file.native || '' } }),
    window: { addEventListener() {} },
  });
  const commands = {
    snapshot: ['snapshot'], saveDraft: ['save-draft', 'text'], action: ['action', 'open', { id: 4 }],
    recordShortcut: ['record-shortcut'], cancelShortcutRecording: ['cancel-shortcut-recording'],
    searchFileMentions: ['file-mention-search', null],
  };
  const events = {
    onState: 'state', onCommand: 'command', onNavigate: 'navigate', onScroll: 'scroll',
    onShortcutModifiers: 'shortcut-modifiers', onLevel: 'level', onAudioCheck: 'audio-check',
    onFileMentionResults: 'file-mention-results',
  };
  assert.deepEqual(Object.keys(api).sort(), Object.keys({ ...events, ...commands, attachFiles: true }).sort());
  const drop = await api.attachFiles('chat', [
    { path: '/forged', native: '/real.png' },
    { path: '/forged', name: 'screenshot.png', size: 2, arrayBuffer: async () => new Uint8Array([5, 6]).buffer },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(drop)), ['attach-files', 'chat', [
    { path: '/real.png' }, { name: 'screenshot.png', size: 2, bytes: { 0: 5, 1: 6 } },
  ]]);
  for (const [name, expected] of Object.entries(commands)) {
    assert.deepEqual(api[name](...expected.slice(1), 'extra'), expected);
  }
  const received = [];
  for (const [name, event] of Object.entries(events)) {
    api[name]((...args) => received.push([name, ...args]));
    ipc.emit(event, { sender: 1 }, event, 'extra');
  }
  assert.deepEqual(received, Object.entries(events));
});

test('RPC matches out-of-order replies, ignores duplicates and clears outstanding calls on close', async t => {
  const child = [
    "const send = value => console.log(JSON.stringify(value));",
    "const commands = require('node:readline').createInterface({ input: process.stdin });",
    "commands.on('line', line => {",
    "  const { id } = JSON.parse(line);",
    "  if (id !== 2) return;",
    "  send({id, result: 0}); send({id, result: 1}); send({id: 1, error: {code: -8, message: 'invalid'}});",
    "});",
  ].join('\n');
  const rpc = new RpcProcess(process.execPath, ['-e', child]);
  t.after(() => rpc.close());
  const first = assert.rejects(rpc.request('first'), { message: 'invalid', code: -8 });
  assert.equal(await rpc.request('second'), 0);
  await first;
  const pending = assert.rejects(rpc.request('pending'), /connection closed/);
  rpc.close();
  await pending;
  assert.equal(rpc.pending.size, 0);
  await assert.rejects(rpc.request('late'), /disconnected/);
  assert.equal(rpc.pending.size, 0);
});

test('dictation retries only once, including when both responses are unauthorized', async () => {
  const exchanges = [];
  const dictation = createDictation({
    async loadAccess(renew) {
      exchanges.push(renew ? 'refresh' : 'connect');
      return { token: 'test', account: 'fixture', expiresAt: Infinity };
    },
    fetch() {
      exchanges.push('upload');
      return { status: 401, ok: false };
    },
  });
  await assert.rejects(dictation.transcribe(__filename, 'Computer'), /HTTP 401/);
  assert.deepEqual(exchanges, ['connect', 'upload', 'refresh', 'upload']);
});

test('linked chat takes priority and legacy history belongs only to Codex', () => {
  const session = {
    threadId: 'old', messages: [{ role: 'user', text: 'one' }],
    claudeTarget: { id: 'outside', cwd: '/project' }, apiSelection: { provider: 'openai' },
  };
  const input = { prompt: 'two', images: [{ path: 'image' }] };
  assert.equal(chatProvider(session), 'claude');
  assert.deepEqual(routeRequest(session, 'openai', input), {
    threadId: 'outside', existingClaudeChat: true, threadCwd: '/project', text: 'two', images: ['image'],
  });
  assert.equal(session.providerState, undefined);
  assert.deepEqual(routeState(session, 'claude'), { threadId: null, through: 0 });
  session.messages.push({ role: 'assistant', text: 'three' });
  assert.deepEqual(routeState(session, 'codex'), { threadId: 'old', through: 1 });
});

test('Claude stream input preserves whitespace, UTF-8 limits and one complete JSON line', async () => {
  const encode = (text, images = []) => encodeClaudeMessage({ text, images, sessionId: 's' });
  const line = await encode(' Привет\n');
  assert.deepEqual(line.split('\n').slice(1), ['']);
  assert.deepEqual(JSON.parse(line), {
    type: 'user', session_id: 's', parent_tool_use_id: null,
    message: { role: 'user', content: [{ type: 'text', text: ' Привет\n' }] },
  });
  await assert.rejects(encode('\t'), /Add a message/);
  await assert.rejects(encode('', [__filename]), /PNG or JPEG/);
  await assert.rejects(encode('я'.repeat(5 * 1024 * 1024)), /10 MB/);
});
