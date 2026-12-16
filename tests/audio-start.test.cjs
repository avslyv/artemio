const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { AudioPipeline } = require('../src/speech/pipeline.cjs');
const { BrowserMicrophone } = require('../src/speech/browser-microphone.cjs');

const { audioFixture } = require('./helpers/audio-fixture.cjs');

async function pipeline(t, options) {
  const { audio } = await audioFixture(t, options);
  audio.prepare = async () => {};
  return audio;
}

test('The start promise stays pending until the helper announces its stream', async t => {
  const audio = await pipeline(t);
  const events = [];
  audio.on('listening', state => events.push(state));
  const starting = audio.start();
  assert.ok(!events.includes(true));
  await starting;
  assert.equal(events.at(-1), true);
  assert.equal(audio.listening, true);
});
test('browser samples reach capture without opening the native microphone and disconnecting pauses recording', { timeout: 5000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-browser-test-'));
  const connected = Promise.withResolvers();
  const browser = 'com.google.Chrome';
  const browserMicrophone = new BrowserMicrophone({ directory, appData: directory, executable: process.execPath,
    openBrowser: () => assert.fail('Unexpected browser launch'), onChange() {
    if (browserMicrophone.ready(browser)) connected.resolve();
  } });
  const p = await pipeline(t, { browserMicrophone });
  t.after(async () => { await browserMicrophone.close(); await fs.rm(directory, { recursive: true, force: true }); });
  await browserMicrophone.prepare(browser);
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'Google/Chrome/NativeMessagingHosts/com.artemio.microphone.json')));
  const host = spawn(process.execPath, [path.join(directory, 'host.cjs'), browserMicrophone.endpoint, browser,
    manifest.allowed_origins[0], manifest.allowed_origins[0]]);
  t.after(() => host.kill());
  const started = Promise.withResolvers();
  const send = event => {
    const body = Buffer.from(JSON.stringify(event));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    host.stdin.write(Buffer.concat([header, body]));
  };
  let buffer = Buffer.alloc(0);
  host.stdout.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE()) {
      const end = 4 + buffer.readUInt32LE();
      const event = JSON.parse(buffer.subarray(4, end));
      buffer = buffer.subarray(end);
      if (event.type === 'connected') send({ type: 'ready', enabled: true });
      else if (event.type === 'start') { send({ type: 'started', id: event.id }); started.resolve(event.id); }
    }
  });
  await connected.promise;
  await p.start({ microphone: 'fail', microphoneBrowser: browser, sessionId: 'live-session', echo: true });
  assert.ok(p.capture.spawnargs.includes('--computer-only'));
  assert.ok(!p.capture.spawnargs.includes('--microphone'));
  assert.ok(!p.capture.spawnargs.includes('--echo-reference'));
  assert.equal(p.browserMicrophoneWaiting, false);
  const level = once(p, 'level');
  const data = Buffer.alloc(3200).toString('base64');
  send({ type: 'pcm', data, id: 'expired-session' });
  send({ type: 'pcm', data, id: await started.promise });
  assert.equal((await level)[0].source, 'Me');
  const paused = once(p, 'listening');
  host.stdin.end();
  assert.deepEqual(await paused, [false]);
  assert.equal(p.browserMicrophoneWaiting, false);
});
test('stopping a pending browser microphone connection cancels the launch', { timeout: 2000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-browser-test-'));
  const microphone = new BrowserMicrophone({ directory, openBrowser: () => assert.fail('Unexpected browser launch') });
  t.after(async () => { await microphone.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const starting = microphone.start({ browser: 'com.google.Chrome' });
  microphone.stop();
  await starting;
});
test('capture preserves independent microphone and computer speech activity', { timeout: 3000 }, async t => {
  const p = await pipeline(t);
  const activity = [];
  const finished = Promise.withResolvers();
  p.on('speech', (active, source) => {
    activity.push([source, active, p.microphoneSpeaking, p.computerSpeaking]);
    if (activity.length === 4) finished.resolve();
  });
  await p.start({ microphone: 'speech-events' });
  await finished.promise;
  assert.deepEqual(activity, [
    ['Me', true, true, false],
    ['Computer', true, true, true],
    ['Me', false, false, true],
    ['Computer', false, false, false],
  ]);
});
test('Parakeet starts its worker only when the shared download has provided a local model path', async t => {
  const model = Promise.withResolvers();
  const audio = new AudioPipeline({ prepareModel: () => model.promise, workerLaunch: { command: process.execPath,
    args: ['-e', 'console.log(JSON.stringify({ type: "ready", model: process.env.ARTEMIO_SPEECH_MODEL_PATH })); process.stdin.resume();'] } });
  t.after(() => audio.close());
  const first = audio.prepare();
  const second = audio.prepare();
  assert.equal(audio.asr, undefined);
  model.resolve('/cached/parakeet');
  assert.equal((await first).model, '/cached/parakeet');
  assert.equal(await first, await second);
});
test('switching models and changing the Whisper language reloads the worker with the selected settings', async t => {
  const audio = new AudioPipeline({ prepareModel: async engine => `/cached/${engine}`, workerLaunch: selected => ({
    command: process.execPath,
    env: { TEST_SPEECH_RUNTIME: selected === 'gigaam' ? 'onnx' : 'mlx' },
    args: ['-e', `
      const { ARTEMIO_SPEECH_ENGINE: engine, ARTEMIO_SPEECH_MODEL_PATH: model, ARTEMIO_WHISPER_LANGUAGE: language } = process.env;
      console.log(JSON.stringify({ type: 'ready', engine, model, language, runtime: process.env.TEST_SPEECH_RUNTIME, pid: process.pid }));
      process.stdin.resume();
    `],
  }) });
  t.after(() => audio.close());
  const first = await audio.prepare();
  assert.equal(first.engine, 'parakeet');
  audio.setEngine('whisper', 'ru');
  const whisper = await audio.prepare();
  assert.equal(whisper.engine, 'whisper');
  assert.equal(whisper.model, '/cached/whisper');
  assert.equal(whisper.language, 'ru');
  assert.notEqual(whisper.pid, first.pid);
  audio.setEngine('whisper', 'auto');
  const automatic = await audio.prepare();
  assert.equal(automatic.language, 'auto');
  assert.notEqual(automatic.pid, whisper.pid);
  audio.setEngine('gigaam');
  const gigaam = await audio.prepare();
  assert.equal(gigaam.engine, 'gigaam');
  assert.equal(gigaam.model, '/cached/gigaam');
  assert.equal(gigaam.runtime, 'onnx');
  assert.notEqual(gigaam.pid, automatic.pid);
  audio.setEngine('codex');
  const fallback = await audio.prepare();
  assert.equal(fallback.model, '/cached/parakeet');
  assert.equal(fallback.runtime, 'mlx');
});

for (const [title, microphone, reason] of [
  ['A denied microphone rejects start and leaves Listen off', 'fail', /permission denied/],
  ['A helper that never signals readiness reaches the startup deadline', 'hang', /timed out/i],
]) {
  test(title, async t => {
    const audio = await pipeline(t, microphone === 'hang' ? { startupTimeout: 200 } : {});
    await assert.rejects(audio.start({ microphone }), reason);
    assert.equal(audio.listening, false);
  });
}

test('Losing a running capture invalidates the next flush and notifies the listener', async t => {
  const audio = await pipeline(t);
  const problems = [];
  audio.on('problem', reason => problems.push(String(reason)));
  await audio.start({ microphone: 'crash' });
  await once(audio.capture, 'close');
  assert.ok(problems.some(message => /capture.*stopped.*SIGKILL/i.test(message)));
  assert.equal(audio.listening, false);
  await assert.rejects(() => audio.flush(), /capture.*stopped/i);
});

test('Pausing a healthy capture emits no error', async t => {
  const audio = await pipeline(t);
  const report = t.mock.fn();
  audio.on('problem', report);
  await audio.start();
  await audio.stop();
  assert.equal(report.mock.callCount(), 0);
});

test('A flush resolves after the last transcript and leaves the stream open', async t => {
  const audio = await pipeline(t);
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const order = [];
  audio.transcribe = () => {
    started.resolve();
    return result.promise;
  };
  audio.on('transcript', line => order.push(line.text));
  await audio.start();
  const flush = audio.flush().then(() => order.push('done'));
  await started.promise;
  result.resolve({ text: 'What time does the demo start?', source: 'Computer' });
  await flush;
  assert.deepEqual(order, ['What time does the demo start?', 'done']);
  assert.equal(audio.listening, true);
});

for (const [title, microphone, error] of [
  ['A recognition error rejects the flush before a request can reuse old speech', 'default', /ASR fixture failed/],
  ['capture exit rejects a pending flush instead of waiting for its timeout', 'flush-crash', /capture stopped unexpectedly.*SIGKILL/i],
]) {
  test(title, async t => {
    const audio = await pipeline(t);
    if (microphone === 'default') audio.transcribe = async () => { throw Error('ASR fixture failed'); };
    await audio.start({ microphone });
    await assert.rejects(() => audio.flush(), error);
    if (microphone === 'flush-crash') assert.equal(audio.listening, false);
  });
}
