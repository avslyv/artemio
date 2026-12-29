const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const id = 'a273f9fa-37e8-4690-831a-dd00fded57ba';
const plain = value => JSON.parse(JSON.stringify(value));

test('hardware acceleration defaults to on and remembers an explicit opt-out across launches', async () => {
  const app = scenario();
  assert.equal(app.snapshot().preferences.hardwareAcceleration, true);
  assert.equal(app.run("restorePreferences({ hardwareAcceleration: 'false' }).hardwareAcceleration"), true);
  await app.action('preferences', { hardwareAcceleration: false });
  await app.action('preferences', { hardwareAcceleration: 'true' });
  assert.equal(await app.run('flush()'), true);
  await app.run('restoreHistory({})');
  assert.equal(app.snapshot().preferences.hardwareAcceleration, false);
  await app.action('preferences', { hardwareAcceleration: true });
  assert.equal(app.snapshot().preferences.hardwareAcceleration, true);
});

test('launching into a new chat preserves previous messages, drafts and material profile without piling up empty chats', async () => {
  const app = scenario();
  const original = app.chat();
  app.run("materialProfiles.push({ id: 'work', name: 'Work' })");
  Object.assign(original, {
    messages: [{ role: 'user', text: 'Previous question' }], draft: 'Unsent',
    codexTarget: { id: 'previous-thread' }, materialProfileId: 'work',
  });
  await app.action('preferences', { startupView: 'new-chat' });
  assert.equal(app.chat(), original);
  const restart = async () => {
    assert.equal(await app.run('flush()'), true);
    await app.run('restoreHistory({})');
    app.run("codex = undefined; restoreActiveSession({ newChat: preferences.startupView === 'new-chat' })");
  };
  await restart();
  const fresh = app.chat();
  assert.notEqual(fresh.id, original.id);
  assert.equal(fresh.materialProfileId, 'work');
  assert.equal(fresh.messages.length, 0);
  assert.equal(fresh.draft, undefined);
  assert.equal(fresh.codexTarget, undefined);
  await restart();
  assert.equal(app.run('sessions.length'), 2);
  const previous = app.application.sessions.sessionById(original.id);
  assert.equal(previous.messages[0].text, 'Previous question');
  assert.equal(previous.draft, 'Unsent');
  app.chat().draft = 'Draft only';
  await restart();
  assert.equal(app.run('sessions.length'), 3);
  assert.equal(app.chat().draft, undefined);
  assert.equal(app.run('sessions[1].draft'), 'Draft only');
  await app.action('preferences', { startupView: 'last-chat' });
  await app.action('preferences', { startupView: 'invalid' });
  assert.equal(app.run('preferences.startupView'), 'last-chat');
  app.chat().draft = 'Resume me';
  await restart();
  assert.equal(app.chat().draft, 'Resume me');
  assert.equal(app.run('sessions.length'), 3);
  app.run('activateSession(sessions[1])');
  await restart();
  assert.equal(app.chat().draft, 'Draft only');
  assert.equal(app.run('preferences.startupView'), 'last-chat');
});

test('opening the UI fixture preserves the restored chat and reuses an unchanged preview', async () => {
  const messages = [{ role: 'user', text: 'My question' }];
  const h = scenario();
  await h.historyStore.write({ activeId: 'original', sessions: [{ id: 'original', title: 'Saved chat', messages }] });
  for (let launch = 0; launch < 2; launch++) {
    await h.run('restoreHistory({})');
    h.run('restoreActiveSession(); seedPreview()');
    assert.equal(h.chat().messages[0].text, require('../src/conversation/preview.json').question);
    assert.equal(await h.run('flush()'), true);
    const saved = await h.historyStore.load({});
    assert.deepEqual(saved.sessions.find(chat => chat.id === 'original').messages, messages);
    assert.equal(saved.sessions.length, 2);
    assert.notEqual(saved.activeId, 'original');
  }
});

test('the recent chats submenu can open the full history when there are no saved chats', async () => {
  let items;
  const h = scenario({ menu: { buildFromTemplate: template => ({ popup() { items = template; } }) } });
  h.electron.app.focus = () => {};
  h.run(`
    preferences.uiLocale = 'ru';
    dashboard = {
      webContents: fakeWin.webContents,
      isDestroyed: () => false, isVisible: () => true,
      show() {}, focus() {},
    };
  `);

  await h.action('more');
  const recent = items.find(item => item.label === 'Недавние чаты').submenu;
  assert.equal(recent[0].label, 'История пуста.');
  assert.equal(recent[0].enabled, false);
  recent.find(item => item.label === 'Вся история…').click();
  assert.deepEqual(h.events.at(-1), ['navigate', 'history']);

  items.find(item => item.label === 'Выбрать чат Codex…').click();
  assert.deepEqual(h.events.at(-1), ['navigate', 'provider-chats']);
});

test('the recent chats submenu switches to a saved chat in the floating window', async () => {
  let items;
  const h = scenario({ menu: { buildFromTemplate: template => ({ popup() { items = template; } }) } });
  h.run(`
    preferences.uiLocale = 'ru';
    for (let i = 1; i <= 10; i++) newSession().title = 'Чат ' + i;
    const newest = active();
    newest.draft = 'Saved draft';
    newSession();
    activeId = sessions[2].id;
    let dashboardOpens = 0;
    dashboard = {
      isDestroyed: () => false, isVisible: () => false,
      show() { dashboardOpens++; }, focus() {},
    };
  `);

  const recentItems = async () => {
    await h.action('more');
    return items.find(item => item.label === 'Недавние чаты').submenu.filter(item => item.type === 'checkbox');
  };
  const recent = await recentItems();
  assert.deepEqual(Array.from(recent, item => item.label), [
    'Чат 10', 'Чат 9', 'Чат 8', 'Чат 7', 'Чат 6', 'Чат 5', 'Чат 4', 'Чат 3',
  ]);
  assert.equal(recent[1].checked, true);
  assert.equal(recent[0].enabled, true);

  h.run('busy = true;');
  assert.ok((await recentItems()).every(item => !item.enabled));
  await recent[0].click();
  assert.equal(h.chat().title, 'Чат 9');

  h.run('busy = false;');
  await recent[0].click();
  assert.equal(h.run('active() === newest'), true);
  assert.equal(h.chat().draft, 'Saved draft');
  assert.equal(h.run('dashboardOpens'), 0);
  assert.deepEqual(h.events.at(-1), ['navigate', 'chat']);
  assert.equal((await recentItems())[0].checked, true);
});

test('history deletion waits for confirmation and removes only unreferenced local images after saving', async t => {
  const operations = [];
  const h = scenario({fileSystem: {
    rm: async file => operations.push(file),
  }});
  const write = h.historyStore.write.bind(h.historyStore);
  t.mock.method(h.historyStore, 'write', async (...args) => {
    await write(...args);
    operations.push('commit');
  });
  h.run(`
    const shared = {path: path.join(dataDir, 'images', 'shared.png')};
    const unused = {path: path.join(dataDir, 'images', 'unused.png')};
    const other = {path: path.join(dataDir, 'workspace', 'original.png')};
    const previous = active();
    previous.title = 'Keep me';
    previous.attachments = [shared];
    const removed = newSession();
    removed.title = 'Delete me';
    removed.messages = [{images: [unused, shared, other]}];
    const deleteActive = () => action('delete-history', [removed.id]);
  `);
  h.electron.dialog.showMessageBox = async () => ({response:0});
  assert.equal(await h.run('deleteActive()'), null);
  assert.equal(h.run('active() === removed'), true);
  assert.deepEqual(operations, []);

  h.electron.dialog.showMessageBox = async () => ({response:1});
  const result = await h.run('deleteActive()');
  assert.notEqual(result.session.id, h.run('removed.id'));
  assert.deepEqual(plain(result.sessions.map(chat => chat.title)), ['Keep me']);
  const saved = await h.historyStore.load({});
  assert.equal(saved.activeId, result.session.id);
  assert.equal(saved.sessions.some(chat => chat.title === 'Delete me'), false);
  assert.deepEqual(operations, ['commit', h.run('unused.path')]);
});

test('failed history writes keep the current chat and its files', async t => {
  const rm = t.mock.fn(async () => {});
  const h = scenario({ fileSystem: { rm } });
  t.mock.method(h.historyStore, 'write', async () => { throw new Error('disk full'); });
  h.run("const chat = active(); chat.title = 'Keep after error';");
  h.run("chat.attachments = [{ path: path.join(dataDir, 'images', 'keep.png') }]");
  h.electron.dialog.showMessageBox = async () => ({response:1});
  await assert.rejects(h.run("action('delete-history', [chat.id])"), /Could not delete chats/);
  assert.equal(h.run('active() === chat'), true);
  assert.equal(h.run('snapshot().sessions[0].title'), 'Keep after error');
  assert.equal(rm.mock.callCount(), 0);
  h.run('listening = true;');
  await assert.rejects(h.run("action('delete-history', [chat.id])"), /stop recording/);
});

test('history opens saved Codex threads and Claude sessions without switching the Artёmio chat', async () => {
  const calls = [];
  let modernClaude = true;
  const h = scenario({
    execFile: (command, args, options, callback = options) => {
      calls.push({command, args, options});
      callback(null, {stdout: modernClaude ? '  --desktop  Open in Desktop\n' : ''});
    },
    fileSystem:{writeFile: async (file, body) => calls.push({file, body})},
  });
  h.electron.shell.openExternal = async url => calls.push({url});
  h.run(`
    const origin = active();
    origin.threadId = '${id}';
    origin.providerState = {claude:{threadId:'${id}', home:'/tmp/Claude Profile'}};
    const open = provider => action('open-history-chat', {id:origin.id, provider});
  `);
  assert.deepEqual(plain(h.run('snapshot().sessions[0].externalProviders')), ['codex', 'claude']);
  await h.run("open('codex')");
  assert.deepEqual(calls.shift(), {url:`codex://threads/${id}`});
  await h.run("open('claude')");
  assert.deepEqual(plain(calls[1].args), ['--desktop', '--resume', id]);
  assert.equal(calls[1].options.env.CLAUDE_CONFIG_DIR, '/tmp/Claude Profile');

  calls.length = 0;
  modernClaude = false;
  assert.equal(await h.run("open('claude')"), 'terminal');
  assert.match(calls[1].body, /CLAUDE_CONFIG_DIR='\/tmp\/Claude Profile'/);
  assert.ok(calls[1].body.includes(`--resume '${id}'`));
  assert.equal(calls[2].command, '/usr/bin/open');
  assert.deepEqual(plain(calls[2].args), ['-a', 'Terminal', calls[1].file]);
  assert.equal(h.run('active() === origin'), true);
  assert.ok(path.isAbsolute(calls[1].file));
});

test('text export links cited notes to the correct transcript line after a late insertion', async () => {
  let exported;
  const h = scenario({ fileSystem: { writeFile: async (target, text) => {
    if (target === 'output.txt') exported = text;
  } } });
  h.electron.dialog.showSaveDialog = async () => ({ filePath: 'output.txt' });
  h.run(`Object.assign(active(),{notes:'Rollout [[T1]] [[T42]]', notesTranscriptKeys:['original'],
    transcript:[{id:'later',source:'Me',text:'Question'}, {id:'original',source:'Computer',text:'Ship Friday'}]})`);
  await h.action('export');
  assert.ok(exported.includes('Rollout [2]'));
  assert.ok(exported.includes('[2] Computer: Ship Friday'));
  assert.ok(!exported.includes('[[T'));
});

test('export and the next provider request use the answer version visible in the chat', async () => {
  let exported;
  const h = scenario({ fileSystem: { writeFile: async (target, text) => {
    if (target === 'output.txt') exported = text;
  } } });
  h.electron.dialog.showSaveDialog = async () => ({ filePath: 'output.txt' });
  h.run("selectedProvider = 'ollama'");
  await h.run("action('ask', 'Pick a city')");
  h.complete({ text: 'Tallinn' });
  await h.action('retry');
  h.complete({ text: 'Stockholm' });
  await h.run("action('select-answer-version', {sessionId:activeId, messageIndex:1, step:-1})");
  assert.equal(h.run('snapshot().session.messages[1].text'), 'Tallinn');
  await h.action('export');
  assert.match(exported, /Tallinn/);
  assert.doesNotMatch(exported, /Stockholm/);
  await h.run("action('ask', 'Which country?')");
  assert.equal(h.calls.at(-1).history[1].text, 'Tallinn');
  h.complete();
  h.run("selectedProvider = 'claude'");
  await h.run("action('ask', 'Tell me more')");
  assert.match(h.calls.at(-1).text, /Tallinn/);
  assert.doesNotMatch(h.calls.at(-1).text, /Stockholm/);
});

test('large inactive chats stay out of window updates and remain searchable on demand', async () => {
  const h = scenario();
  h.run(`active().title = 'Forecast';
    active().messages = [{role:'assistant', text:'Replacement', answerVersions:[{role:'assistant', text:'Tallinn'}], selectedAnswerVersion:0}];
    active().transcript = [{at:5, source:'Me', text:'Обсуждение бюджета'}];
    active().notes = 'Quarterly report ' + 'x'.repeat(500000);
    newSession();`);
  const summary = h.run('snapshot()');
  assert.ok(JSON.stringify(summary).length < 100000);
  assert.equal(await h.run('flush()'), true);
  for (const q of ['forecast', 'БЮДЖЕТ', 'quarterly', 'Tallinn']) {
    assert.deepEqual(plain(await h.run(`action('search-history', '${q}')`)), [summary.sessions[0].id]);
  }
  assert.deepEqual(plain(await h.run("action('search-history', 'Replacement')")), []);
});

test('indexed history search keeps profile boundaries and matches across fields before and after a save', async t => {
  const h = scenario({ preserveTimers: true });
  t.after(() => h.run('closeHistory()'));
  h.run(`materialProfiles.push({ id: 'alpha', name: 'Alpha' });
    active().notes = 'Срок отчёта';
    const report = newSession();
    Object.assign(report, { title: 'Пятница', materialProfileId: 'alpha', notes: 'Срок [[T1]]',
      transcript: [{ id: 'line', text: 'Подготовка отчёта', at: 5 }] });
    newSession();`);
  const search = (query, profileId = 'alpha') => h.action('search-history', { query, profileId });
  const expected = [{ id: h.run('report.id'), source: 'speech', snippet: 'Подготовка отчёта', transcriptEntry: 'line' }];
  assert.deepEqual(plain(await search('отчет срок')), expected);
  assert.equal(await h.run('flush()'), true);
  assert.deepEqual(plain(await search('отчет срок')), expected);
  assert.deepEqual(plain(await search('отчет пятница')), expected);
  assert.equal((await search('отчет срок', '')).length, 2);
  assert.equal((await search('отчет срок', 'unknown')).length, 0);
  assert.equal((await search('[[T1]]')).length, 0);
  assert.equal((await search('ёт')).length, 1);
  t.mock.method(h.historyStore, 'candidates', async () => { throw new Error('Index unavailable'); });
  assert.deepEqual(plain(await search('отчет срок')), expected);
});

test('a late transcription stays searchable in its original chat across a restart', async t => {
  const dataDir = await testDirectory(t, 'late-speech');
  const h = scenario({ dataDir, preserveTimers: true });
  const original = h.chat();
  h.speak('Final decision', { at: 20 });
  h.run('newSession()');
  assert.equal(await h.run('flush()'), true);

  const search = app => app.action('search-history', { query: 'ОТЧЕТ', profileId: '' });
  assert.deepEqual(plain(await search(h)), []);
  const text = 'Срок сдачи отчёта перенесли на пятницу.';
  h.audio.emit('transcript', { sessionId: original.id, source: 'Computer', at: 10, text });
  const hit = { id: original.id, source: 'speech', snippet: text, transcriptEntry: original.transcript[0].id };
  assert.deepEqual(plain(await search(h)), [hit]);
  assert.equal(await h.run('flush()'), true);
  await h.historyStore.close();

  const next = scenario({ dataDir });
  await next.run('restoreHistory({})');
  assert.equal(next.chat().id, h.chat().id);
  assert.equal(next.chat().transcript.length, 0);
  assert.deepEqual(plain(next.run('sessions[1].transcript.map(entry => entry.text)')), [text, 'Final decision']);
  assert.deepEqual(plain(await search(next)), [hit]);
});

test('a read error stays visible and prevents both autosave and the final flush', async t => {
  const h = scenario();
  const writes = t.mock.method(h.historyStore, 'write');
  const load = t.mock.method(h.historyStore, 'load', async () => {
    throw Object.assign(new Error('read failed'), { code: 'EACCES' });
  });
  await h.run('restoreHistory({})');
  await h.run("action('rename-session', 'Unsaved chat')");
  assert.match(h.run('snapshot().problem'), /Saving is disabled/);
  assert.match((await h.action('dismiss-error')).problem, /Saving is disabled/);
  assert.equal(h.run('saveTimer'), undefined);
  assert.equal(await h.run('flush()'), false);
  assert.equal(writes.mock.callCount(), 0);
  load.mock.restore();
  await h.run('restoreHistory({})');
  assert.equal(await h.run('flush()'), true);
  assert.equal(writes.mock.callCount(), 1);
});
