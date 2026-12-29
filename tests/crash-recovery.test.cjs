const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');

async function launch(t, dataDir, expectedRecovery) {
  const app = scenario({ dataDir, preserveTimers: true });
  await app.run('restoreHistory({ applicationAudio: true })');
  if (expectedRecovery !== undefined) assert.equal(app.run('hasPendingRecovery()'), expectedRecovery);
  app.run('restoreActiveSession()');
  app.run('recoverySnapshot = () => ({ page: "transcript" }); restoreWorkspace = view => { fakeWin.restored = view; return true; }');
  app.run('startRecovery()');
  t.after(() => app.run('finishRecovery()'));
  return app;
}

test('SIGKILL restores the active workspace, draft, transcript and partial answer without resending the turn', async t => {
  const dataDir = await testDirectory(t, 'crash');
  const writer = spawnSync(process.execPath, ['-e', `
    const scenario = require(${JSON.stringify(require.resolve('./helpers/app-scenario.cjs'))});
    (async () => {
      const app = scenario({dataDir: process.argv[1], preserveTimers: true});
      await app.run('restoreHistory({applicationAudio:true})');
      app.run('restoreActiveSession(); recoverySnapshot = () => ({ page: "notes" }); startRecovery()');
      app.run('active().title="Meeting"; newSession(); activateSession(sessions[1]); active().notes="Agenda"');
      app.audio.emit('transcript', {sessionId:app.chat().id,source:'Computer',at:10,text:'Ship on Friday.'});
      await app.send({text:'When do we ship?'});
      app.chat().attachments.push({kind:'document', name:'Agenda.txt', text:'Outline'});
      await app.action('save-teleprompter', { sessionId: app.chat().id, text:'Opening words', open:true });
      await app.ipc.get('save-draft')({}, 'Follow up');
      await app.run('flush()');
      app.codex.emit('delta', 'Friday');
      await new Promise(resolve => setTimeout(resolve, 600));
      process.kill(process.pid, 'SIGKILL');
    })().catch(error => { console.error(error); process.exit(1); });
  `, dataDir], { encoding: 'utf8', timeout: 10000 });
  if (process.platform === 'win32') assert.equal(writer.status, 1, writer.stderr);
  else assert.equal(writer.signal, 'SIGKILL', writer.stderr);
  const app = await launch(t, dataDir);
  assert.equal(app.run('fakeWin.restored?.page'), 'notes');
  assert.equal(app.chat().title, 'Meeting');
  assert.equal(app.chat().draft, 'Follow up');
  assert.equal(app.chat().attachments[0].name, 'Agenda.txt');
  assert.equal(app.chat().teleprompter.text, 'Opening words');
  assert.equal(app.chat().notes, 'Agenda');
  assert.equal(app.chat().transcript[0].text, 'Ship on Friday.');
  assert.equal(app.chat().messages.at(-1).state, 'interrupted');
  assert.equal(app.chat().messages.at(-1).text, 'Friday');
  assert.equal(app.calls.length, 0);
});

function capture(app) {
  const starts = [];
  app.audio.usesCodex = () => false;
  app.audio.engineLabel = () => 'Local';
  app.audio.start = async options => {
    starts.push(options);
    app.audio.emit('listening', true);
  };
  app.audio.stop = async () => app.audio.emit('listening', false);
  return starts;
}

for (const state of ['recording', 'paused', 'clean exit', 'ended']) {
  test('startup after ' + state + ' preserves only the intended microphone state', async t => {
    const dataDir = await testDirectory(t, 'resume-mic');
    const before = await launch(t, dataDir);
    capture(before);
    await before.action('settings', { microphone: 'usb-mic' });
    await before.action('listen');
    before.run('captureStartedAt -= 30000');
    if (state === 'paused') await before.action('listen');
    if (state === 'ended') await before.action('end-session');
    assert.equal(await before.run('flush()'), true);
    // Simulate exit even if writing a final clean snapshot fails.
    if (state === 'clean exit') before.run('finishRecovery()');
    await before.run('closeHistory()');

    const app = await launch(t, dataDir, state !== 'clean exit');
    const starts = capture(app);
    await app.run('resumeMedia()');
    await app.run('resumeMedia()');
    assert.equal(starts.length, Number(state === 'recording'));
    assert.equal(app.run('sessionRunning'), state === 'recording' || state === 'paused');
    assert.equal(app.run('listening'), state === 'recording');
    if (state === 'recording') {
      assert.equal(starts[0].microphone, 'usb-mic');
      assert.equal(starts[0].sessionId, before.chat().id);
      assert.ok(app.chat().listenedMs >= 30000 && app.chat().listenedMs < 35000);
    }
    if (state === 'clean exit') assert.equal(app.run('fakeWin.restored'), undefined);
  });
}

async function connectLive(app) {
  app.codex.runLive = async request => {
    request.onThread('previous-thread');
    request.onSdp('answer');
    await new Promise(resolve => request.signal.addEventListener('abort', resolve, { once: true }));
  };
  const id = await app.action('live-begin', app.chat().id);
  await app.action('live-offer', { id, sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' });
  assert.equal(await app.action('live-connected', id), true);
  return id;
}

const resumes = app => app.events.filter(([event, payload]) => event === 'command' && payload?.resumeLive);

for (const state of ['active', 'muted', 'ended', 'profile changed', 'chat changed', 'user paused']) {
  test('Live reconnects once in the same profile and chat after a crash: ' + state, async t => {
    const dataDir = await testDirectory(t, 'resume-live');
    const before = await launch(t, dataDir);
    before.run("codexConnection = {profile:{home:'original'}}");
    const id = await connectLive(before);
    if (state === 'muted') await before.action('live-muted', { id, muted: true });
    if (state === 'ended') await before.action('live-stop', { id });
    assert.equal(await before.run('flush()'), true);
    await before.run('closeHistory()');
    const app = await launch(t, dataDir);
    app.run("codexConnection = {profile:{home:'original'}}");
    const waiting = app.run('let connectedNow; resumeMedia(new Promise(done => { connectedNow = done; }))');
    assert.equal(resumes(app).length, 0);
    if (state === 'chat changed') app.run('newSession()');
    if (state === 'profile changed') app.run("codexConnection.profile.home = 'other'");
    if (state === 'user paused') {
      capture(app);
      await app.action('listen');
      await app.action('listen');
    }
    app.run('connectedNow()');
    await waiting;
    await app.run('resumeMedia()');
    const expected = state === 'active' || state === 'muted';
    assert.equal(resumes(app).length, Number(expected));
    if (expected) {
      const [, { resumeLive }] = resumes(app)[0];
      assert.equal(resumeLive.sessionId, before.chat().id);
      assert.equal(resumeLive.muted, state === 'muted');
    }
    assert.equal(app.calls.length, 0);
  });
}

test('reloading a lost renderer preserves a muted call and never toggles a running microphone', async t => {
  const app = await launch(t, await testDirectory(t, 'renderer-crash'));
  const id = await connectLive(app);
  await app.action('live-muted', { id, muted: true });
  app.run('rendererGone()');
  await app.run('rendererReady()');
  assert.equal(resumes(app).length, 1);
  assert.equal(resumes(app)[0][1].resumeLive.muted, true);
  await app.run('rendererReady()');
  assert.equal(resumes(app).length, 1);
});

test('a failed connection consumes the Live restart and leaves the microphone off', async t => {
  const dataDir = await testDirectory(t, 'offline-live');
  const before = await launch(t, dataDir);
  await connectLive(before);
  await before.run('flush()');
  await before.run('closeHistory()');
  const app = await launch(t, dataDir);
  await assert.rejects(app.run('resumeMedia(Promise.reject(new Error("offline")))'), /offline/);
  await app.run('resumeMedia()');
  assert.equal(resumes(app).length, 0);
  await app.run('flush()');
  assert.equal((await app.historyStore.load()).recovery.mode, 'idle');
});

test('a lost window cannot prevent a draft from reaching SQLite', async t => {
  const dataDir = await testDirectory(t, 'lost-window');
  const app = await launch(t, dataDir);
  app.run('recoverySnapshot = () => { throw new Error("Window destroyed"); }');
  assert.equal(await app.ipc.get('save-draft')({}, 'Durable draft'), true);
  const saved = await app.historyStore.load();
  assert.equal(saved.sessions[0].draft, 'Durable draft');
  assert.equal(saved.recovery.workspace, undefined);
});

test('private chat metadata cannot arm recording recovery for the last regular chat', async t => {
  const dataDir = await testDirectory(t, 'private-crash');
  const app = await launch(t, dataDir);
  const original = app.chat().id;
  capture(app);
  await app.action('new-incognito');
  assert.equal(app.chat().incognito, true);
  await app.action('listen');
  assert.equal(await app.run('flush()'), true);
  assert.equal((await app.historyStore.load()).recovery, undefined);
  await app.run('closeHistory()');
  const next = await launch(t, dataDir);
  const starts = capture(next);
  await next.run('resumeMedia()');
  assert.equal(next.chat().id, original);
  assert.equal(starts.length, 0);
});

test('legacy history cannot import startup instructions or an audio queue', async t => {
  const dataDir = await testDirectory(t, 'legacy-crash');
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const key = require('node:crypto').randomUUID();
  await fs.writeFile(path.join(dataDir, 'running-session'), key + ':listen');
  await fs.writeFile(path.join(dataDir, 'history.json'), JSON.stringify({
    activeId: 'original',
    sessions: [{ id: 'original', messages: [], pendingAudio: [{ name: 'foreign.wav' }] }],
    recovery: { version: 1, key, sessionId: 'original', mode: 'listen', running: true },
  }));
  const app = await launch(t, dataDir);
  const starts = capture(app);
  await app.run('resumeMedia()');
  assert.equal(starts.length, 0);
  assert.equal(app.run('sessionRunning'), false);
  assert.equal(app.chat().id, 'original');
  assert.equal(app.chat().pendingAudio, undefined);
  assert.equal((await app.historyStore.load()).sessions[0].pendingAudio, undefined);
});

test('acknowledged edits and answer completion survive an immediate restart without a final flush', async t => {
  const dataDir = await testDirectory(t, 'recent-edits');
  const app = await launch(t, dataDir);
  const edit = app.ipc.get('save-draft');
  const changes = ['R', 'Re', 'Recent draft'].map(text => edit({}, text));
  await Promise.all(changes);
  const stored = await app.historyStore.load();
  assert.equal(stored.sessions[0].draft, 'Recent draft');
  await app.send({ text: 'Start now' });
  const interrupted = (await app.historyStore.load()).sessions[0].messages;
  assert.equal(interrupted.at(-2).text, 'Start now');
  assert.equal(interrupted.at(-1).state, 'interrupted');
  app.complete({ text: 'Answer received' });
  await app.run('closeHistory()');
  const after = await launch(t, dataDir);
  assert.equal(after.chat().messages.at(-1).text, 'Answer received');
  assert.equal(after.chat().messages.at(-1).state, 'completed');
});

test('missing marker during a pause cannot block normal history writes or rearm a stopped microphone', async t => {
  const dataDir = await testDirectory(t, 'missing-marker');
  const app = await launch(t, dataDir);
  capture(app);
  await app.action('listen');
  const fs = require('node:fs/promises');
  await fs.unlink(require('node:path').join(dataDir, 'running-session'));
  await app.action('listen');
  await app.action('rename-session', 'After pause');
  assert.equal(await app.run('flush()'), true);
  await app.run('closeHistory()');
  const after = await launch(t, dataDir);
  const starts = capture(after);
  await after.run('resumeMedia()');
  assert.equal(starts.length, 0);
  assert.equal(after.chat().title, 'After pause');
});

test('a pause disarms the microphone even if SQLite still contains an active recording', async t => {
  const dataDir = await testDirectory(t, 'paused-disk-error');
  const app = await launch(t, dataDir);
  capture(app);
  await app.action('listen');
  assert.equal((await app.historyStore.load()).recovery.mode, 'listen');
  app.historyStore.write = async () => { throw new Error('disk full'); };
  await app.action('listen');
  assert.equal(await app.run('flush()'), false);
  await app.run('closeHistory()');
  const after = await launch(t, dataDir);
  const starts = capture(after);
  await after.run('resumeMedia()');
  assert.equal(starts.length, 0);
  assert.equal(after.run('sessionRunning'), true);
});
