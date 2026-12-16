const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { test } = require('node:test');
const { CodexClient } = require('../src/providers/codex/client.cjs');
const { ClaudeClient } = require('../src/providers/claude/client.cjs');
const { SpeechTranscription } = require('../src/speech/transcription.cjs');

function session() {
  const client = new CodexClient('/tmp');
  const rpc = new EventEmitter();
  const calls = [];
  rpc.request = async (method, params, timeout) => {
    calls.push({ method, params, timeout });
    if (method === 'thread/start') return { thread: { id: 'conversation' }, model: 'small' };
    return { turn: { id: 'first' } };
  };
  client.rpc = rpc;
  client.watch(rpc);
  return { client, calls, publish: (method, params) => rpc.emit('notification', { method, params }) };
}

test('Codex correlates streaming events and delivers a pending stop only after turn/started', async () => {
  const { client, calls, publish } = session();
  const text = [];
  client.on('delta', chunk => text.push(chunk));
  await client.ask({ text: ' question ', instructions: 'short', images: ['a'], image: 'b' });
  assert.equal(calls.at(-1).timeout, 60000);
  assert.deepEqual(calls.at(-1).params.input, [
    { type: 'text', text: ' question ' }, { type: 'localImage', path: 'a' }, { type: 'localImage', path: 'b' },
  ]);
  await client.interrupt();
  assert.equal(calls.length, 2);
  publish('turn/started', { threadId: 'other', turn: { id: 'first' } });
  publish('turn/started', { turn: { id: 'second' } });
  assert.equal(calls.length, 2);
  publish('turn/started', { turn: { id: 'first' } });
  assert.equal(calls.at(-1).method, 'turn/interrupt');
  assert.deepEqual(calls.at(-1).params, { threadId: 'conversation', turnId: 'first' });
  publish('item/agentMessage/delta', { turnId: 'second', delta: 'old' });
  publish('item/agentMessage/delta', { turnId: 'first', delta: 'ok' });
  publish('model/rerouted', { toModel: 'large' });
  publish('thread/tokenUsage/updated', { tokenUsage: { modelContextWindow: 1234, last: { totalTokens: 76 } } });
  publish('turn/completed', { turn: { id: 'first', status: 'interrupted' } });
  publish('item/agentMessage/delta', { turnId: 'first', delta: 'late' });
  assert.deepEqual(text, ['ok']);
  assert.equal(client.busy, false);
  assert.deepEqual(client.contextBudget({ threadId: 'conversation', instructions: 'short' }),
    { window: 1234, usedTokens: 76, instructionsIncluded: true });
});

test('Codex uses a temporary thread for session notes and releases it on completion', async () => {
  const { client, calls, publish } = session();
  await client.ask({ text: 'Session notes', ephemeral: true });
  assert.equal(calls.find(call => call.method === 'thread/start').params.ephemeral, true);
  publish('turn/completed', { turn: { id: 'first', status: 'completed' } });
  assert.equal(calls.at(-1).method, 'thread/unsubscribe');
  assert.equal(calls.at(-1).params.threadId, 'conversation');
  assert.equal(client.thread, null);
});

test('a completion received before turn/start returns cannot reopen that turn', async () => {
  const { client, publish } = session();
  const request = client.rpc.request;
  client.rpc.request = async (...args) => {
    if (args[0] === 'turn/start') publish('turn/completed', { turn: { id: 'first' } });
    return request(...args);
  };
  await client.ask({ text: 'first' });
  assert.equal(client.turn, null);
  assert.equal(client.busy, false);
  assert.equal(client.receivingTurn, false);
});

test('Claude rejects a mismatched linked session before emitting its text', async t => {
  const reply = { session_id: 'another', type: 'result', subtype: 'success', result: 'wrong chat' };
  const program = 'process.stdin.resume(); process.stdin.on("end", () => console.log(' + JSON.stringify(JSON.stringify(reply)) + '));';
  const client = new ClaudeClient(process.cwd(), { command: process.execPath, prefix: ['-e', program, '--'] });
  t.after(() => client.disconnect());
  client.connected = true;
  client.on('message', () => assert.fail('Unexpected message'));
  client.on('thread', () => assert.fail('Unexpected thread'));
  const completion = once(client, 'completed');
  await client.ask({ existingClaudeChat: true, threadId: '00000000-0000-0000-0000-000000000001', text: 'test' });
  assert.deepEqual(await completion, [{ status: 'failed', error: { message: 'This Claude chat is unavailable.' } }]);
  assert.equal(client.busy, false);
});

test('speech timeout retains the worker until its late response and then allows idle unload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const worker = new EventEmitter();
  const sent = [];
  worker.stdin = { write: data => sent.push(JSON.parse(data)) };
  worker.kill = () => worker.emit('close');
  const speech = new SpeechTranscription({ captureBusy: () => false, engine: 'whisper', idleTimeoutMs: 200 });
  speech.asr = worker;
  speech.workerReady = true;
  speech.prepare = async () => {};
  const request = speech.transcribe('fixture.wav', 'Me');
  await Promise.resolve();
  assert.deepEqual(sent, [{ id: 1, source: 'Me', path: 'fixture.wav' }]);
  t.mock.timers.tick(60000);
  await assert.rejects(request, /timed out/);
  assert.equal(speech.pending.size, 0);
  assert.equal(speech.canUnload, false);
  speech.finishRequest({ id: 1, type: 'transcript', text: 'late' }, 'whisper');
  assert.equal(speech.canUnload, true);
  const status = once(speech, 'status');
  speech.scheduleIdleUnload();
  t.mock.timers.tick(200);
  assert.match(JSON.stringify(await status), /unloaded/);
});

test('a full dictation queue rejects overflow and releases all slots after completion', async () => {
  const barrier = Promise.withResolvers();
  const speech = new SpeechTranscription({ engine: 'codex', dictation: { transcribe: () => barrier.promise } });
  const jobs = Array.from({ length: 8 }, () => speech.transcribe('test.wav', 'Computer'));
  await assert.rejects(speech.transcribe('last.wav', 'Computer'), /cannot keep up/);
  assert.equal(speech.pending.size, 8);
  barrier.resolve('ok');
  assert.deepEqual(await Promise.all(jobs), Array(8).fill('ok'));
  assert.equal(speech.pending.size, 0);
});

test('a failed local write releases the speech queue without waiting for the timeout', async () => {
  const speech = new SpeechTranscription({ captureBusy: () => false, engine: 'whisper' });
  speech.asr = { stdin: { write() { throw new Error('closed input'); } } };
  speech.workerReady = true;
  speech.prepare = async () => {};
  await assert.rejects(speech.transcribe('fixture.wav', 'Me'), /closed input/);
  assert.equal(speech.pending.size, 0);
  assert.equal(speech.canUnload, true);
});

test('Stop reports a failed deferred cancellation once and ignores an already completed turn', async () => {
  for (const reason of ['No active turn', 'service offline']) {
    const { client, publish } = session();
    const errors = [];
    const stops = [];
    client.on('cancelError', error => errors.push(error));
    await client.ask({ text: 'one' });
    client.rpc.request = async (method, params) => {
      stops.push([method, params.turnId]);
      throw Error(reason);
    };
    await client.interrupt();
    assert.equal(stops.length, 0);
    publish('turn/started', { turn: { id: 'first' } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(stops, [['turn/interrupt', 'first']]);
    assert.deepEqual(errors, reason === 'service offline' ? [reason] : []);
    publish('turn/completed', { turn: { id: 'first', status: 'completed' } });
    await client.interrupt();
    assert.equal(stops.length, 1);
  }
});

test('Claude can stop before the CLI starts without leaving the next turn busy', async () => {
  const client = new ClaudeClient('/tmp', { command: process.execPath, prefix: [require.resolve('./fixtures/claude.cjs')] });
  client.connected = true;
  const sending = client.ask({ text: 'cancel during input preparation' });
  await client.interrupt();
  await assert.rejects(sending, /stopped before sending/);
  assert.equal(client.busy, false);
  assert.equal(client.children.size, 0);
  assert.equal(client.run, null);
});
