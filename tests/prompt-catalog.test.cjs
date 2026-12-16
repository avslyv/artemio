const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createRequire } = require('node:module');
const { createRegistry, digest, loadCatalog, manifest, prompt, version } = require('../src/prompts/registry.cjs');
const { defaultModes, localizeMode, BASE_INSTRUCTIONS, TRANSCRIBE_INSTRUCTIONS } = require('../src/conversation/mode-presets.cjs');
const { storePrompts } = require('../src/conversation/prompt-profile.cjs');
const { quickReplyPrompts } = require('../src/conversation/answer-actions.cjs');
const { defaultPreferences } = require('../src/main/preferences.cjs');
const { HistoryStore } = require('../src/main/history-store.cjs');
const { changes, syncLocale, translateWithCodex, applyTranslation } = require('../scripts/sync-prompts.cjs');
const { modeName, translator } = require('../src/shared/i18n.js');
const workflow = require('./helpers/workflow-harness.cjs');

async function copyCatalog(t) {
  const temp = await fs.mkdtemp(join(tmpdir(), 'artemio-catalog-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'src', 'prompts');
  await fs.cp(join(__dirname, '../src/prompts'), root, { recursive: true });
  return root;
}

test('All editable presets, global defaults and shortcut templates use current translations', () => {
  const catalog = loadCatalog();
  assert.equal(catalog.version, version);
  assert.deepEqual(changes(catalog, 'ru'), { pending: [], obsolete: [] });
  assert.equal(defaultModes().length, manifest.modes.length);
  for (const mode of defaultModes()) {
    if (mode.id === 'plain') continue;
    assert.equal(localizeMode(mode, 'ru-RU').instructions, prompt('modes/' + mode.id, 'ru'));
    assert.equal(localizeMode(mode, 'en').instructions, mode.instructions);
  }
  assert.equal(quickReplyPrompts('ru').length, 9);
  assert.match(quickReplyPrompts('ru')[0], /Ответь/);
  assert.equal(prompt('system/base', 'fr'), BASE_INSTRUCTIONS);
  assert.throws(() => prompt('system/response-language'), /parameter/);
  assert.throws(() => prompt('../../history'), /Unknown prompt/);
  assert.equal(prompt('system/response-language', 'en', { language: '$&{{appName}}' }), 'Write your reply in $&{{appName}}.');
});

test('An edited Markdown file invalidates only its translation and synchronizes once', async t => {
  const root = await copyCatalog(t);
  const updated = 'Changed meeting instructions.';
  await fs.writeFile(join(root, 'modes/meeting.md'), updated + '\r\n');
  const catalog = loadCatalog(root);
  assert.notEqual(catalog.version, version);
  assert.deepEqual(changes(catalog, 'ru').pending, ['modes/meeting']);
  assert.equal(createRegistry(catalog).prompt('modes/meeting', 'ru'), updated);
  const requests = [];
  const translate = async (entries, locale) => {
    requests.push({ entries, locale });
    return { 'modes/meeting': 'Обновлённая встреча.' };
  };
  assert.deepEqual(await syncLocale(root, 'ru', translate), ['modes/meeting']);
  assert.deepEqual(await syncLocale(root, 'ru', translate), []);
  assert.deepEqual(requests, [{ entries: { 'modes/meeting': updated }, locale: 'ru' }]);
  assert.equal(createRegistry(loadCatalog(root)).prompt('modes/meeting', 'ru'), 'Обновлённая встреча.');
});

test('Translation failure or malformed placeholders leave the original locale file intact', async t => {
  const root = await copyCatalog(t);
  const path = join(root, 'locales/ru.json');
  const before = await fs.readFile(path);
  await fs.writeFile(join(root, 'system/base.md'), 'Updated {{appName}}.');
  await fs.writeFile(join(root, 'system/transcription.md'), 'Read carefully.');
  const valid = { 'system/base': 'Новая версия {{appName}}.', 'system/transcription': 'Читайте внимательно.' };
  for (const result of [null, [], { 'system/base': valid['system/base'] }, { ...valid, unknown: 'Лишнее' },
    { ...valid, 'system/base': 'Без переменной' }, { ...valid, 'system/transcription': 'Read carefully.' }]) {
    await assert.rejects(syncLocale(root, 'ru', async () => result), /Invalid translation/);
    assert.deepEqual(await fs.readFile(path), before);
  }
  await assert.rejects(syncLocale(root, '../history'), /Invalid target/);
  await assert.rejects(syncLocale(root, 'ru', async () => {
    await fs.writeFile(join(root, 'system/base.md'), 'Updated again {{appName}}.');
    return valid;
  }), /changed during translation/);
  assert.deepEqual(await fs.readFile(path), before);
});

test('Codex receives only pending built-ins in an empty directory and disconnects on failure', async t => {
  const root = await copyCatalog(t);
  const path = join(root, 'locales/ru.json');
  const before = await fs.readFile(path);
  const entries = { 'system/base': 'Updated {{appName}}.', 'modes/coding': 'New coding prompt.' };
  for (const [id, text] of Object.entries(entries)) await fs.writeFile(join(root, id + '.md'), text);
  const result = { 'system/base': 'Новая версия {{appName}}.', 'modes/coding': 'Новая задача.' };
  let cwd, response;
  let disconnected = 0;
  let requests = 0;
  const translate = (batch, locale) => translateWithCodex(batch, locale, dir => ({
    async connect() {
      cwd = dir;
      assert.deepEqual(await fs.readdir(cwd), []);
      if (!response) throw new Error('offline');
      this.defaultModel = 'configured-model';
    },
    async generateText(request) {
      requests++;
      assert.equal(request.model, 'configured-model');
      assert.match(request.instructions, /Russian/);
      assert.deepEqual(JSON.parse(request.text), entries);
      return response;
    },
    disconnect() { disconnected++; },
  }));
  await assert.rejects(syncLocale(root, 'ru', translate), /offline.*prompts:apply/);
  await assert.rejects(fs.stat(cwd), { code: 'ENOENT' });
  response = 'incomplete';
  await assert.rejects(syncLocale(root, 'ru', translate), /valid translation JSON/);
  await assert.rejects(fs.stat(cwd), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(path), before);
  response = JSON.stringify(result);
  assert.deepEqual(await syncLocale(root, 'ru', translate), Object.keys(entries));
  assert.deepEqual(await syncLocale(root, 'ru', translate), []);
  assert.equal(requests, 2);
  assert.equal(disconnected, 3);
  await assert.rejects(fs.stat(cwd), { code: 'ENOENT' });
  assert.equal(loadCatalog(root).translations.get('ru')['system/base'].text, result['system/base']);
});

test('Manual translation updates only the selected entry and validates its placeholders offline', async t => {
  const root = await copyCatalog(t);
  const file = join(root, 'translation.md');
  const original = loadCatalog(root).translations.get('ru');
  await fs.writeFile(join(root, 'system/base.md'), 'New {{appName}}.');
  await fs.writeFile(join(root, 'modes/coding.md'), 'New coding prompt.');
  await fs.writeFile(file, 'Без параметра');
  await assert.rejects(applyTranslation(root, 'ru', 'system/base', file), /Invalid translation/);
  await assert.rejects(applyTranslation(root, 'ru', '../history', file), /Unknown/);
  await assert.rejects(applyTranslation(root, '../history', 'system/base', file), /Invalid target/);
  assert.deepEqual(loadCatalog(root).translations.get('ru'), original);
  await fs.writeFile(file, 'Новое {{appName}}.\r\nВторая строка.\r\n');
  assert.deepEqual(await applyTranslation(root, 'ru', 'system/base', file), ['system/base']);
  const catalog = loadCatalog(root);
  assert.deepEqual(changes(catalog, 'ru').pending, ['modes/coding']);
  assert.deepEqual(catalog.translations.get('ru'), {
    ...original, 'system/base': { sourceHash: catalog.sources.get('system/base').sourceHash,
      text: 'Новое {{appName}}.\nВторая строка.' },
  });
});

test('Checking a current locale or pruning obsolete keys needs no translation client', async t => {
  const root = await copyCatalog(t);
  const file = join(root, 'locales/ru.json');
  const original = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, JSON.stringify({ ...JSON.parse(original), obsolete: {} }));
  const unexpected = () => assert.fail('Unexpected translation request');
  assert.deepEqual(await syncLocale(root, 'ru', unexpected), ['obsolete']);
  assert.deepEqual(await syncLocale(root, 'ru', unexpected), []);
  assert.equal(await fs.readFile(file, 'utf8'), original);
});

test('Stored presets contain only edits, with custom modes, blank overrides and shortcuts preserved', async () => {
  const before = {
    modes: [...defaultModes(), { id: 'my-id', name: 'Своя роль', instructions: 'Мой текст', notesTemplate: 'Мои заметки' }],
    preferences: { ...defaultPreferences(), uiLocale: 'ru', quickReplies: ['Свой ответ'], baseInstructions: 'My base' },
  };
  const coding = before.modes.find(mode => mode.id === 'coding');
  coding.instructions = '';
  let content = JSON.stringify(before);
  const store = new HistoryStore('/fixture', {
    readFile: async () => content,
    writeFile: async (_, text) => { content = text; },
    rename: async () => {},
  });
  const first = await store.load({});
  assert.equal(content, JSON.stringify(before));
  await store.write(first);
  const raw = JSON.parse(content);
  assert.equal(raw.promptProfile.catalogVersion, version);
  assert.deepEqual(raw.promptProfile.shared, { baseInstructions: 'My base' });
  assert.equal(Object.hasOwn(raw.preferences, 'transcribeInstructions'), false);
  assert.deepEqual(raw.modes.find(m => m.id === 'coding').overrides, { instructions: '' });
  assert.deepEqual(raw.modes[0].overrides, {});
  assert.equal(Object.hasOwn(raw.modes[0], 'instructions'), false);
  const next = await store.load({});
  assert.deepEqual(next.modes, first.modes);
  assert.equal(next.preferences.baseInstructions, 'My base');
  assert.equal(next.preferences.transcribeInstructions, TRANSCRIBE_INSTRUCTIONS);
  assert.equal(next.preferences.quickReplies[0], 'Свой ответ');
  assert.equal(next.modes.at(-1).instructions, 'Мой текст');
  assert.equal(next.modes.at(-1).notesTemplate, 'Мои заметки');
});

async function copyPromptModules(t) {
  const root = await copyCatalog(t);
  const project = join(root, '../..');
  for (const file of ['package.json', 'src/shared/branding.cjs', 'src/shared/i18n.js', 'src/shared/locales.js',
    'src/conversation/mode-presets.cjs', 'src/conversation/prompt-profile.cjs']) {
    await fs.cp(join(__dirname, '..', file), join(project, file));
  }
  return { root, load: createRequire(join(project, 'package.json')) };
}

test('Interview upgrades replace the shipped default while retaining user edits', async t => {
  const { root, load } = await copyPromptModules(t);
  const legacy = load('./src/prompts/legacy-defaults.json');
  const hashes = legacy['modes/interview'];
  assert.ok(hashes.includes('1ec2e7ff74e590f2edc6e3c540933248c9927b58d83b9c534c73652335dfbdaa'));
  assert.ok(hashes.includes('d2543018ad0f7557feb7c4cc76a19d42e2ae4df749c33c515ec736f46b559322'));

  // Exercise an upgrade with two generations of presets in a private catalog.
  const original = 'Interview instructions v1';
  const previous = 'Interview instructions v2';
  hashes.push(digest(original), digest(previous));
  await fs.writeFile(join(root, 'modes/interview.md'), 'Updated interview instructions');
  const { upgradeModes } = load('./src/conversation/mode-presets.cjs');
  const context = 'My real background';
  const files = [{ text: 'My experience', name: 'resume.txt' }];
  const custom = { instructions: 'My custom instructions', id: 'coding' };
  const extended = previous + ' My evidence.';
  for (const instructions of [original, previous, extended]) {
    const saved = [{ id: 'interview', instructions, context, files }, custom];
    const [interview, coding] = upgradeModes(saved);
    assert.equal(interview.instructions, instructions === extended ? extended : 'Updated interview instructions');
    assert.equal(interview.context, context);
    assert.deepEqual(interview.files, files);
    assert.equal(coding.instructions, 'My custom instructions');
  }
});

test('Following a real catalog change, only untouched fields inherit new texts, even on a text collision', async t => {
  const { root, load } = await copyPromptModules(t);
  const legacy = load('./src/prompts/legacy-defaults.json');
  legacy['modes/general'].push(digest(prompt('modes/general')));
  legacy['system/notes'].push(digest(prompt('system/notes')));
  const modes = defaultModes();
  modes.find(m => m.id === 'meeting').instructions = 'My wording';
  const stored = storePrompts({ modes, preferences: defaultPreferences() });
  await fs.writeFile(join(root, 'modes/general.md'), 'New general prompt');
  await fs.writeFile(join(root, 'modes/meeting.md'), 'My wording');
  await fs.writeFile(join(root, 'system/notes.md'), 'Changed notes');
  await syncLocale(root, 'ru', async entries =>
    Object.fromEntries(Object.entries(entries).map(([id, text]) => [id, 'Перевод ' + text])));
  const api = load('./src/conversation/prompt-profile.cjs');
  const next = load('./src/conversation/mode-presets.cjs');
  for (const history of [stored, { modes }]) {
    const restored = api.restorePrompts(history, {});
    assert.equal(restored[0].instructions, 'New general prompt');
    assert.equal(restored[1].notesTemplate, 'Changed notes');
  }
  const restored = api.restorePrompts(stored, {});
  assert.equal(next.localizeMode(restored[1], 'ru').instructions, 'My wording');
  assert.equal(next.localizeMode(restored[1], 'ru').notesTemplate, 'Перевод Changed notes');
  assert.deepEqual(api.storePrompts({ modes: restored }).modes[1].overrides, { instructions: 'My wording' });
});

test('The real editor round-trips explicit edits, reset and detached copies between locales', async () => {
  const h = workflow();
  const act = (name, value) => h.run('action(' + JSON.stringify(name) + ',' + JSON.stringify(value) + ')');
  const raw = () => storePrompts({ modes: h.run('modes'), preferences: h.run('preferences') });
  const ru = await act('ui-locale', 'ru');
  const visible = ru.modes.find(m => m.id === 'coding');
  await act('save-mode', { ...visible, name: modeName(translator('ru'), visible) });
  assert.deepEqual(raw().modes.find(m => m.id === 'coding').overrides, {});
  const english = defaultModes().find(mode => mode.id === 'coding');
  await act('save-mode', { id: 'coding', instructions: english.instructions });
  await act('preferences', { baseInstructions: BASE_INSTRUCTIONS, transcribeInstructions: 'Пользовательский текст' });
  await act('preferences', { language: 'English' });
  assert.equal(h.run('snapshot()').preferences.baseInstructions, BASE_INSTRUCTIONS);
  assert.equal(h.run('snapshot()').modes.find(m => m.id === 'coding').instructions, english.instructions);
  const copy = await act('duplicate-mode', { id: 'coding' });
  const reset = await act('reset-mode', 'coding');
  assert.deepEqual(raw().modes.find(m => m.id === 'coding').overrides, {});
  assert.equal(reset.modes.find(m => m.id === 'coding').instructions, visible.instructions);
  assert.equal(reset.modes.find(m => m.id === copy.createdModeId).instructions, english.instructions);
  await act('preferences', { baseInstructions: '', transcribeInstructions: ' ' });
  assert.deepEqual(raw().promptProfile.shared, {});
  assert.equal(h.run('snapshot()').preferences.baseInstructions, ru.preferences.baseInstructions);
});

test('An unknown future profile is left intact even if the application attempts a later save', async () => {
  const store = new HistoryStore('/fixture', {
    readFile: async () => JSON.stringify({ promptProfile: { version: 999 } }),
    writeFile: async () => assert.fail('newer data would be replaced'),
  });
  await assert.rejects(store.load({}), /Unsupported prompt profile/);
  await assert.rejects(store.write({ modes: [] }), /Unsupported prompt profile/);
});

test('User-created modes retain their own text while untouched custom labels and notes follow the UI', async () => {
  const h = workflow();
  const created = await h.run("action('new-mode')");
  const id = created.modeId;
  await h.run("action('save-mode', {id:modeId, instructions:'My own prompt'})");
  const saved = storePrompts({ modes: h.run('modes') });
  const store = new HistoryStore('/fixture', { readFile: async () => JSON.stringify(saved) });
  const mode = (await store.load({})).modes.find(item => item.id === id);
  assert.equal(localizeMode(mode, 'ru').instructions, 'My own prompt');
  assert.equal(localizeMode(mode, 'ru').notesTemplate, prompt('system/custom-notes', 'ru'));
  assert.equal(mode.name, 'Custom mode');
});
