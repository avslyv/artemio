const testDirectory = require('./helpers/test-directory.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const harness = require('./helpers/workflow-harness.cjs');
const { AudioPipeline } = require('../src/speech/pipeline.cjs');

test('pasted context counts trimmed characters and applies the same cap on creation and editing', async () => {
  const { run } = harness();
  await assert.rejects(run("action('add-context-text',{text:'  '})"), /Paste some text/);
  await assert.rejects(run("action('add-context-text',{text:'a'.repeat(100001)})"), /100,000/);
  await run("action('add-context-text',{name:'  '+ 'x'.repeat(81),text:' ' + 'я'.repeat(100000) + ' '})");
  const item = run('contextItems[0]');
  assert.equal(item.name, 'x'.repeat(80));
  assert.equal(item.chars, 100000);
  await assert.rejects(run("action('update-context',{id:contextItems[0].id,text:'a'.repeat(100001)})"), /100,000/);
  await assert.rejects(run("action('update-context',{id:contextItems[0].id,name:' New title ',text:' ',enabled:false})"), /cannot be empty/);
  assert.equal(item.text, 'я'.repeat(100000));
  assert.equal(item.name, 'New title');
  assert.equal(item.enabled, true);
  await run("action('update-context',{id:contextItems[0].id,text:' ab ',enabled:false,name:'  '})");
  assert.deepEqual([item.name, item.text, item.chars, item.enabled], ['New title', 'ab', 2, false]);
  await assert.rejects(run("action('update-context',{id:'gone'})"), /not found/);
});

test('context refresh keeps an offline copy, detects a restored file and skips unchanged content', async t => {
  const folder = await testDirectory(t, 'context');
  const file = path.join(folder, 'memo.txt');
  let reads = 0;
  const { run, electron } = harness({ fileSystem: { readFile(...args) { reads++; return fs.readFile(...args); } } });
  electron.dialog.showOpenDialog = async () => ({ filePaths: [file] });
  await fs.writeFile(file, 'original');
  await run("action('add-context-files')");
  const item = run('contextItems[0]');
  await run("action('update-context',{id:contextItems[0].id,enabled:false,text:'ignored'})");
  await run("action('reload-context')");
  assert.equal(reads, 1);
  await fs.unlink(file);
  await run("action('reload-context')");
  assert.deepEqual([item.missing, item.text, item.enabled], [true, 'original', false]);
  await fs.writeFile(file, 'second version');
  await fs.utimes(file, new Date(), new Date(item.mtimeMs + 5000));
  await run("action('reload-context')");
  assert.deepEqual([item.missing, item.text, item.chars, reads], [false, 'second version', 14, 2]);
  await fs.writeFile(file, '   ');
  await fs.utimes(file, new Date(), new Date(item.mtimeMs + 5000));
  await run("action('reload-context')");
  assert.equal(item.text, 'second version');
  assert.match(run('snapshot().problem'), /Could not reload.*memo.txt/);
});

test('a fresh conversation gets its own collections and keeps the selected mode', () => {
  const { run } = harness();
  const first = run('active()');
  const second = run("modeId='lecture';newSession()");
  assert.equal(run('activeId'), second.id);
  assert.equal(second.modeId, 'lecture');
  assert.equal(second.materialProfileId, 'global');
  for (const key of ['messages','attachments','sentTranscriptKeys','transcript']) {
    assert.notEqual(first[key], second[key]);
    assert.equal(second[key].length, 0);
  }
  second.draft = 'unsent';
  assert.equal(run('isFreshChat()'), true);
  second.notes = 'notes';
  assert.equal(run('isFreshChat()'), false);
});

test('display sizing preserves the aspect ratio and a specific monitor never falls back to another', async () => {
  const { run, electron } = harness();
  const display = { id: 8, size: { width: 1440, height: 2560 } };
  electron.screen.getAllDisplays = () => [display];
  electron.screen.getDisplayMatching = () => display;
  const sizes = [];
  electron.desktopCapturer.getSources = async options => {
    sizes.push({ ...options.thumbnailSize });
    return [{ display_id: 'other', thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from('ok') } }];
  };
  await assert.rejects(run("preferences.displayId='8';captureScreen()"), /Screen & System Audio/);
  display.size = { width: 960, height: 600 };
  await run("preferences.displayId='';captureScreen()");
  assert.deepEqual(sizes, [{ width: 1080, height: 1920 }, { width: 960, height: 600 }]);
});

test('capture closure resets speech before notification and only reports unexpected exits once', () => {
  for (const [ready, expected, prior, signal, problem] of [
    [false, false, null, null, null], [true, true, null, null, null],
    [true, false, 'already reported', null, null], [true, false, null, null, 'exit 9'],
    [true, false, null, 'SIGTERM', 'SIGTERM'],
  ]) {
    const audio = new AudioPipeline({ workerLaunch: {} });
    const trace = [];
    audio.listening = audio.computerSpeaking = audio.microphoneSpeaking = audio.micDuringPlayback = true;
    audio.lastError = prior;
    audio.playback.childClosed = child => trace.push(child);
    audio.transcription.scheduleIdleUnload = () => trace.push('idle');
    audio.on('listening', state => trace.push([state, audio.computerSpeaking, audio.microphoneSpeaking, audio.micDuringPlayback]));
    audio.on('problem', info => trace.push(info));
    audio.onCaptureClose({ child: 'helper' }, { ready, expected, code: 9, signal });
    assert.deepEqual(trace.slice(0, 3), ['helper', [false, false, false, false], 'idle']);
    assert.equal(trace.length, problem ? 4 : 3);
    if (problem) assert.ok(trace[3].includes('(' + problem + ')'));
    else assert.equal(audio.lastError, prior);
  }
});

test('the speed menu has one default, keeps the selected tier and describes increased usage once', async () => {
  let menu;
  const { run } = harness({ menu: { buildFromTemplate(items) { menu = items; return { popup() {} }; } } });
  run(`selectedModel=models[0].model;selectedServiceTier='fast';models[0].serviceTiers=[
    {id:'default',name:'Duplicate'}, {id:'fast',name:'Priority',description:'2x usage'}, {id:'plus',name:'Plus'}
  ]`);
  await run("action('choose-model')");
  const { submenu } = menu.find(item => item.label === 'Answer speed');
  assert.deepEqual(Array.from(submenu, item => [item.label, item.checked]), [
    ['Standard', false], ['Priority · 2x usage', true], ['Plus · Faster answers · increased usage', false],
  ]);
  run("selectedProvider='antigravity'");
  await run("action('choose-model')");
  assert.equal(menu.some(item => item.label === 'Answer speed'), false);
});

test('the provider menu and the action enforce the same lock while sending', async () => {
  let menu;
  const { run } = harness({ menu: { buildFromTemplate(items) { menu = items; return { popup() {} }; } } });
  run('requesting=true');
  await run("action('choose-provider')");
  const choices = menu.filter(item => item.type === 'radio');
  assert.ok(choices.length);
  assert.ok(choices.every(item => !item.enabled));
  await assert.rejects(run("action('provider','unknown')"), /Wait for the current answer/);
  run('requesting=false');
  await assert.rejects(run("action('provider','unknown')"), /Unknown answer provider/);
});

test('movement stays within the selected monitor even at negative screen coordinates', () => {
  const { run, electron } = harness();
  const panel = run('win');
  const locations = [];
  panel.setPosition = (...point) => locations.push(point);
  panel.getBounds = () => ({ x: -1100, y: 120, width: 690, height: 180 });
  electron.screen.getDisplayMatching = () => ({ workArea: { x: -1400, y: 20, width: 1400, height: 880 } });
  run('move(-5000, -5000); move(5000,5000); move(80,0)');
  assert.deepEqual(locations, [[-1400,20],[-690,720],[-1020,120]]);
});

test('each settings surface accepts only its own boolean fields', async () => {
  const { run } = harness();
  run('preferences.smart=false;preferences.autoNotes=true;preferences.autoReply=false');
  await run("action('preferences',{smart:true,autoNotes:0,autoReply:true})");
  assert.equal(run('preferences.smart'), true);
  assert.equal(run('preferences.autoNotes'), true);
  assert.equal(run('preferences.autoReply'), false);
  await run("action('widget-preferences',{autoReply:true,smart:false})");
  assert.equal(run('preferences.autoReply'), true);
  assert.equal(run('preferences.smart'), true);
});

test('ordinary links and new windows open only web URLs externally and keep the app on its page', async () => {
  const { EventEmitter } = require('node:events');
  const contents = new EventEmitter();
  const external = [];
  let open;
  contents.setWindowOpenHandler = fn => { open = fn; };
  contents.getURL = () => 'file:///settings/index.html';
  class Dashboard extends EventEmitter { webContents = contents; }
  const { run, electron } = harness({ BrowserWindow: Dashboard });
  electron.shell.openExternal = async url => external.push(url);
  run('createDashboard()');
  const webLinks = ['https://example.test/search?q=a+b&type=users#results', 'http://example.test/'];
  const links = [...webLinks, 'file:///local', 'custom:app', 'javascript:void(0)', 'data:text/plain,hello', 'https://'];
  for (const url of [...links, contents.getURL()]) {
    let blocked = false;
    contents.emit('will-navigate', { url, preventDefault() { blocked = true; } });
    assert.equal(blocked, url !== contents.getURL());
  }
  assert.deepEqual(external, webLinks);
  external.length = 0;
  for (const url of links) assert.equal(open({ url }).action, 'deny');
  assert.deepEqual(external, webLinks);

  electron.shell.openExternal = async () => { throw new Error('No handler'); };
  contents.emit('will-navigate', { url: webLinks[0], preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(run('snapshot().problem'), 'Could not open the link in your default browser.');
});
