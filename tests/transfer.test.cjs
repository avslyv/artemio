const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');
const { HistoryStore } = require('../src/main/history-store.cjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function setup(t, overrides = {}) {
  const root = await testDirectory(t, 'transfer');
  const file = path.join(root, 'export.json');
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  await fs.mkdir(path.join(source, 'images'), { recursive: true });
  await fs.mkdir(target);
  const a = scenario({ dataDir: source, fileSystem: fs });
  const b = scenario({ dataDir: target, fileSystem: { ...fs, ...overrides } });
  b.run('fakeWin.setOpacity = () => {}');
  a.electron.dialog.showSaveDialog = async () => ({ filePath: file });
  b.electron.dialog.showOpenDialog = async () => ({ filePaths: [file] });
  const picture = path.join(source, 'images', 'a.png');
  await fs.writeFile(picture, png);
  const image = { kind: 'image', path: picture, name: 'photo.png', id: 'old', preview: 'local preview' };
  const doc = { kind: 'document', name: 'story.txt', text: 'Once upon a time' };
  Object.assign(a.chat(), {
    title: 'Meeting', threadId: 'private-thread', codexProject: { folder: 'private-project' },
    codexTarget: { id: 'private-link' }, providerState: { codex: { home: 'private-home' } },
    notes: 'Decision [[T1]]', notesTranscriptKeys: ['entry'], materialProfileId: 'team', modeId: 'mine', codeLanguage: 'go',
    transcript: [{ id: 'entry', text: 'now', at: 123, source: 'Computer' }],
    messages: [
      { role: 'user', text: 'Question', images: [image], prompt: 'private-prompt', context: { projectFolders: ['private'] } },
      { role: 'assistant', text: 'Answer', transcriptEntry: 'entry', selectedAnswerVersion: 0,
        answerVersions: [{ role: 'assistant', text: 'Earlier answer',
          codeVersions: { 0: { selected: 1, versions: [{ language: 'go', code: 'fmt.Println()' }] } } }] },
    ],
    attachments: [doc], draft: 'unfinished',
  });
  a.run(`
    preferences.codexProfileHome = 'private-path';
    preferences.connectedProviders = ['codex'];
    preferences.apiKey = 'private-key';
    preferences.permissionsOnboardingComplete = true;
    preferences.uiLocale = 'ru';
    preferences.theme = 'light';
    preferences.autoNotes = true;
    preferences.quickReplies = ['Hint'];
    preferences.globalVocabulary = 'art = Artemio';
    preferences.baseInstructions = 'Be brief';
    modes[0].name = 'Custom label';
    modes.push({ id: 'mine', instructions: 'Explain', name: 'Team', files: [] });
    materialProfiles.push({ id: 'team', name: 'Team', vocabulary: 'a = b' });
    contextItems.push({ profileId: 'team', name: 'Brief', text: 'Background', path: 'private-doc', enabled: true });
  `);
  a.run('quickReplyAttachments')[0].push(image, doc);
  b.chat().title = 'Existing';
  const save = async () => a.action('export-json', { scope: 'profile' });
  const preview = (scope = 'profile') => b.action('preview-import', scope);
  const apply = (p, values = {}) => b.action('import-json', {
    token: p.token, chats: [0], sections: p.sections, includeFiles: true, ...values,
  });
  const read = async () => JSON.parse(await fs.readFile(file, 'utf8'));
  return { a, b, file, source, target, save, preview, apply, read, picture };
}

test('profile JSON round trips through a second history with independent images, references and prompt edits', async t => {
  const { a, b, file, target, save, preview, apply, read, picture } = await setup(t);
  await a.run("knowledgeBase.add('Report', 'Decision to launch', 'team')");
  assert.equal(await save(), true);
  const data = await read();
  assert.equal(data.images.length, 1);
  assert.doesNotMatch(JSON.stringify(data), /private|local preview|permissionsOnboardingComplete|connectedProviders|codexTarget/);
  const p = await preview();
  assert.equal(p.materials, 2);
  assert.equal(p.chats[0].files, 2);
  assert.doesNotMatch(JSON.stringify(p), /Question|Once upon|Background|base64/);
  await fs.writeFile(file, '{}');
  const previous = b.chat();
  await apply(p);
  assert.equal(b.chat(), previous);
  const stored = await new HistoryStore(target).load({});
  assert.equal(stored.sessions.length, 2);
  const [chat] = stored.sessions;
  assert.notEqual(chat.id, a.chat().id);
  assert.equal(chat.threadId, null);
  assert.equal(chat.messages[1].answerVersions[0].text, 'Earlier answer');
  assert.equal(chat.messages[1].selectedAnswerVersion, 0);
  assert.equal(chat.codeLanguage, 'go');
  assert.equal(chat.messages[1].answerVersions[0].codeVersions[0].versions[0].code, 'fmt.Println()');
  assert.equal(chat.notesTranscriptKeys[0], chat.transcript[0].id);
  assert.equal(chat.messages[1].transcriptEntry, chat.transcript[0].id);
  assert.equal(chat.draft, 'unfinished');
  assert.equal(chat.attachments[0].text, 'Once upon a time');
  const imported = chat.messages[0].images[0];
  assert.equal(path.dirname(imported.path), path.join(target, 'images'));
  assert.deepEqual(await fs.readFile(imported.path), png);
  assert.match(imported.preview, /^data:image\/png/);
  assert.equal(stored.quickReplyAttachments[0][0].path, imported.path);
  assert.equal(stored.quickReplyAttachments[0][1].text, 'Once upon a time');
  assert.equal(stored.preferences.quickReplies[0], 'Hint');
  assert.equal(stored.preferences.theme, 'light');
  assert.equal(stored.preferences.autoNotes, true);
  assert.equal(stored.preferences.baseInstructions, 'Be brief');
  assert.equal(stored.preferences.globalVocabulary, 'art = Artemio');
  assert.equal(stored.preferences.permissionsOnboardingComplete, false);
  assert.equal(stored.modes[0].name, 'Custom label');
  assert.equal(stored.modes.find(mode => mode.id === chat.modeId).name, 'Team');
  assert.notEqual(chat.modeId, 'mine');
  assert.notEqual(chat.materialProfileId, 'team');
  assert.equal(stored.materialProfiles[0].id, chat.materialProfileId);
  assert.equal(stored.contextItems[0].profileId, chat.materialProfileId);
  assert.equal(stored.contextItems[0].kind, 'text');
  assert.equal(b.run('knowledgeBase.list()[0].profileId'), chat.materialProfileId);
  await assert.rejects(apply(p), /again/);
  await b.action('remove-quick-reply-file', { index: 0, id: stored.quickReplyAttachments[0][0].id });
  assert.deepEqual(await fs.readFile(picture), png);
  assert.deepEqual(await fs.readFile(imported.path), png);
});

test('history exports only selected chats and ignores profile settings on import', async t => {
  const { a, b, file, save, preview, apply, read } = await setup(t);
  const id = a.chat().id;
  a.run("newSession().title = 'Other'");
  await a.action('export-json', { scope: 'history', ids: [id] });
  const data = await read();
  assert.equal(data.profile, undefined);
  assert.equal(data.chats.length, 1);
  await save();
  const p = await preview('history');
  assert.equal(p.sections.length, 0);
  await assert.rejects(apply(p, { sections: ['settings'] }), /Invalid/);
  await apply(p, { chats: [1], includeFiles: false });
  assert.equal(b.run('sessions.length'), 2);
  assert.equal(b.run('sessions[0].title'), 'Meeting');
  assert.equal(b.run('sessions[0].attachments.length'), 0);
  assert.equal(b.run('sessions[0].messages[0].images.length'), 0);
  assert.equal(b.run('sessions[0].materialProfileId'), 'global');
  assert.equal(b.run('sessions[0].modeId'), 'general');
  assert.equal(b.run('preferences.theme'), 'dark');
  assert.equal(b.run('contextItems.length'), 0);
  await fs.writeFile(file, JSON.stringify(data));
  await apply(await preview());
  assert.equal(b.run('sessions.length'), 3);
  assert.notEqual(b.run('sessions[0].id'), b.run('sessions[1].id'));
});

test('selective profile import preserves unchecked groups and ignores injected paths, permissions and keys', async t => {
  const { b, file, save, preview, apply, read } = await setup(t);
  await save();
  const data = await read();
  Object.assign(data.profile.settings, { permissionsOnboardingComplete: true, apiKey: 'secret', codexProfileHome: '/arbitrary' });
  data.chats[0].codexProject = { folders: [{ path: '/arbitrary' }] };
  data.chats[0].messages[0].images[0].path = '/arbitrary';
  await fs.writeFile(file, JSON.stringify(data));
  await apply(await preview(), { sections: ['settings'], chats: [] });
  assert.equal(b.run('preferences.permissionsOnboardingComplete'), false);
  assert.equal(b.run('preferences.apiKey'), undefined);
  assert.equal(b.run('preferences.codexProfileHome'), '');
  assert.equal(b.run('preferences.theme'), 'light');
  assert.equal(b.run('sessions.length'), 1);
  assert.equal(b.run('preferences.quickReplies.length'), 0);
  assert.equal(b.run('contextItems.length'), 0);
  await apply(await preview(), { sections: [] });
  assert.equal(b.run('sessions[0].codexProject'), undefined);
  assert.notEqual(b.run('sessions[0].messages[0].images[0].path'), '/arbitrary');
});

test('failed save rolls back chats, preferences, knowledge and images', async t => {
  const { a, b, target, save, preview, apply } = await setup(t, { rename: async () => { throw new Error('disk full'); } });
  await a.run("knowledgeBase.add('Report', 'Decision to launch', 'team')");
  await save();
  await assert.rejects(apply(await preview()), /Could not save imported/);
  assert.equal(b.run('sessions.length'), 1);
  assert.equal(b.run('preferences.theme'), 'dark');
  assert.equal(b.run('knowledgeBase.list().length'), 0);
  assert.deepEqual(await fs.readdir(path.join(target, 'images')), []);
  assert.deepEqual(await fs.readdir(path.join(target, 'knowledge')), []);
});

test('preview and selection reject invalid, canceled, oversized and stale input without writing history', async t => {
  const { b, file, target, save, preview, apply, read } = await setup(t);
  await save();
  const data = await read();
  const p = await preview();
  await assert.rejects(apply(p, { chats: [99] }), /Invalid/);
  await assert.rejects(apply(p, { chats: [], sections: [] }), /Invalid/);
  await b.action('cancel-import', p.token);
  await assert.rejects(apply(p), /again/);
  await fs.writeFile(file, '{"format":"artemio","version":2}');
  await assert.rejects(preview(), /version/);
  await fs.writeFile(file, '{');
  await assert.rejects(preview(), /Invalid/);
  await fs.writeFile(file, JSON.stringify({ ...data, images: ['not a PNG'] }));
  await assert.rejects(apply(await preview()), /Invalid/);
  await fs.truncate(file, 128 * 1024 * 1024 + 1);
  await assert.rejects(preview(), /128 MB/);
  b.electron.dialog.showOpenDialog = async () => ({ canceled: true });
  assert.equal(await preview(), null);
  assert.deepEqual(await fs.readdir(target), []);
});

test('removing a legacy quick reply cannot delete a file outside this profile', async t => {
  const { b, picture } = await setup(t);
  b.run('quickReplyAttachments')[0].push({ kind: 'image', id: 'old', path: picture });
  await b.action('remove-quick-reply-file', { index: 0, id: 'old' });
  assert.deepEqual(await fs.readFile(picture), png);
});

test('only the dashboard can request a transfer and recording blocks import', async t => {
  const { b, save, preview, apply } = await setup(t);
  const ipc = b.ipc.get('action');
  for (const name of ['preview-import', 'export-json', 'import-json', 'cancel-import']) {
    assert.equal((await ipc({ sender: b.run('fakeWin.webContents') }, name, 'profile')).ok, false);
  }
  await save();
  const p = await preview();
  b.run('listening = true');
  await assert.rejects(apply(p), /stop recording/);
  assert.equal(b.run('sessions.length'), 1);
});

test('unchecked quick reply files and settings stay local when only the prompts are selected', async t => {
  const { b, save, preview, apply } = await setup(t);
  b.run("quickReplyAttachments[0].push({ id: 'existing', kind: 'document', text: 'local' })");
  await save();
  await apply(await preview(), { chats: [], sections: ['replies'], includeFiles: false });
  assert.equal(b.run('quickReplyAttachments[0][0].id'), 'existing');
  assert.equal(b.run('preferences.theme'), 'dark');
  assert.equal(b.run('preferences.quickReplies[0]'), 'Hint');
  assert.equal(b.run('sessions.length'), 1);
});

test('an empty history can transfer a profile, and the live history file cannot be used as an export destination', async t => {
  const { a, b, source, save, preview, apply } = await setup(t);
  a.run('sessions = []; newSession()');
  await save();
  const p = await preview();
  assert.equal(p.chats.length, 0);
  await apply(p, { chats: [], sections: ['settings'] });
  assert.equal(b.run('preferences.uiLocale'), 'ru');
  assert.equal(b.run('sessions.length'), 1);
  await assert.rejects(preview('history'), /No chats/);
  const history = path.join(source, 'history.json');
  await fs.writeFile(history, 'keep');
  a.electron.dialog.showSaveDialog = async () => ({ filePath: history });
  await assert.rejects(save(), /outside/);
  assert.equal(await fs.readFile(history, 'utf8'), 'keep');
});

test('legacy inline screenshots become independent images, and a selected chat can be reopened after import', async t => {
  const { a, b, preview, apply, target } = await setup(t);
  a.chat().messages = [{ role: 'user', text: 'Snapshot', image: 'data:image/png;base64,' + png.toString('base64') }];
  await a.action('export-json', { scope: 'history', ids: [a.chat().id] });
  await apply(await preview('history'));
  const chat = b.run('sessions[0]');
  await b.action('session', chat.id);
  await b.run('flush()');
  assert.equal(b.chat().title, 'Meeting');
  const image = b.chat().messages[0].images[0];
  assert.equal(path.dirname(image.path), path.join(target, 'images'));
  assert.equal(await b.action('image-preview', image.id), 'data:image/png;base64,' + png.toString('base64'));
});
