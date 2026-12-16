const scenario = require('./helpers/app-scenario.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const id = 'a273f9fa-37e8-4690-831a-dd00fded57ba';
const plain = value => JSON.parse(JSON.stringify(value));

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

test('history deletion waits for confirmation and removes only unreferenced local images after saving', async () => {
  const operations = [];
  const h = scenario({fileSystem: {
    writeFile: async (_file, content) => operations.push(JSON.parse(content)),
    rename: async () => operations.push('commit'),
    rm: async file => operations.push(file),
  }});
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
  assert.equal(operations[0].activeId, result.session.id);
  assert.equal(operations[0].sessions.some(chat => chat.title === 'Delete me'), false);
  assert.deepEqual(operations.slice(1), ['commit', h.run('unused.path')]);
});

test('failed history writes keep the current chat and its files', async () => {
  const h = scenario({fileSystem:{writeFile:async () => { throw new Error('disk full'); }}});
  h.run("const chat = active(); chat.title = 'Keep after error';");
  h.electron.dialog.showMessageBox = async () => ({response:1});
  await assert.rejects(h.run("action('delete-history', [chat.id])"), /Could not delete chats/);
  assert.equal(h.run('active() === chat'), true);
  assert.equal(h.run('snapshot().sessions[0].title'), 'Keep after error');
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
  for (const q of ['forecast', 'БЮДЖЕТ', 'quarterly', 'Tallinn']) {
    assert.deepEqual(plain(await h.run(`action('search-history', '${q}')`)), [summary.sessions[0].id]);
  }
  assert.deepEqual(plain(await h.run("action('search-history', 'Replacement')")), []);
});

test('a read error stays visible and prevents both autosave and the final flush', async () => {
  const writes = [];
  let reason = 'EACCES';
  const h = scenario({ fileSystem: {
    readFile: async () => { throw Object.assign(new Error('read failed'), { code: reason }); },
    writeFile: async file => writes.push(file),
  } });
  await h.run('restoreHistory({})');
  await h.run("action('rename-session', 'Unsaved chat')");
  assert.match(h.run('snapshot().problem'), /Saving is disabled/);
  assert.match((await h.action('dismiss-error')).problem, /Saving is disabled/);
  assert.equal(h.run('saveTimer'), undefined);
  assert.equal(await h.run('flush()'), false);
  assert.deepEqual(writes, []);
  reason = 'ENOENT';
  await h.run('restoreHistory({})');
  assert.equal(await h.run('flush()'), true);
  assert.equal(writes.length, 1);
});
