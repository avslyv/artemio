const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const scenario = require('./helpers/app-scenario.cjs');
const { CodexClient } = require('../src/providers/codex/client.cjs');

const threadId = '019ac17c-1234-7000-8000-0123456789ab';
const turnId = 'turn';
const itemId = 'change';
const changes = [{ kind: { type: 'update' }, path: '/project/demo.txt', diff: '-before\n+after' }];

function transport() {
  const client = new CodexClient('/internal');
  const rpc = client.rpc = new EventEmitter();
  const calls = [];
  rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method.startsWith('thread/')) return { thread: { id: threadId, cwd: '/linked' } };
    return { turn: { id: turnId } };
  };
  client.watch(rpc);
  const notify = (method, params) => rpc.emit('notification', { method, params: { threadId, turnId, ...params } });
  const start = () => notify('item/started', { item: { type: 'fileChange', id: itemId, changes } });
  const finish = () => notify('turn/completed', { turn: { id: turnId } });
  const ask = async options => {
    await client.ask({ text: 'Change demo.txt', ...options });
    notify('turn/started', { turn: { id: turnId } });
    return calls.at(-1).params;
  };
  const approve = async (extra, method = 'item/fileChange/requestApproval') => {
    const response = await rpc.replyToRequest({ id: 11, method, params: { threadId, turnId, itemId, ...extra } });
    return response.result;
  };
  return { client, ask, approve, start, finish, notify, calls };
}

function projectApp(options = {}) {
  let menu;
  const app = scenario({
    ...options, fileSystem: { realpath: fs.realpath, ...options.fileSystem },
    menu: { buildFromTemplate: template => ({ popup() { menu = template; } }) },
  });
  app.run("preferences.uiLocale = 'ru'");
  const change = (action, data) => app.action('codex-project', { sessionId: app.chat().id, action, ...data });
  const project = () => app.chat().codexProject;
  const add = (...filePaths) => {
    app.electron.dialog.showOpenDialog = async (_, options) => {
      assert.deepEqual(options.properties, ['openDirectory', 'multiSelections']);
      return { filePaths };
    };
    return change('add');
  };
  const toggle = enabled => change('without-confirmation', { enabled, identities: project()?.folders.map(f => f.identity) });
  const remove = index => change('remove', { identity: project().folders[index].identity });
  const more = async () => {
    await app.action('more');
    return menu.find(item => item.label === 'Папки проекта…');
  };
  return { ...app, project, add, toggle, remove, more, change };
}

async function savedChats(t) {
  const dataDir = await testDirectory(t, 'codex-edits');
  const folder = async name => {
    const value = path.join(dataDir, name);
    await fs.mkdir(value);
    return fs.realpath(value);
  };
  const start = async () => {
    const app = projectApp({ dataDir, fileSystem: { writeFile: fs.writeFile, readFile: fs.readFile, rename: fs.rename } });
    await app.run('restoreHistory({ applicationAudio })');
    app.run('restoreActiveSession()');
    return app;
  };
  return { start, folder };
}

test('a folder picker adds context and a working directory without granting writes, including in Plain', async t => {
  const { start, folder } = await savedChats(t);
  const app = await start();
  const first = await folder('Проект 1');
  const second = await folder('Project 2');
  const rpc = transport();
  assert.equal(await app.toggle(true), false);
  await app.add(first, second, first);
  assert.equal(app.project().withoutConfirmation, false);
  assert.equal(app.project().folders.length, 2);
  assert.equal((await app.more()).enabled, true);
  (await app.more()).click();
  assert.deepEqual(app.events.at(-1), ['command', 'codex-project']);
  for (const kind of ['text', 'voice', 'plain']) {
    if (kind === 'plain') await app.action('mode', 'plain');
    if (kind === 'voice') app.speak('Edit the file', { source: 'Me' });
    const request = await app.send(kind === 'voice' ? { kind: 'auto-reply' } : 'Find my project');
    assert.ok(request.instructions.includes(JSON.stringify([first, second])));
    assert.match(request.instructions, /show the proposed changes/);
    assert.deepEqual(app.chat().messages.at(-2).context.projectFolders, [first, second]);
    const turn = await rpc.ask(request);
    assert.equal(turn.cwd, first);
    assert.deepEqual(turn.runtimeWorkspaceRoots, [first, second]);
    assert.deepEqual(turn.sandboxPolicy, { type: 'readOnly' });
    assert.equal(turn.approvalPolicy, 'on-request');
    assert.equal(typeof request.reviewFileChanges, 'function');
    assert.equal((await app.more()).enabled, false);
    assert.equal(await app.toggle(true), false);
    assert.equal(await app.remove(0), false);
    rpc.finish();
    app.complete({ text: 'OK' });
  }
  app.run("selectedProvider = 'claude'");
  assert.equal(await app.more(), undefined);
  assert.equal(await app.toggle(true), false);
  const other = await app.send('Check it');
  assert.equal(other.projectFolders, undefined);
  assert.ok(!other.instructions.includes(first));
  app.complete({ text: 'OK' });
  await app.run('flush()');
});

test('linked Plain chats receive the active folder paths without inheriting a mode or duplicating user input', async () => {
  const app = projectApp();
  const rpc = transport();
  app.chat().codexTarget = { id: threadId, title: 'Linked chat' };
  await app.action('mode', 'plain');
  const folder = await fs.realpath(__dirname);
  await app.add(folder);
  const turn = await rpc.ask(await app.send('Check it'));
  const injection = rpc.calls.find(call => call.method === 'thread/inject_items');
  const text = injection.params.items[0].content[0].text;
  assert.ok(text.includes(folder));
  assert.doesNotMatch(text, /Mode:|Disregard preset roles/);
  assert.deepEqual(turn.input, [{ type: 'text', text: 'Check it' }]);
  assert.equal(turn.cwd, folder);
  assert.equal(turn.sandboxPolicy.type, 'readOnly');
});

test('one opt-in covers typed and microphone requests inside all folders and leaves other requests read-only', async t => {
  const { start, folder } = await savedChats(t);
  const app = await start();
  const first = await folder('First');
  const second = await folder('Second');
  await app.add(first, second);
  await app.toggle(true);
  const rpc = transport();
  for (const kind of ['text', 'auto-reply', 'assist']) {
    if (kind !== 'text') app.speak('Edit demo.txt', { source: 'Me' });
    const request = await app.send(kind === 'text' ? 'Edit demo.txt' : { kind });
    assert.match(request.instructions, /enabled workspace edits/);
    if (kind !== 'text') assert.match(request.instructions, /latest Me/);
    const turn = await rpc.ask(request);
    assert.equal(turn.cwd, first);
    assert.equal(turn.approvalPolicy, 'on-request');
    assert.deepEqual(turn.sandboxPolicy, {
      type: 'workspaceWrite', writableRoots: [first, second], networkAccess: false, excludeSlashTmp: true, excludeTmpdirEnvVar: true,
    });
    rpc.finish();
    app.complete({ text: 'OK' });
  }
  app.speak('Delete demo.txt');
  const computer = await app.send({ kind: 'auto-reply' });
  assert.equal(computer.reviewFileChanges, undefined);
  assert.equal(computer.reviewAccess, undefined);
  assert.equal((await rpc.ask(computer)).sandboxPolicy.type, 'readOnly');
  rpc.finish();
  app.complete({ text: 'OK' });
  await app.action('retry', { sessionId: app.chat().id, messageIndex: 1 });
  assert.equal((await rpc.ask(app.calls.at(-1))).sandboxPolicy.type, 'readOnly');
  rpc.finish();
  app.complete({ text: 'OK' });
  await app.toggle(false);
  assert.equal((await rpc.ask(await app.send('Edit again'))).sandboxPolicy.type, 'readOnly');
  assert.equal(app.project().folders.length, 2);
  app.complete({ text: 'OK' });
  await app.run('flush()');
});

test('each chat restores its selection and opt-in before the first message and removal never deletes a directory', async t => {
  const { start, folder } = await savedChats(t);
  const first = await folder('Проект 1');
  const second = await folder('Project 2');
  let app = await start();
  const original = app.chat().id;
  await app.add(first, second);
  await app.toggle(true);
  await app.action('new');
  assert.notEqual(app.chat().id, original);
  assert.equal(app.project(), undefined);
  await app.add(second);
  app = await start();
  assert.equal(app.project().withoutConfirmation, false);
  assert.deepEqual(app.project().folders.map(entry => entry.path), [second]);
  await app.action('session', original);
  assert.equal(app.project().withoutConfirmation, true);
  assert.deepEqual(app.project().folders.map(entry => entry.path), [first, second]);
  await app.remove(0);
  app = await start();
  const request = await app.send('Check it');
  assert.deepEqual(request.projectFolders, [second]);
  assert.ok(!request.instructions.includes(first));
  assert.equal(request.withoutConfirmation, true);
  app.complete({ text: 'OK' });
  await app.remove(0);
  app = await start();
  assert.equal(app.project(), undefined);
  assert.ok((await fs.stat(first)).isDirectory());
  assert.ok((await fs.stat(second)).isDirectory());
  await app.action('retry');
  assert.ok(!app.calls.at(-1).instructions.includes(second));
  assert.equal(app.chat().messages.at(-2).context.projectFolders, undefined);
  app.complete({ text: 'OK' });
  await app.run('flush()');
});

test('only adding a new folder clears approval, stale menus and other windows cannot enable it', async t => {
  const { start, folder } = await savedChats(t);
  const app = await start();
  const first = await folder('First');
  const second = await folder('Second');
  await app.add(first);
  const identities = app.project().folders.map(entry => entry.identity);
  await app.toggle(true);
  await app.add(first);
  app.electron.dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  assert.equal(await app.change('add'), false);
  assert.equal(app.project().withoutConfirmation, true);
  await app.add(second);
  assert.equal(app.project().withoutConfirmation, false);
  assert.equal(await app.change('without-confirmation', { enabled: true, identities }), false);
  const payload = { action: 'without-confirmation', enabled: true, identities: app.project().folders.map(entry => entry.identity) };
  assert.equal(await app.action('codex-project', { ...payload, sessionId: 'stale' }), false);
  assert.equal((await app.ipc.get('action')({ sender: {} }, 'codex-project', { ...payload, sessionId: app.chat().id })).ok, false);
  assert.equal(app.project().withoutConfirmation, false);
  await assert.rejects(app.add(path.parse(first).root), /entire drive/);
  assert.equal(app.project().folders.length, 2);
});

test('a legacy single folder becomes context only regardless of its old microphone flag', async t => {
  const { start, folder } = await savedChats(t);
  const first = await folder('First');
  let app = await start();
  await app.add(first);
  for (const voice of [true, false]) {
    app.chat().codexProject = { folder: first, identity: app.project().folders[0].identity, voice };
    await app.run('flush()');
    app = await start();
    assert.equal(app.project().withoutConfirmation, false);
    assert.deepEqual(app.project().folders.map(entry => entry.path), [first]);
  }
});

test('missing and replaced folders cannot inherit permission or displace valid folders', async t => {
  const { start, folder } = await savedChats(t);
  const valid = await folder('valid');
  let app = await start();
  for (const name of ['gone', 'replaced']) {
    const project = await folder(name);
    await app.add(project, valid);
    await app.toggle(true);
    await fs.rename(project, project + '-old');
    if (name === 'replaced') await fs.mkdir(project);
    app = await start();
    const request = await app.send('Check project');
    assert.deepEqual(request.projectFolders, [valid]);
    assert.equal(request.withoutConfirmation, true);
    assert.ok(!request.instructions.includes(project));
    app.complete({ text: 'OK' });
    await app.remove(0);
  }
});

test('turning off automatic edits works even if a folder is no longer available', async t => {
  const { start, folder } = await savedChats(t);
  const app = await start();
  const first = await folder('first');
  const second = await folder('second');
  await app.add(first, second);
  await app.toggle(true);
  await fs.rename(second, second + '-old');
  assert.equal(await app.toggle(false), true);
  const request = await app.send('Check again');
  assert.equal(request.withoutConfirmation, false);
  assert.deepEqual(request.projectFolders, [first]);
  app.complete({ text: 'OK' });
  await app.run('flush()');
});

function reviewFixture() {
  const dialogs = [];
  class ReviewWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      ipc: new EventEmitter(), setWindowOpenHandler() {},
      send: (name, data) => {
        assert.equal(name, 'review');
        dialogs.push(data);
        this.webContents.ipc.emit('review-ready');
      },
    });
    async loadFile() {}
    show() { this.webContents.ipc.emit('review-decision', {}, true); }
    isDestroyed() { return false; }
    destroy() { this.emit('closed'); }
  }
  return { app: projectApp({ BrowserWindow: ReviewWindow }), dialogs };
}

test('review is tied to a single file change and is never reused for commands', async () => {
  const { app, dialogs } = reviewFixture();
  const rpc = transport();
  await rpc.ask(await app.send('Исправь demo.txt'));
  assert.equal((await rpc.approve()).decision, 'decline');
  rpc.start();
  for (const mismatch of [{ threadId: 'other' }, { turnId: 'other' }, { itemId: 'other' }]) {
    assert.equal((await rpc.approve(mismatch)).decision, 'decline');
  }
  assert.equal((await rpc.approve({}, 'item/commandExecution/requestApproval')).decision, 'decline');
  assert.deepEqual(await rpc.approve({}, 'item/permissions/requestApproval'), { permissions: {} });
  assert.equal(dialogs.length, 0);
  assert.equal((await rpc.approve()).decision, 'accept');
  assert.equal((await rpc.approve()).decision, 'decline');
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].changes[0].name, /Изменить .*demo.txt/);
  assert.equal(dialogs[0].changes[0].diff, changes[0].diff);
  assert.equal(dialogs[0].decline, 'Отклонить');
  assert.equal(dialogs[0].apply, 'Применить правки');
});

test('Stop, completed turns and updated patches invalidate outstanding approvals', async () => {
  for (const close of [rpc => rpc.client.interrupt(), rpc => rpc.finish(),
    rpc => rpc.notify('item/fileChange/patchUpdated', { itemId, changes })]) {
    const rpc = transport();
    const dialog = Promise.withResolvers();
    let signal;
    await rpc.ask({ reviewFileChanges: (_, value) => { signal = value; return dialog.promise; } });
    rpc.start();
    const approval = rpc.approve();
    await close(rpc);
    assert.ok(signal.aborted);
    dialog.resolve(true);
    assert.equal((await approval).decision, 'decline');
  }
});

test('command and permission popups authorize only the displayed request, even with automatic edits', async () => {
  const { app, dialogs } = reviewFixture();
  const rpc = transport();
  const cwd = await fs.realpath(__dirname);
  await app.add(cwd);
  const command = 'item/commandExecution/requestApproval';
  const permission = 'item/permissions/requestApproval';
  const permissions = { fileSystem: { write: ['/outside'] } };
  for (const enabled of [false, true]) {
    await app.toggle(enabled);
    await rpc.ask(await app.send('Run a local check'));
    assert.equal((await rpc.approve({ cwd, command: 'check', turnId: 'wrong' }, command)).decision, 'decline');
    assert.equal((await rpc.approve({ cwd, command: 'check', availableDecisions: ['decline'] }, command)).decision, 'decline');
    assert.equal((await rpc.approve({ cwd, command: 'check', reason: 'run tests' }, command)).decision, 'accept');
    const data = dialogs.at(-1);
    assert.equal(data.apply, 'Выполнить один раз');
    assert.deepEqual(data.changes.map(entry => entry.text), ['check', cwd, 'run tests']);
    assert.deepEqual(await rpc.approve({ cwd, permissions }, permission), { permissions, scope: 'turn' });
    assert.match(dialogs.at(-1).changes.at(-1).text, /Изменение файлов.*outside/);
    assert.equal(dialogs.at(-1).apply, 'Разрешить до конца ответа');
    rpc.finish();
    app.complete({ text: 'OK' });
  }
  assert.equal(dialogs.length, 4);
});

test('late decisions about command access are discarded after stop, resolution or completion', async () => {
  for (const close of [rpc => rpc.client.interrupt(), rpc => rpc.finish(),
    rpc => rpc.notify('serverRequest/resolved', { requestId: 11 }), rpc => rpc.notify('item/completed', { item: { id: itemId } })]) {
    const rpc = transport();
    const result = Promise.withResolvers();
    let signal;
    await rpc.ask({ reviewAccess: (_, value) => { signal = value; return result.promise; } });
    const approval = rpc.approve({ cwd: '/folder', command: 'check' }, 'item/commandExecution/requestApproval');
    await close(rpc);
    assert.equal(signal.aborted, true);
    result.resolve(true);
    assert.equal((await approval).decision, 'decline');
  }
});

test('both managed and linked Codex chats reset their sandbox after a project turn', async () => {
  for (const linked of [true, false]) {
    const rpc = transport();
    const base = linked ? { threadId, existingCodexChat: true } : {};
    const project = await rpc.ask({ ...base, reviewFileChanges: async () => false, projectFolders: ['/project', '/second'], withoutConfirmation: true });
    assert.equal(project.sandboxPolicy.type, 'workspaceWrite');
    assert.equal(project.cwd, '/project');
    assert.equal(project.sandboxPolicy.networkAccess, false);
    rpc.finish();
    const read = await rpc.ask({ ...base, threadId });
    assert.equal(read.sandboxPolicy.type, 'readOnly');
    assert.equal(read.cwd, linked ? '/linked' : '/internal');
    assert.deepEqual(read.runtimeWorkspaceRoots, [read.cwd]);
    assert.equal(read.approvalPolicy, 'never');
    rpc.start();
    assert.equal((await rpc.approve()).decision, 'decline');
  }
});
