const test = require('node:test');
const assert = require('node:assert/strict');
const { ChildProcess } = require('node:child_process');
const { checkAudio } = require('../src/speech/audio-check.cjs');

const captureLaunch = { args: ['-e', `
  const [command, source, , mic, , pid] = process.argv.slice(1);
  const send = message => console.log(JSON.stringify(message));
  if (command !== '--meter' || pid !== '42') process.exit(1);
  if (source === 'Me' && mic === 'denied') send({ type: 'error', message: 'Fixture microphone denied' });
  else if (mic === 'silent') send({ type: 'started' });
  else if (mic !== 'hang') {
    send({ type: 'started' });
    send({ type: 'level', source, value: source === 'Me' ? 0.42 : 0 });
    if (source === 'Me') send({ type: 'level', source, value: 0 });
    if (source === 'Computer' && mic === 'delayed') send({ type: 'level', source, value: 0.5 });
  }
  const { createInterface } = require('node:readline');
  const commands = createInterface({ input: process.stdin });
  commands.once('line', line => {
    process.exit(line === 'stop' ? 0 : 1);
  });
`, '--'] };

function runCheck(microphone, { signal = new AbortController().signal, onUpdate, ...options } = {}) {
  return checkAudio({ helper: process.execPath, captureLaunch, microphone, pid: '42',
    startupTimeout: 2500, signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), onUpdate, ...options });
}

test('macOS opens the computer tap only after the microphone starts, even in silence', async t => {
  const spawn = t.mock.method(ChildProcess.prototype, 'spawn');
  const controller = new AbortController();
  const events = [];
  await runCheck('silent', { platform: 'darwin', signal: controller.signal, onUpdate: event => {
    events.push([event.source, event.phase, spawn.mock.callCount()]);
    if (events.length === 2) controller.abort();
  } });
  assert.deepEqual(events, [['Me', 'checking', 1], ['Computer', 'checking', 2]]);
});

test('closing a macOS check during microphone startup never opens the computer tap', async t => {
  const spawn = t.mock.method(ChildProcess.prototype, 'spawn');
  const controller = new AbortController();
  const check = runCheck('hang', { platform: 'darwin', signal: controller.signal, onUpdate: assert.fail });
  controller.abort();
  await check;
  assert.equal(spawn.mock.callCount(), 1);
});

test('audio check reports live signal and silence independently', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const events = [];
  const samples = { Me: [], Computer: [] };
  await runCheck('default', { signal: controller.signal, onUpdate: event => {
    events.push(event);
    samples[event.source].push([event.level, event.heard]);
    if (samples.Me.length === 3 && samples.Computer.length === 2) controller.abort();
  } });
  assert.ok(events.every(event => event.phase === 'checking'));
  assert.deepEqual(samples.Me, [[0, false], [0.42, true], [0, false]]);
  assert.deepEqual(samples.Computer, [[0, false], [0, false]]);
});

test('computer audio can first arrive more than ten seconds after capture starts', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const samples = [];
  await runCheck('delayed', { microphoneProblem: 'No microphone', signal: controller.signal, onUpdate: event => {
    if (event.source !== 'Computer') return;
    samples.push(event);
    if (samples.length === 1) t.mock.timers.tick(10001);
    if (event.heard || event.phase !== 'checking') controller.abort();
  } });
  assert.ok(samples.some(event => event.phase === 'checking' && event.level === 0.5 && event.heard));
});

test('audio check clears a signal if the helper stops sending levels', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const samples = [];
  const args = ['-e', `
    console.log(JSON.stringify({ type: 'started' }));
    console.log(JSON.stringify({ type: 'level', source: 'Computer', value: 0.5 }));
    process.stdin.resume();
    process.stdin.on('data', () => process.exit());
  `, '--'];
  await runCheck('default', { captureLaunch: { args }, microphoneProblem: 'No microphone',
    signal: controller.signal, onUpdate: event => {
      if (event.source !== 'Computer') return;
      samples.push([event.level, event.heard]);
      if (samples.length === 2) setImmediate(() => t.mock.timers.tick(650));
      if (samples.length === 3) controller.abort();
    },
  });
  assert.deepEqual(samples, [[0, false], [0.5, true], [0, false]]);
});

test('a failed source leaves the other source measurable', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const events = [];
  await runCheck('denied', { platform: 'darwin', signal: controller.signal, onUpdate: event => {
    events.push(event);
    if (events.some(event => event.phase === 'unavailable') && events.some(event => event.phase === 'checking')) {
      controller.abort();
    }
  } });
  const microphone = events.find(event => event.source === 'Me' && event.phase === 'unavailable');
  assert.equal(microphone.error, 'Fixture microphone denied');
  assert.ok(events.some(event => event.source === 'Computer' && event.phase === 'checking'));
});

test('audio check times out if the helper never becomes ready', async () => {
  const events = [];
  await runCheck('hang', { startupTimeout: 120, onUpdate: event => events.push(event) });
  assert.equal(events.length, 2);
  assert.ok(events.every(event => event.phase === 'unavailable' && /timed out/.test(event.error)));
});

test('closing a running check stops both helpers without publishing results after cancellation', async () => {
  const controller = new AbortController();
  const opened = new Set();
  const events = [];
  await runCheck('default', { signal: controller.signal, onUpdate: event => {
    events.push(event);
    if (event.phase === 'checking') opened.add(event.source);
    if (opened.size === 2) controller.abort();
  } });
  assert.deepEqual([...opened].sort(), ['Computer', 'Me']);
  assert.ok(events.every(event => event.phase === 'checking'));
});
