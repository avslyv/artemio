const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');
const { HistoryStore } = require('../src/main/history-store.cjs');
const { KnowledgeBase } = require('../src/knowledge/library.cjs');
const { SemanticIndex } = require('../src/knowledge/semantic-index.cjs');
const { DIMENSIONS } = require('../src/knowledge/embedding-model.cjs');
const { speechExamples } = require('../src/conversation/speech-context.cjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function readHistory(target) {
  const store = new HistoryStore(target);
  try { return await store.load({}); }
  finally { await store.close(); }
}

async function setup(t) {
  const root = await testDirectory(t, 'transfer');
  const file = path.join(root, 'export.json');
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  await fs.mkdir(path.join(source, 'images'), { recursive: true });
  await fs.mkdir(target);
  const a = scenario({ dataDir: source, fileSystem: fs });
  const b = scenario({ dataDir: target, fileSystem: fs });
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
    preferences.fulfillInstructions = 'Finish every step';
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
  const stored = await readHistory(target);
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
  assert.equal(stored.preferences.fulfillInstructions, 'Finish every step');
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

test('profile settings transfer the palette and accent and apply a native scheme', async t => {
  const { a, b, target, save, preview, apply } = await setup(t);
  a.run("preferences.theme = 'dracula'; preferences.accentColor = '#fabcde'");
  await save();
  await apply(await preview(), { sections: ['settings'], chats: [] });
  assert.equal(b.electron.nativeTheme.themeSource, 'dark');
  const { preferences } = await readHistory(target);
  assert.equal(preferences.theme, 'dracula');
  assert.equal(preferences.accentColor, '#fabcde');
});

test('profile transfer keeps the current privacy settings independent of the next startup', async t => {
  const { a, b, target, save, preview, apply, read } = await setup(t);
  const options = { startInStealthMode: true, startInMiniMode: false, startupView: 'last-chat', contentProtection: false, noFocusWhenPrivate: true };
  Object.assign(a.run('preferences'), options);
  await save();
  const { settings } = (await read()).profile;
  Object.assign(b.run('preferences'), { startInStealthMode: true, startInMiniMode: true, contentProtection: true });
  await apply(await preview(), { sections: ['settings'], chats: [] });
  const stored = await readHistory(target);
  for (const [key, value] of Object.entries(options)) {
    assert.equal(settings[key], value, key);
    assert.equal(b.run('preferences')[key], value, key);
    assert.equal(stored.preferences[key], value, key);
  }
});

test('named themes survive profile transfer, collisions and repeat imports without replacing local edits', async t => {
  const { a, b, target, save, preview, apply, read } = await setup(t);
  const remote = { id: 'custom-a', name: 'Моя тема', base: 'light', bg: '#ffffff', panel: '#eeeeee', ink: '#101020', accent: '#334499' };
  const local = { ...remote, name: 'МОЯ ТЕМА', accent: '#443377' };
  const extra = { ...remote, id: 'custom-b', name: 'Моя тема (2)' };
  const source = [{ ...remote, unwanted: 'private' }, extra, { ...extra, id: 'custom-c', name: 'Invalid', ink: 'transparent' }];
  a.run('preferences.customThemes = ' + JSON.stringify(source) + '; preferences.theme = "custom-a"');
  b.run('preferences.customThemes = ' + JSON.stringify([local]) + '; preferences.theme = "custom-a"');
  await save();
  assert.deepEqual((await read()).profile.settings.customThemes, [remote, extra]);
  await apply(await preview(), { sections: ['prompts'], chats: [] });
  assert.deepEqual(b.snapshot().preferences.customThemes, [local]);
  await apply(await preview(), { sections: ['settings'], chats: [] });
  const { preferences } = b.snapshot();
  assert.equal(preferences.customThemes.length, 3);
  assert.notEqual(preferences.theme, local.id);
  assert.equal(b.electron.nativeTheme.themeSource, 'light');
  assert.deepEqual(preferences.customThemes, [
    local, { ...remote, name: 'Моя тема (3)', id: preferences.theme }, extra,
  ]);
  await apply(await preview(), { sections: ['settings'], chats: [] });
  const stored = await readHistory(target);
  assert.equal(stored.preferences.theme, preferences.theme);
  assert.deepEqual(stored.preferences.customThemes, preferences.customThemes);
});

test('a chat containing only a teleprompter script stays readable in history after JSON transfer', async t => {
  const { a, b, target, preview, apply, read } = await setup(t);
  const { id } = a.run('newSession()');
  const text = 'План встречи\n1. Решения\n2. Сроки';
  await a.action('save-teleprompter', { sessionId: id, text, open: true });
  a.chat().teleprompter.documents = [{ id: 'local-pdf', start: 0, end: text.length }];
  assert.equal(await a.action('export-json', { scope: 'history', ids: [id] }), true);
  assert.deepEqual((await read()).chats[0].teleprompter, { text, open: true });
  await apply(await preview('history'), { includeFiles: false });
  const [chat] = (await readHistory(target)).sessions;
  assert.deepEqual(chat.teleprompter, { text, open: true });
  assert.ok(b.snapshot().sessions.some(session => session.id === chat.id));
});

test('personal notes travel with a chat without attachments or local paths', async t => {
  const { a, file, target, preview, apply, read } = await setup(t);
  const chat = a.run('newSession()');
  const notes = [
    { name: 'Plan', format: 'md', text: '## Decisions' }, { name: 'Next', format: 'txt', text: 'Call' },
    { name: 'Ideas', format: 'rtf', text: 'Hello', styles: [{ start: 0, end: 5, bold: true }] },
    { name: 'Sketch', format: 'canvas', text: '', shapes: [
      { tool: 'ellipse', color: '#3869d4', weight: 4, points: [-10, 2, 140, 80], fill: true },
    ] },
  ];
  chat.noteFiles = notes.map(note => ({ ...note, path: 'private-path' }));
  await a.action('export-json', { scope: 'history', ids: [chat.id] });
  const data = await read();
  assert.deepEqual(data.chats[0].noteFiles, notes);
  await apply(await preview('history'), { includeFiles: false });
  assert.deepEqual((await readHistory(target)).sessions[0].noteFiles, notes);
  data.chats[0].noteFiles[0].format = 'exe';
  await fs.writeFile(file, JSON.stringify(data));
  await assert.rejects(preview('history'), /Invalid Artёmio JSON/);
});

test('canvas screenshots travel through the image table only when files are included', async t => {
  const { a, file, target, preview, apply, read } = await setup(t);
  const chat = a.run('newSession()');
  const image = await a.application.attachments.openNoteImages(chat).put(png);
  const arrow = { tool: 'arrow', color: '#3869d4', weight: 2, points: [1, 2, 12, 14] };
  chat.noteFiles = [{ name: 'Screenshot', format: 'canvas', text: '', shapes: [
    { tool: 'image', image, points: [0, 0, 20, 20] }, arrow,
  ] }];
  await a.action('export-json', { scope: 'history', ids: [chat.id] });
  const data = await read();
  assert.ok(!JSON.stringify(data).includes(image));
  assert.deepEqual(data.images, [png.toString('base64')]);
  const shape = data.chats[0].noteFiles[0].shapes[0];
  assert.equal(shape.image, 0);
  const summary = await preview('history');
  assert.equal(summary.chats[0].files, 1);
  await apply(summary, { includeFiles: false });
  assert.deepEqual((await readHistory(target)).sessions[0].noteFiles[0].shapes, [arrow]);
  await apply(await preview('history'));
  const [restored, line] = (await readHistory(target)).sessions
    .find(chat => chat.noteFiles?.[0].shapes.length === 2).noteFiles[0].shapes;
  assert.notEqual(restored.image, image);
  assert.deepEqual(line, arrow);
  assert.deepEqual(await fs.readFile(path.join(target, 'images', restored.image + '.png')), png);
  shape.image = image;
  await fs.writeFile(file, JSON.stringify(data));
  await assert.rejects(preview('history'), /Invalid Artёmio JSON/);
});

test('profile import enforces the teleprompter length limit and ignores local document references', async t => {
  const { b, file, save, preview, apply, read } = await setup(t);
  await save();
  const data = await read();
  const text = 'a'.repeat(100_000);
  data.chats[0].teleprompter = { text, open: false, documents: [{ id: 'other-pdf', start: 0, end: 1 }] };
  await fs.writeFile(file, JSON.stringify(data));
  await apply(await preview());
  const script = b.run('sessions[0].teleprompter');
  assert.equal(script?.text.length, text.length);
  assert.equal(script.open, false);
  assert.equal(script.documents, undefined);
  data.chats[0].teleprompter.text += 'b';
  await fs.writeFile(file, JSON.stringify(data));
  await assert.rejects(preview(), /Invalid Artёmio JSON/);
});

test('imported speech keeps voice playback separate from personal speech examples', async t => {
  const { a, b, save, preview, apply } = await setup(t);
  a.speak('My own explanation.', { source: 'Me', at: 124 });
  a.speak('Answer from the speakers.', { source: 'Me', at: 125, duringVoicePlayback: true });
  await save();
  await apply(await preview('history'));
  const chat = b.run('sessions[0]');
  assert.deepEqual(speechExamples(chat.transcript, 126), ['My own explanation.']);
});

test('imported legacy notes only send newly transcribed speech on the next update', async t => {
  const { a, b, save, preview, apply } = await setup(t);
  delete a.chat().notesTranscriptKeys;
  a.chat().notesAt = 124;
  a.chat().transcript[0].text = 'Already summarized.';
  a.speak('New decision.', { at: 125 });
  await save();
  await apply(await preview());
  await b.action('session', b.run('sessions[0].id'));
  await b.action('end-session');
  b.complete({ text: 'Updated notes.' });
  await b.run('flush()');
  assert.match(b.calls[0].text, /New decision/);
  assert.doesNotMatch(b.calls[0].text, /Already summarized/);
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

test('branch links use archive positions and only reconnect chats selected together', async t => {
  const { a, target, save, preview, apply, read } = await setup(t);
  const parent = a.chat();
  a.run("newSession().title = 'Unrelated'");
  const child = a.run('newSession()');
  child.title = 'Alternative';
  child.messages = parent.messages.slice();
  child.branch = { sessionId: parent.id, messageIndex: 1, number: 2 };
  await save();
  const data = await read();
  assert.deepEqual(data.chats[0].branch, { parentIndex: 2, messageIndex: 1, number: 2 });
  assert.equal(JSON.stringify(data).includes(parent.id), false);
  assert.equal(JSON.stringify(data).includes(child.id), false);
  await apply(await preview('history'), { chats: [2, 0], includeFiles: false });
  const [copy, origin] = (await readHistory(target)).sessions;
  assert.equal(origin.title, 'Meeting');
  assert.notEqual(origin.id, parent.id);
  assert.deepEqual(copy.branch, { sessionId: origin.id, messageIndex: 1, number: 2 });
  await apply(await preview('history'), { chats: [0] });
  assert.equal((await readHistory(target)).sessions[0].branch, undefined);
  await a.action('export-json', { scope: 'history', ids: [child.id] });
  assert.equal((await read()).chats[0].branch, undefined);
});

test('import rejects invalid branch targets, indices, numbers and cycles before writing history', async t => {
  const { file, target, save, preview, read } = await setup(t);
  await save();
  const data = await read();
  const branch = { parentIndex: 1, messageIndex: 1, number: 1 };
  data.chats.push({ ...data.chats[0], messages: data.chats[0].messages.slice(0, 1) });
  async function reject(invalid) {
    data.chats[0].branch = invalid;
    await fs.writeFile(file, JSON.stringify(data));
    await assert.rejects(preview(), /Invalid Artёmio JSON/);
  }
  await reject(branch);
  data.chats[1].messages = data.chats[0].messages;
  for (const change of [{ parentIndex: 0 }, { parentIndex: 2 }, { messageIndex: -1 }, { number: 0 }, { number: 1.5 }]) {
    await reject({ ...branch, ...change });
  }
  data.chats[1].branch = { ...branch, parentIndex: 0 };
  await reject(branch);
  assert.deepEqual(await fs.readdir(target), []);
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
  const { a, b, target, save, preview, apply } = await setup(t);
  t.mock.method(b.historyStore, 'write', async () => { throw new Error('disk full'); });
  await a.run("knowledgeBase.add('Report', 'Decision to launch', 'team')");
  await save();
  await assert.rejects(apply(await preview()), /Could not save imported/);
  assert.equal(b.run('sessions.length'), 1);
  assert.equal(b.run('preferences.theme'), 'dark');
  assert.equal(b.run('knowledgeBase.list().length'), 0);
  assert.deepEqual(await fs.readdir(path.join(target, 'images')), []);
  const library = new KnowledgeBase(path.join(target, 'knowledge'));
  try {
    assert.equal(await library.load(), 0);
    assert.deepEqual(library.list(), []);
  } finally { await library.close(); }
});

test('rollback removes cached vectors if indexing completes before the imported profile is saved', async t => {
  const { a, b, target, save, preview, apply } = await setup(t);
  await a.run("knowledgeBase.add('Report', 'Staged date.', 'team')");
  await save();
  const { materials } = b.application;
  const directory = path.join(target, 'knowledge', 'semantic');
  const { documents, store } = materials.knowledgeBase;
  const index = new SemanticIndex({ documents, store, directory, onChange() {} });
  materials.state.semanticIndex = index;
  t.after(() => index.close());
  index.embed = async texts => new Float32Array(texts.length * DIMENSIONS).fill(1 / Math.sqrt(DIMENSIONS));
  let stagedId, staged;
  t.mock.method(b.historyStore, 'write', async () => {
    [stagedId] = documents.keys();
    index.refresh();
    await index.indexing;
    staged = await store.vectorKeys();
    throw new Error('disk full');
  });
  await assert.rejects(apply(await preview()), /Could not save imported/);
  assert.ok(staged.has(stagedId));
  assert.equal((await store.vectorKeys()).size, 0);
  assert.equal(documents.size, 0);
  assert.equal(index.status, 'idle');
  assert.deepEqual(await index.search('Staged date.', new Set([stagedId]), false), []);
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
  assert.equal(await a.run('flush()'), true);
  const history = path.join(source, 'history.sqlite');
  a.electron.dialog.showSaveDialog = async () => ({ filePath: history });
  await assert.rejects(save(), /outside/);
  assert.equal((await readHistory(source)).activeId, a.chat().id);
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

test('profile transfer preserves paused files and notes without putting them into always-on context', async t => {
  const { a, b, save, preview, apply } = await setup(t);
  await a.action('save-memory', { profileId:'team', text:'Project uses SQLite.', enabled:false });
  const id = await a.run("knowledgeBase.add('Database.md', 'SQLite guide', 'team')");
  await a.action('set-knowledge-enabled', { id, profileId: 'team', enabled: false });
  assert.equal(await save(), true);
  await apply(await preview());
  const { knowledgeDocuments, contextItems } = b.snapshot();
  const record = knowledgeDocuments.find(item => item.memory);
  const file = knowledgeDocuments.find(item => !item.memory);
  assert.equal(file.name, 'Database.md');
  assert.equal(file.enabled, false);
  assert.equal(file.profileId, record.profileId);
  assert.equal(contextItems.length, 1);
  assert.equal(record.memory, true);
  assert.equal(record.enabled, false);
  assert.notEqual(record.profileId, 'team');
  assert.equal(b.run("knowledgeBase.rank('SQLite').length"), 0);
  assert.equal(await b.action('memory-text', record.id), 'Project uses SQLite.');
  await b.action('set-knowledge-enabled', { id: file.id, profileId: file.profileId, enabled: true });
  assert.deepEqual(b.run("knowledgeBase.search('SQLite').map(item => item.name)"), ['Database.md']);
});

test('mode actions, voice and window settings and follow-up suggestions survive a profile import', async t => {
  const { a, b, target, save, preview, apply } = await setup(t);
  const levels = [];
  b.run('fakeWin').setAlwaysOnTop = level => levels.push(level);
  a.run(`
    modes.find(item => item.id === 'interview').quickActions = [{label:'Tradeoffs',prompt:'List tradeoffs.'}];
    modes.find(item => item.id === 'mine').quickPreset = 'meeting';
    Object.assign(preferences, { processNameMode: 'random', customWindowTitle: 'Team meeting' });
    Object.assign(preferences, { autoSuggestions: false, speakFirstTwo: true, alwaysOnTop: false, interactiveButtons: false });
  `);
  a.chat().messages[1].suggestions = ['What next?'];
  a.chat().messages[1].rawText = 'Log.\n<followups>{"suggestions":["What next?"]}</followups>';
  await save();
  await apply(await preview());
  const stored = await new HistoryStore(target).load({});
  assert.equal(stored.preferences.speakFirstTwo, true);
  assert.equal(stored.preferences.autoSuggestions, false);
  assert.equal(stored.sessions[0].messages[1].rawText, a.chat().messages[1].rawText);
  assert.equal(stored.preferences.interactiveButtons, false);
  assert.equal(stored.preferences.processNameMode, 'random');
  assert.equal(stored.preferences.customWindowTitle, 'Team meeting');
  assert.equal(stored.preferences.alwaysOnTop, false);
  assert.equal(levels.at(-1), false);
  assert.deepEqual(stored.sessions[0].messages[1].suggestions, ['What next?']);
  assert.deepEqual(stored.modes.find(mode => mode.id === 'interview').quickActions, [{ label: 'Tradeoffs', prompt: 'List tradeoffs.' }]);
  assert.equal(stored.modes.find(mode => mode.id === stored.sessions[0].modeId).quickPreset, 'meeting');
});

test('a profile carries original text and folder labels without exporting the local folder identity or restoring absolute paths', async t => {
  const { a, b, file, save, preview, apply, read } = await setup(t);
  const text = 'Limits and series.\n\n'.repeat(100).trimEnd();
  await a.run('knowledgeBase').add('Diary.md', 'Private notes.', 'team', { folderPath:'Vault', folderKey:'vault-id', obsidian:true });
  await a.run('knowledgeBase').add('limits.md', text, 'team', {
    folderPath:'матан/лекции', folderKey:'local-folder-id', fileStamp:'private-stamp', fileIdentity:'private-file-id',
  });
  await save();
  const data = await read();
  const [doc] = data.profile.materials.documents;
  assert.equal(doc.text, text);
  assert.equal(doc.folderPath, 'матан/лекции');
  assert.doesNotMatch(JSON.stringify(data), /local-folder-id|private-stamp|private-file-id|Diary\.md|Private notes|Vault|vault-id/);
  await apply(await preview());
  const [imported] = b.snapshot().knowledgeDocuments;
  assert.equal(imported.folderPath, 'матан/лекции');
  assert.equal((await b.run('knowledgeBase').read(imported.id)).text, text);
  for (const label of ['/absolute/path', 'root/../escape', 'C:\\private', 'C:/private']) {
    doc.folderPath = label;
    await fs.writeFile(file, JSON.stringify(data));
    await assert.rejects(preview(), /Invalid Artёmio JSON/);
  }
});

test('importing the same profile again keeps one global memory and preserves local edits and search preference', async t => {
  const { a, b, save, preview, apply, file, read } = await setup(t);
  await a.action('automatic-memory', {profileId:'global', enabled:true});
  await a.action('save-memory', { profileId:'global', text:'Project uses SQLite.' });
  await save();
  const data = await read();
  assert.doesNotMatch(JSON.stringify(data), /memoryPolicies|automaticMemory/);
  const docsToImport = data.profile.materials.documents;
  docsToImport.push({ ...docsToImport[0], text:'PROJECT uses  SQLite.', enabled:false });
  await fs.writeFile(file, JSON.stringify(data));
  await apply(await preview());
  assert.equal(b.snapshot().knowledgeDocuments.length, 1);
  assert.ok(!b.snapshot().materialProfiles[0].automaticMemory);
  const [{ id }] = b.snapshot().knowledgeDocuments;
  await b.action('save-memory', { id, profileId:'global', name:'My note', text:'Project  uses SQLITE.', enabled:false });
  await apply(await preview());
  const docs = b.snapshot().knowledgeDocuments;
  assert.equal(docs.length, 1);
  assert.equal(docs[0].id, id);
  assert.equal(docs[0].name, 'My note');
  assert.equal(docs[0].enabled, false);
});

test('imported automatic memories keep their origin without enabling collection', async t => {
  const { a, b, save, preview, apply } = await setup(t);
  await a.run('knowledgeBase').add('Budget', 'Budget approved', 'global', { memory: true, automatic: true });
  await save();
  await apply(await preview());
  const [record] = b.snapshot().knowledgeDocuments;
  assert.equal(record.memory, true);
  assert.equal(record.automatic, true);
  assert.ok(!b.snapshot().materialProfiles[0].automaticMemory);
});
