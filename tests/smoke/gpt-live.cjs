// Opt in on macOS with node_modules/.bin/electron tests/smoke/gpt-live.cjs.
// Uses the configured Codex account and its voice allowance. No physical audio input or output.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');
const { app } = require('electron');
const { createApplication } = require('../../src/main/application.cjs');
const { configuredCodexHome } = require('../../src/providers/codex/profiles.cjs');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'artemio-live-'));
process.env.ARTEMIO_DATA_DIR = folder;
process.argv.push('--ui-fixture');
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const parts = createApplication();

async function until(condition) {
  const end = Date.now() + 45000;
  while (!await condition()) {
    if (parts.presentation.state.problem) throw new Error(parts.presentation.snapshot().problem);
    if (Date.now() > end) throw new Error('Timed out waiting for GPT Live');
    await pause(100);
  }
}

async function verify() {
  await until(() => parts.providers.state.connected);
  const panel = parts.windows.state.win;
  const ui = source => panel.webContents.executeJavaScript(source);
  await parts.providers.connect({ home: configuredCodexHome() });
  assert.ok(parts.providers.state.connected);
  const client = parts.providers.state.codex.clients.codex;
  const request = client.rpc.request.bind(client.rpc);
  client.rpc.request = (method, params, timeout) => {
    if (method === 'thread/start') params.ephemeral = true;
    return request(method, params, timeout);
  };
  const chat = parts.sessions.active();
  chat.messages = [];
  await parts.actions.action('ui-locale', 'en');
  const idle = () => !parts.answers.state.busy && !parts.answers.state.requesting;
  await parts.actions.action('ask', { text: 'My favorite color is purple. Remember it. Reply only OK.' });
  await until(idle);
  assert.equal(chat.messages[1].state, 'completed');
  const thread = chat.threadId;
  assert.ok(thread);

  const file = path.join(folder, 'sample.wav');
  execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', file, '--file-format=WAVE', '--data-format=LEI16@24000',
    'Our secret word is pineapple. What is my favorite color? Just say the color, please.']);
  const wav = fs.readFileSync(file).toString('base64');
  await ui(`(async () => {
    window.ac = new AudioContext();
    window.dest = ac.createMediaStreamDestination();
    window.mic = dest.stream.getAudioTracks()[0];
    window.sample = await ac.decodeAudioData(Uint8Array.from(atob('${wav}'), c => c.charCodeAt(0)).buffer);
    navigator.mediaDevices.getUserMedia = async () => dest.stream;
    const Peer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer { constructor() { super(); window.peer = this; } };
  })()`);
  await until(() => ui("!$('live-toggle').disabled"));
  await ui("$('live-toggle').click()");
  await until(() => ui("!$('live-mute').hidden"));
  await ui("$('live-mute').click()");
  assert.equal(await ui('mic.enabled'), false);
  await ui("$('live-mute').click()");
  assert.equal(await ui('mic.enabled'), true);
  await ui(`(async () => {
    await ac.resume();
    const source = ac.createBufferSource();
    source.buffer = sample;
    source.connect(dest);
    source.start(ac.currentTime + 0.6);
  })()`);
  await until(() => chat.messages.length >= 4 && chat.messages.at(-1).state === 'completed');
  assert.match(chat.messages.at(-1).text, /purple/i);
  await until(() => ui("peer.getStats().then(stats => [...stats.values()].some(row => row.type === 'inbound-rtp' && row.totalAudioEnergy > 0))"));
  await ui(`$('question').value = 'What secret word did I say aloud? Reply with only the word.'; $('ask-form').requestSubmit()`);
  await until(() => idle() && chat.messages.length >= 6);
  assert.equal(chat.threadId, thread);
  assert.equal(await ui('mic.readyState'), 'ended');
  assert.equal(await ui('peer.connectionState'), 'closed');
  assert.match(chat.messages.at(-1).text, /pineapple/i);
  assert.equal(await parts.persistence.flush(), true);
  const saved = JSON.parse(fs.readFileSync(path.join(folder, 'history.json'), 'utf8'));
  const messages = saved.sessions.find(s => s.id === chat.id).messages;
  assert.deepEqual(messages.filter(m => m.live).map(m => m.role), ['user', 'assistant']);
  console.log('PASS: text → GPT Live audio → text in one thread, mute, shutdown and saved captions.');
}

parts.lifecycle.start();
app.whenReady().then(verify).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => app.quit());
