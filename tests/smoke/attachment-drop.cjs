// Run with node_modules/.bin/electron tests/smoke/attachment-drop.cjs on macOS.
// Optional --voice uses the configured Codex account with synthetic audio and a test image.
const { app, desktopCapturer, nativeImage } = require('electron');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { createApplication } = require('../../src/main/application.cjs');
const { configuredCodexHome } = require('../../src/providers/codex/profiles.cjs');

const voice = process.argv.includes('--voice');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artemio-drop-'));
process.env.ARTEMIO_DATA_DIR = dir;
process.argv.push('--ui-fixture');
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const parts = createApplication();
parts.shortcuts.initializeShortcuts = async () => {};
parts.windows.showWindow = () => parts.windows.state.win.showInactive();

async function until(condition, label) {
  const end = Date.now() + 45000;
  while (!await condition()) {
    if (parts.presentation.state.problem) throw new Error(parts.presentation.snapshot().problem);
    if (Date.now() > end) throw new Error('Timed out waiting for ' + label);
    await pause(40);
  }
}

async function verify() {
  await until(() => parts.providers.state.connected, 'preview');
  const panel = parts.windows.state.win;
  const web = panel.webContents;
  const ui = source => web.executeJavaScript(source, true);
  const chat = parts.sessions.active();
  chat.messages = [];
  parts.presentation.update();
  const screenshot = await ui(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 700;
    canvas.height = 200;
    const context = canvas.getContext('2d');
    context.fillStyle = 'white';
    context.fillRect(0, 0, 700, 200);
    context.fillStyle = 'black';
    context.font = 'bold 54px sans-serif';
    context.fillText('Code: ORANGE 76', 40, 120);
    return canvas.toDataURL();
  })()`);
  const thumbnail = nativeImage.createFromDataURL(screenshot);
  const file = path.join(dir, 'Снимок экрана 01.23.45.png');
  fs.writeFileSync(file, thumbnail.toPNG());
  const doc = path.join(dir, 'example.txt');
  fs.writeFileSync(doc, 'Sample note');
  desktopCapturer.getSources = async () => [{ thumbnail, display_id: '1' }];
  const ready = count => until(() => ui("!$('image').disabled && document.querySelectorAll('.attachment-chip').length === " + count), count + ' chips');
  const clear = async () => {
    for (const { id } of chat.attachments) await parts.actions.action('remove-image', id);
    await ready(0);
  };
  web.debugger.attach();
  async function drop(files) {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await web.debugger.sendCommand('Input.dispatchDragEvent', {
        type, x: 220, y: 76, data: { items: [], files, dragOperationsMask: 1 },
      });
    }
  }
  await ready(0);
  await drop([file, doc]);
  await ready(2);
  assert.equal(chat.attachments[0].name, path.basename(file));
  assert.equal(chat.attachments[1].text, 'Sample note');
  await clear();
  const temporary = path.join(dir, 'TemporaryItems', 'NSIRD_screencaptureui_fixture');
  fs.mkdirSync(temporary, { recursive: true });
  const group = [1, 2, 3].map(index => path.join(temporary, 'Снимок ' + index + '.png'));
  for (const item of group) fs.copyFileSync(file, item);
  await drop(group);
  await until(() => parts.attachments.state.readingAttachments || chat.attachments.length > 0, 'temporary file transfer');
  for (const item of group) fs.unlinkSync(item);
  await ready(3);
  assert.deepEqual(chat.attachments.map(item => item.name), group.map(item => path.basename(item)));
  assert.ok(chat.attachments.every(item => fs.existsSync(item.path)));
  await clear();
  await ui(`(async () => {
    const data = new DataTransfer();
    const image = await new Promise(resolve => document.createElement('canvas').toBlob(resolve));
    data.items.add(new File([image], 'clipboard.png', { type: 'image/png' }));
    $('question').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  await ready(1);
  assert.equal(chat.attachments[0].name, 'clipboard.png');
  await clear();
  console.log('PASS: native file drop, three temporary screenshots, pathless clipboard image and removal');
  if (!voice) return;

  await parts.providers.connect({ home: configuredCodexHome() });
  assert.ok(parts.providers.state.connected, parts.presentation.snapshot().problem);
  const client = parts.providers.state.codex.clients.codex;
  const request = client.rpc.request.bind(client.rpc);
  client.rpc.request = (method, params, timeout) => {
    if (method === 'thread/start') params.ephemeral = true;
    return request(method, params, timeout);
  };
  const wav = path.join(dir, 'sample.wav');
  execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', wav, '--file-format=WAVE', '--data-format=LEI16@24000',
    'Please read the code in the picture I attached. Just say the code.']);
  await ui(`(async () => {
    window.ac = new AudioContext();
    window.dest = ac.createMediaStreamDestination();
    window.wave = await ac.decodeAudioData(Uint8Array.from(atob('${fs.readFileSync(wav).toString('base64')}'), c => c.charCodeAt(0)).buffer);
    navigator.mediaDevices.getUserMedia = async () => dest.stream;
    const Peer = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Peer { constructor() { super(); window.peer = this; } };
  })()`);
  await until(() => ui("!$('live-toggle').disabled"), 'Live button');
  await ui("$('live-toggle').click()");
  await until(() => ui("!$('live-mute').hidden"), 'voice connection');
  const id = parts.live.liveStatus().id;
  await ui("$('screen').click()");
  await ready(1);
  assert.equal(parts.live.liveStatus()?.id, id);
  await clear();
  await drop([file]);
  await ready(1);
  fs.unlinkSync(file);
  assert.equal(parts.live.liveStatus()?.id, id);
  assert.equal(chat.messages.length, 0);
  await ui("$('ask-form').requestSubmit()");
  await ready(0);
  assert.equal(parts.live.liveStatus()?.id, id);
  assert.equal(chat.messages[0].images.length, 1);
  assert.match(chat.messages[0].prompt, /orange/i);
  await ui(`(async () => {
    await ac.resume();
    const source = ac.createBufferSource();
    source.buffer = wave;
    source.connect(dest);
    source.start(ac.currentTime + 0.6);
  })()`);
  await until(() => chat.messages.some(m => m.role === 'assistant' && m.state === 'completed'), 'spoken answer');
  assert.match(chat.messages.at(-1).text, /orange/i);
  await until(() => ui("peer.getStats().then(stats => [...stats.values()].some(row => row.type === 'inbound-rtp' && row.totalAudioEnergy > 0))"), 'audio');
  panel.hide();
  await until(() => !parts.live.liveStatus(), 'hangup');
  console.log('PASS: capture, drop, share, correct spoken answer in the same GPT Live call and hangup on hide');
}

parts.lifecycle.start();
app.whenReady().then(verify).then(() => app.quit(), async error => {
  console.error(error.message);
  await parts.live.endLive();
  parts.providers.disconnectProvider();
  app.exit(1);
});
app.on('quit', () => {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); }
  catch { /* Chromium can still be closing its cache. */ }
});
