const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildRequest, defaultModes } = require('../src/conversation/prompts.cjs');
const { ClaudeTurnStream } = require('../src/providers/claude/turn-stream.cjs');
const { RpcProcess } = require('../src/providers/rpc-process.cjs');
const { readJsonLines } = require('../src/shared/json-lines.cjs');
const { SpeechTranscription } = require('../src/speech/transcription.cjs');
const { PassThrough } = require('node:stream');
const { once } = require('node:events');
const { join } = require('node:path');

test('only the selected transcript is highlighted between the question and screen text', () => {
  const group = { source: 'Computer', text: 'Один вопрос?', keys: ['a', 'b'] };
  const result = buildRequest({
    mode: defaultModes()[0], session: { transcript: [] }, kind: 'latest', text: '  Что?  ',
    screenText: 'Слайд', transcriptIndex: 0, transcriptGroup: group,
    documents: [{ name: 'file.txt', text: 'notes', path: '/private/path' }],
  });
  const { offset, length } = result.transcriptLabel;
  assert.equal(result.label.slice(0, offset), 'Что?\n\n');
  assert.match(result.label.slice(offset, offset + length), /Один вопрос\?$/);
  assert.equal(result.label.slice(offset + length), '\n\nСлайд');
  assert.deepEqual(result.transcriptKeys, []);
  assert.ok(result.prompt.includes('[{"name":"file.txt","text":"notes"}]'));
  assert.ok(!result.prompt.includes('/private/path'));
  assert.equal(result.labelKey, undefined);
});

test('incremental notes carry earlier coverage and exclude earlier speech from the new prompt', () => {
  const session = {
    notes: 'Summary', notesTranscriptKeys: ['earlier', 'a', 'a'],
    transcript: [{ id: 'a', text: 'Already covered', source: 'Me' }, { id: 'b', text: 'Just arrived', source: 'Computer' }],
  };
  const result = buildRequest({ session, kind: 'notes', newNotesOnly: true, mode: defaultModes()[0] });
  assert.match(result.prompt, /\[\[T3\]\] Computer: Just arrived/);
  assert.deepEqual(result.notesTranscriptKeys, ['earlier', 'a', 'b']);
  assert.deepEqual(result.transcriptKeys, ['b']);
  assert.match(result.prompt, /Just arrived[\s\S]+Saved notes:\nSummary/);
  assert.doesNotMatch(result.prompt, /Already covered/);
});

test('a stream preserves partial Unicode, skips diagnostics and accepts an unterminated final frame', async () => {
  const input = new PassThrough();
  const frames = [];
  const reader = readJsonLines(input, record => frames.push(record));
  const closed = once(reader, 'close');
  const bytes = Buffer.from('noise\n42\nnull\n{"text":"ж🌼"}\r\n[]\n{"type":"end"}');
  for (const byte of bytes) input.write(Buffer.from([byte]));
  input.end();
  await closed;
  assert.deepEqual(frames, [{ text: 'ж🌼' }, [], { type: 'end' }]);
});

test('all RPC waiters settle once on transport loss and reject further sends', async t => {
  const rpc = new RpcProcess(process.execPath, [join(__dirname, 'fixtures/rpc.cjs')]);
  t.after(() => rpc.close());
  let disconnected = 0;
  rpc.on('disconnected', () => disconnected++);
  const requests = [rpc.request('hang'), rpc.request('hang'), rpc.request('exit')];
  const outcomes = await Promise.allSettled(requests);
  for (const result of outcomes) {
    assert.equal(result.status, 'rejected');
    assert.match(result.reason.message, /stopped/);
  }
  assert.equal(rpc.pending.size, 0);
  await assert.rejects(rpc.request('echo'), /disconnected/);
  rpc.close();
  assert.equal(disconnected, 1);
});

test('the first answer can stream while the next arrives as a complete Claude message', () => {
  const parser = new ClaudeTurnStream({ model: 'test' });
  const event = data => parser.read({ type: 'stream_event', event: data });
  const assistant = (id, text) => parser.read({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } });
  event({ type: 'message_start', message: { id: 'first' } });
  event({ type: 'content_block_start', content_block: { type: 'text' } });
  const part = event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'A' } });
  assert.deepEqual(part, [['delta', 'A']]);
  assert.deepEqual(assistant('first', 'A'), []);
  assert.deepEqual(assistant('second', 'B'), [['delta', '\n\nB']]);
  assert.equal(parser.read({ type: 'result', subtype: 'success', result: 'B' }).some(([type]) => type === 'message'), false);
});

test('a pending model change is shared by concurrent preparations and launches only the final worker', async t => {
  const pending = Promise.withResolvers();
  const loaded = [], launched = [];
  const recognizer = new SpeechTranscription({
    engine: 'parakeet', captureBusy: () => false,
    prepareModel(engine) {
      loaded.push(engine);
      return engine === 'parakeet' ? pending.promise : '';
    },
    workerLaunch(engine) {
      launched.push(engine);
      return { command: process.execPath, args: [join(__dirname, 'fixtures/asr.cjs')] };
    },
  });
  t.after(() => recognizer.close());
  const first = recognizer.prepare();
  const second = recognizer.prepare();
  recognizer.setEngine('whisper', 'ru');
  pending.resolve('');
  await Promise.all([first, second]);
  assert.deepEqual(loaded, ['parakeet', 'whisper']);
  assert.deepEqual(launched, ['whisper']);
  assert.equal(recognizer.canUnload, true);
});
