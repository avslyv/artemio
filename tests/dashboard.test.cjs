const scenario = require('./helpers/app-scenario.cjs');
const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const {parseHTML}=require('linkedom');
const harness=require('./helpers/workflow-harness.cjs');

function dashboard() {
  const panel = require.resolve('../src/renderer/dashboard/index.html');
  const { window, document } = parseHTML(fs.readFileSync(panel, 'utf8'));
  const actions = [];
  let navigate;
  window.confirm = () => true;
  window.artemio = {
    onNavigate(fn) { navigate = fn; },
    onState() {}, onShortcutModifiers() {}, snapshot: async () => ({}),
    async action(name, value) {
      actions.push({ name, value });
      const result = name === 'search-history' ? await h.run(`action('search-history', ${JSON.stringify(value)})`)
        : name === 'sources' ? { microphones: [], voiceOutputs: [], browsers: [] }
        : name === 'context-text' ? 'Saved text' : undefined;
      return { value: result, ok: true };
    },
  };
  const context = vm.createContext({
    window, document, console, setTimeout, clearTimeout,
    ArtemioAnswerVoice: require('../src/shared/answer-voice.js'),
    ArtemioI18n: require('../src/shared/i18n.js'),
  });
  const scripts = ['../shared/controls', '../shared/file-icon-theme', '../shared/file-icons', 'transfer-view', 'history-view', 'mode-editor', 'materials-view', 'dashboard'];
  for (const script of scripts) {
    const filename = require.resolve('../src/renderer/dashboard/' + script + '.js');
    new vm.Script(fs.readFileSync(filename, 'utf8'), { filename }).runInContext(context);
  }
  const h = harness();
  const fixture = h.snapshot;
  const draw = new vm.Script('render(fixture)');
  function render(snapshot) {
    context.fixture = snapshot;
    draw.runInContext(context);
  }
  return { h, fixture, render, document, window, navigate, actions, context };
}

// LinkeDOM lacks a setter for select.value.
function choose(element, value) {
  Object.defineProperty(element, 'value', { value, configurable: true });
}

function last({ actions }) {
  // Serialize the payload as the IPC boundary would, dropping undefined fields.
  return JSON.parse(JSON.stringify(actions.at(-1)));
}

test('shortcut settings and dashboard help display the current platform keys', () => {
 const d = dashboard();
 const s = d.fixture();
 const shortcut = name => d.document.querySelector(`[data-shortcut="${name}"] span`).textContent;
 for (const { windows, linux, primary, alt, meta } of [
  { windows: false, linux: false, primary: 'Cmd', alt: 'Option', meta: 'Cmd' },
  { windows: true, linux: false, primary: 'Ctrl', alt: 'Alt', meta: 'Win' },
  { windows: false, linux: true, primary: 'Ctrl', alt: 'Alt', meta: 'Super' },
 ]) {
  s.preferences.shortcuts.listen = 'Ctrl+Alt+L';
  s.preferences.shortcuts.visibility = 'Super+K';
  d.render({ ...s, windows, linux });
  assert.equal(shortcut('findChat'), `${primary}+F`);
  assert.equal(shortcut('listen'), `Ctrl+${alt}+L`);
  assert.equal(shortcut('visibility'), `${meta}+K`);
  assert.ok(d.document.getElementById('dashboard-return').textContent.includes(`${primary}+,`));
 }
 const hideWindowsLabel = d.document.getElementById('shortcut-hideWindows-label');
 d.render({ ...s, preferences: { ...s.preferences, uiLocale: 'ru' } });
 assert.equal(hideWindowsLabel.textContent, 'Скрыть/показать все окна');
 d.render({ ...s, preferences: { ...s.preferences, uiLocale: 'en' } });
 assert.equal(hideWindowsLabel.textContent, 'Hide / show all windows');
});

test('dashboard help only suggests the macOS menu-bar icon while it is available', () => {
  const d = dashboard();
  const s = d.fixture();
  const hint = d.document.getElementById('dashboard-return');
  s.preferences.contentProtection = true;
  d.render(s);
  assert.doesNotMatch(hint.textContent, /menu-bar icon/);
  assert.match(hint.textContent, /Cmd\+,/);
  d.render({ ...s, windows: true });
  assert.match(hint.textContent, /system tray icon/);
  s.preferences.contentProtection = false;
  d.render(s);
  assert.match(hint.textContent, /menu-bar icon/);
});

test('direct API settings accept a model ID and key without exposing external chat or profile controls', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.selectedProvider = 'custom';
  s.apiConnection = { baseURL: 'http://localhost:8000/v1', manualModel: '', hasKey: true };
  d.render(s);
  const $ = id => d.document.getElementById(id);
  assert.equal($('provider-chats').hidden, true);
  assert.equal($('account-codex-profiles').hidden, true);
  assert.equal($('account-claude-profiles').hidden, true);
  assert.equal($('api-connection-form').hidden, false);
  assert.equal($('api-key').value, '');
  assert.ok(Array.from($('provider').options).some(option => option.value === 'anthropic'));

  $('api-model-id').value = 'vision';
  $('api-key').value = 'fixture-key';
  d.render(s);
  assert.equal($('api-model-id').value, 'vision');
  await $('api-connection-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(last(d), { name: 'configure-api', value: {
    provider: 'custom', baseURL: 'http://localhost:8000/v1', apiKey: 'fixture-key', manualModel: 'vision',
  } });
  assert.equal($('api-key').value, '');
  await $('remove-api-key').onclick();
  assert.deepEqual(last(d), { name: 'configure-api', value: { provider: 'custom', removeKey: true } });
});

test('continue project chat with a direct provider opens matching local conversations', async () => {
  const d = dashboard();
  d.h.run(`materialProfiles.push({id:'alpha',name:'Alpha'});
    active().title='Other project';
    Object.assign(newSession(), {id:'local',title:'Saved draft',materialProfileId:'alpha'});activeId='local'`);
  const s = d.fixture();
  s.selectedProvider = 'custom';
  s.apiConnection = {baseURL:'http://localhost:8000/v1',hasKey:true};
  d.render(s);
  await d.document.getElementById('project-chat').onclick();
  assert.equal(d.document.getElementById('page-history').hidden, false);
  assert.deepEqual(Array.from(d.document.querySelectorAll('#history-list [data-session]'), row => row.dataset.session), ['local']);
});

test('Home lists configured connections while settings show both Antigravity profiles and Gemini API', async () => {
  const d = dashboard();
  const s = { ...d.fixture(), configuredProviderIds: ['ollama'], selectedProvider: 'antigravity', connected: false, accountSignInRequired: true };
  const $ = id => d.document.getElementById(id);
  d.render(s);
  assert.deepEqual(Array.from($('start-provider').options, option => option.value), ['', 'ollama']);
  assert.equal($('provider').options.length, 10);
  assert.equal($('account-antigravity-profiles').hidden, false);
  assert.equal($('antigravity-login').hidden, false);
  assert.equal($('provider-chats').hidden, false);
  assert.equal($('use-provider-chat').disabled, true);
  assert.equal($('api-connection-form').hidden, true);
  await $('antigravity-login').onclick();
  assert.equal(last(d).name, 'antigravity-login');

  d.render({ ...s, selectedProvider: 'gemini', apiConnection: { baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai' },
    preferences: { ...s.preferences, uiLocale: 'ru' } });
  assert.equal($('account-antigravity-profiles').hidden, true);
  assert.equal($('api-connection-form').hidden, false);
  assert.equal($('api-key-label').textContent, 'Ключ API');
  assert.equal($('provider').querySelector('[value="openai"]').textContent, 'OpenAI API');
  assert.equal($('provider').querySelector('[value="custom"]').textContent, 'Свой API-сервер');
});

test('setup starts with permissions and submits the selected service in the second step', async () => {
  const d = dashboard(), s = d.fixture();
  const by = id => d.document.getElementById(id);
  d.render({ ...s, permissionsOnboarding: true, permissions: { microphone: 'granted', screen: 'granted' } });
  assert.deepEqual(Array.from(by('setup-steps').children, step => step.textContent), ['1. Permissions', '2. Connection']);
  assert.equal(by('setup-permissions').hidden, false);
  assert.equal(by('permissions-next').textContent, 'Next');
  assert.equal(by('finish-permissions').textContent, 'Skip');
  assert.equal(by('setup-access').getAttribute('aria-current'), 'step');
  by('permissions-next').onclick();
  assert.equal(by('setup-permissions').hidden, true);
  assert.equal(by('setup-provider').hidden, false);
  assert.equal(by('setup-connection').getAttribute('aria-current'), 'step');
  assert.equal(by('page-permissions').getAttribute('aria-labelledby'), 'setup-provider-title');
  by('setup-access').onclick();
  assert.equal(by('setup-permissions').hidden, false);
  assert.equal(by('setup-provider').hidden, true);
  assert.equal(by('page-permissions').getAttribute('aria-labelledby'), 'permissions-title');
  by('setup-connection').onclick();
  assert.equal(d.actions.length, 0);
  choose(by('setup-model'), 'ollama');
  await by('setup-complete').onclick();
  assert.deepEqual(last(d), { name: 'finish-permissions-onboarding', value: 'ollama' });
});

test('first run opens localized permissions and can continue to Home with access still blocked', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  s.permissionsOnboarding = true;
  s.permissions = { microphone: 'not-determined', screen: 'denied' };
  d.render(s);
  const $ = id => d.document.getElementById(id);
  assert.equal($('dashboard-sidebar').hidden, true);
  assert.equal($('page-permissions').hidden, false);
  assert.equal($('page-start').hidden, true);
  assert.equal($('setup-access').textContent, '1. Разрешения');
  assert.equal($('setup-connection').textContent, '2. Подключение');
  assert.equal($('permissions-title').textContent, 'Разрешения');
  assert.equal($('microphone-permission').textContent, 'Разрешить');
  assert.equal($('permissions-next').textContent, 'Далее');
  assert.equal($('finish-permissions').textContent, 'Пропустить');
  await $('microphone-permission').onclick();
  assert.deepEqual(last(d), { name: 'microphone-permission' });

  d.window.artemio.action = async name => {
    assert.equal(name, 'finish-permissions-onboarding');
    return { ok: true, value: { ...s, permissionsOnboarding: false } };
  };
  await $('finish-permissions').onclick();
  assert.equal($('dashboard-sidebar').hidden, false);
  assert.equal($('page-start').hidden, false);
  assert.equal($('start-title').textContent, 'Главная');
  assert.equal(d.document.querySelector('[data-page="start"]').textContent, 'Главная');
  assert.equal($('page-permissions').hidden, true);
});

test('returning users can review permissions in Settings and go back without restarting setup', () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.render({ ...d.fixture(), permissions: { microphone: 'denied', screen: 'denied' } });
  assert.equal($('start-title').textContent, 'Home');
  d.navigate('settings');
  d.document.querySelector('[data-goto="permissions"]').dispatchEvent(new d.window.Event('click', { bubbles: true }));
  assert.equal($('page-permissions').hidden, false);
  assert.equal($('setup-steps').hidden, true);
  assert.equal($('permissions-onboarding-actions').hidden, true);
  assert.equal($('permissions-settings-actions').hidden, false);
  const actions = $('permissions-settings-actions').querySelectorAll('button');
  assert.deepEqual(Array.from(actions, button => button.textContent), ['Back to settings']);
  actions[0].dispatchEvent(new d.window.Event('click', { bubbles: true }));
  assert.equal($('page-settings').hidden, false);
  assert.equal($('page-permissions').hidden, true);
});

test('history resumes local chats, opens provider sessions and selects only matching chats in edit mode', async () => {
 const d=dashboard();
 d.h.run(`preferences.uiLocale='ru';
   Object.assign(active(), {id:'three',title:'Архив'});
   Object.assign(newSession(), {id:'two',title:'Заметки',notes:'ссылка на проект'});
   Object.assign(newSession(), {id:'one',title:'Проект'});
   activeId='one';`);
 const s=d.fixture();
 s.sessions[0].externalProviders=['codex','claude'];
 d.render(s);
 const list=d.document.getElementById('history-list');
 await list.onclick({target:list.querySelector('[data-session="two"] .history-copy')});
 assert.deepEqual(JSON.parse(JSON.stringify(d.actions.slice(-2))), [
   {name:'session',value:'two'}, {name:'start'},
 ]);
 const external=list.querySelector('[data-provider="claude"]');
 assert.equal(external.textContent,'Открыть в Claude Code');
 await list.onclick({target:external});
 assert.deepEqual(last(d),{name:'open-history-chat',value:{id:'one',provider:'claude'}});
 d.document.getElementById('history-edit').onclick();
 const search=d.document.getElementById('history-search');
 search.value='проект';await search.oninput();
 d.document.getElementById('history-select-all').onclick();
 assert.equal(list.querySelectorAll('input').length,2);
 assert.equal(d.document.getElementById('history-selected').textContent,'Выбрано 2');
 await d.document.getElementById('history-delete').onclick();
 assert.deepEqual(last(d),{name:'delete-history',value:['one','two']});
});

test('history hides redundant filters and searches messages, transcripts and notes with one profile', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const ids = () => Array.from($('history-list').querySelectorAll('[data-session]'), row => row.dataset.session);
  d.h.run(`preferences.uiLocale='ru';
    Object.assign(active(), {id:'text',title:'План',listenedMs:10,messages:[{role:'user',text:'Atlas'}]})`);
  d.render(d.fixture());
  const filter = $('history-with-transcript-or-notes');
  assert.equal($('history-profile').parentElement.hidden, true);
  assert.equal(filter.parentElement.hidden, true);
  d.h.run(`Object.assign(newSession(), {id:'notes',notes:'план Atlas'});
    Object.assign(newSession(), {id:'speech',transcript:[{id:'line',text:'план Atlas'}]})`);
  d.render(d.fixture());
  assert.equal(filter.parentElement.hidden, false);
  assert.equal(filter.parentElement.textContent, 'Только чаты с расшифровкой или заметками');
  $('history-search').value = 'план atlas';
  await $('history-search').oninput();
  assert.deepEqual(ids(), ['speech', 'notes', 'text']);
  filter.checked = true;
  filter.onchange();
  assert.deepEqual(ids(), ['speech', 'notes']);
  await $('history-list').onclick({target:$('history-list').querySelector('[data-session="notes"]')});
  assert.deepEqual(last(d), {name:'start',value:{notes:true}});
  filter.checked = false;
  filter.onchange();
  assert.deepEqual(ids(), ['speech', 'notes', 'text']);
});

test('history lists each context profile once and filters its text chats independently of transcripts', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const ids = () => Array.from($('history-list').querySelectorAll('[data-session]'), row => row.dataset.session);
  d.h.run(`preferences.uiLocale='ru';
    materialProfiles.push({id:'alpha',name:'Альфа'});
    Object.assign(active(), {id:'other',title:'План',notes:'май'});
    Object.assign(newSession(), {id:'text',title:'План',materialProfileId:'alpha'});
    Object.assign(newSession(), {id:'notes',title:'План',notes:'июнь',materialProfileId:'alpha'})`);
  d.render(d.fixture());
  const profile = $('history-profile');
  assert.equal(profile.parentElement.hidden, false);
  assert.equal(profile.parentElement.querySelector('span').textContent, 'Профиль контекста');
  assert.deepEqual(Array.from(profile.options, option => option.textContent), ['Все профили', 'Глобальный', 'Альфа']);
  $('history-search').value = 'план';
  await $('history-search').oninput();
  assert.deepEqual(ids(), ['notes', 'text', 'other']);
  choose(profile, 'alpha');
  await profile.onchange();
  assert.deepEqual(ids(), ['notes', 'text']);
  const filter = $('history-with-transcript-or-notes');
  filter.checked = true;
  filter.onchange();
  assert.deepEqual(ids(), ['notes']);
  choose(profile, '');
  await profile.onchange();
  assert.deepEqual(ids(), ['notes', 'other']);
  choose(profile, 'global');
  await profile.onchange();
  assert.deepEqual(ids(), ['other']);
  $('history-search').value = '';
  await $('history-search').oninput();
  d.h.run('materialProfiles.length=0');
  d.render(d.fixture());
  assert.equal(profile.parentElement.hidden, true);
  assert.deepEqual(ids(), ['notes', 'other']);
});

test('history search isolates profiles, escapes snippets and navigates to the matching utterance', async () => {
  const d = dashboard();
  d.h.run(`materialProfiles.push({id:'alpha',name:'Alpha'});
    active().transcript.push({text:'ёж atlas',id:'other',at:10});
    Object.assign(newSession(), {id:'meeting',materialProfileId:'alpha', notes:'релиз',
      transcript:[{id:'speech',text:'Ёж <img> Atlas',at:15}]})`);
  d.render(d.fixture());
  const $ = id => d.document.getElementById(id);
  choose($('history-profile'), 'alpha');
  await $('history-profile').onchange();
  $('history-search').value = 'еж atlas релиз';
  await $('history-search').oninput();
  const list = $('history-list');
  assert.equal(list.querySelectorAll('[data-session]').length, 1);
  assert.match(list.textContent, /Ёж <img> Atlas/);
  assert.equal(list.querySelector('img'), null);
  await list.onclick({target:list.querySelector('.meeting-hit')});
  assert.deepEqual(last(d), {name:'start',value:{transcriptEntry:'speech'}});
});

test('reasoning effort can be selected while using the linked Codex chat model', async () => {
 const d = dashboard();
 const id = '019ac17c-1234-7000-8000-0123456789ab';
 d.h.codex.readCodexThread = async () => ({ id, title: 'Linked chat', model: 'fixture' });
 await d.h.run(`action('use-codex-chat', '${id}')`);
 d.render(d.fixture());

 const model = d.document.getElementById('answer-model');
 const effort = d.document.getElementById('answer-effort');
 assert.equal(model.options[0].textContent, 'Use Codex chat settings');
 assert.equal(effort.disabled, false);
 assert.deepEqual(Array.from(effort.options, option => option.getAttribute('value')), ['', 'low', 'high']);
 choose(effort, 'high');
 await effort.onchange();
 assert.deepEqual(last(d), { name: 'answer-model', value: { effort: 'high' } });
});

function materialsView(contextItems = []) {
  const view = dashboard();
  const state = view.fixture();
  const byId = id => view.document.getElementById(id);
  const render = () => view.render(state);
  state.contextItems = contextItems;
  state.contextChars = contextItems.reduce((sum, item) => sum + (item.enabled ? item.chars : 0), 0);
  render();
  return { view, state, byId, render };
}

test('Home lists context with checkboxes and starts or continues Artёmio', async () => {
  const { view, state, render, byId } = materialsView([
    { kind: 'file', path: '/cv.pdf', name: 'resume.pdf', enabled: true, id: 'cv', chars: 4200 },
    { kind: 'text', chars: 900, name: 'Exegy posting', enabled: false, id: 'job' },
  ]);
  const inputs = byId('start-context').querySelectorAll('[data-toggle]');
  assert.deepEqual(Array.from(inputs, input => input.hasAttribute('checked')), [true, false]);
  const start = byId('start');
  const fresh = byId('start-new');
  assert.equal(fresh.hidden, true);
  assert.equal(start.textContent, 'New meeting');
  inputs[1].checked = true;
  inputs[1].dispatchEvent(new view.window.Event('change', { bubbles: true }));
  assert.deepEqual(last(view), { value: { enabled: true, id: 'job' }, name: 'update-context' });
  await start.onclick();
  assert.deepEqual(last(view), { name: 'start' });
  state.session.messages = [{ text: 'Hi', role: 'user' }];
  render();
  assert.equal(start.textContent, 'Continue current chat');
  assert.equal(fresh.hidden, false);
  assert.equal(fresh.nextElementSibling, byId('project-chat'));
  assert.ok(start.classList.contains('secondary'));
  await fresh.onclick();
  assert.deepEqual(last(view), { value: { newChat: true }, name: 'start' });
});

test('empty context and knowledge base show the available additions in both interface languages', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  for (const [locale, addContext, addFiles, pasteText, addKnowledge, emptyKnowledge] of [
    ['ru', 'Добавить файлы или текст', 'Добавить файлы в контекст…', 'Вставить текст…', 'Добавить файлы в базу знаний…', 'В базе знаний пока нет файлов.'],
    ['en', 'Add files or text', 'Add files to user context…', 'Paste text…', 'Add files to the knowledge base…', 'No files in the knowledge base yet.'],
  ]) {
    state.preferences.uiLocale = locale;
    d.render(state);
    d.document.querySelector('[data-page="start"]').click();
    const add = $('start-context').querySelector('button');
    assert.equal(add.textContent, addContext);
    add.click();
    assert.equal($('page-materials').hidden, false);
    assert.equal($('add-text').textContent, pasteText);
    assert.equal($('knowledge-list').textContent, emptyKnowledge);
    for (const [button, label, list, action] of [
      ['add-files', addFiles, 'context-list', 'add-context-files'],
      ['add-knowledge-files', addKnowledge, 'knowledge-list', 'add-knowledge-files'],
    ]) {
      const section = $(list).closest('section');
      assert.equal($(button).textContent, label);
      assert.ok(section.contains($(button)));
      const hint = $($(button).getAttribute('aria-describedby'));
      assert.ok(section.contains(hint) && hint.textContent.trim());
      await $(button).onclick();
      assert.deepEqual(last(d), { name: action, value: 'global' });
    }
  }
});

test('The context editor handles both creation and revision of pasted text', async () => {
  const { view, byId } = materialsView([
    { name: 'Projects', id: 'notes', chars: 10, enabled: true, kind: 'text' },
  ]);
  const editor = byId('text-editor');
  const save = byId('text-save');
  const item = { text: 'Low-latency C++', name: 'Exegy posting', profileId: 'global' };
  await byId('add-text').onclick();
  assert.equal(editor.hidden, false);
  byId('text-name').value = item.name;
  byId('text-body').value = item.text;
  await save.onclick();
  assert.deepEqual(last(view), { value: item, name: 'add-context-text' });
  assert.equal(editor.hidden, true);
  const target = view.document.querySelector('[data-edit="notes"]');
  await byId('context-list').onclick({ target });
  assert.equal(byId('text-body').value, 'Saved text');
  await save.onclick();
  const update = view.actions.at(-1);
  assert.deepEqual([update.name, update.value.id], ['update-context', 'notes']);
});

test('Materials creates, renames and deletes a profile independently of the chat selection', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.h.run("contextItems=[{id:'global-note',kind:'text',name:'Global note',text:'Always here',chars:11,enabled:true}];");
  d.window.artemio.action = async (name, value) => ({ ok: true, value: await d.h.run(
    `action(${JSON.stringify(name)}, ${JSON.stringify(value)})`,
  ) });
  d.render(d.fixture());
  d.document.querySelector('[data-page="materials"]').click();
  assert.equal($('delete-material-profile').hidden, true);
  assert.ok(d.document.querySelector('#page-materials #context-list'));
  assert.ok(d.document.querySelector('#page-materials #knowledge-list'));
  $('new-material-profile').click();
  $('material-profile-name').value = 'Interview';
  await $('material-profile-editor').onsubmit({ preventDefault() {} });
  const profile = d.fixture().materialProfiles.find(item => item.name === 'Interview');
  assert.equal($('materials-select').querySelector(`[value="${profile.id}"]`).textContent, 'Interview');
  assert.equal(d.fixture().materialProfileId, 'global');
  assert.doesNotMatch($('context-list').textContent, /Global note/);

  $('add-text').click();
  $('text-name').value = 'Résumé';
  $('text-body').value = 'My interview background';
  await $('text-save').onclick();
  d.render(d.fixture());
  assert.match($('context-list').textContent, /Résumé/);
  assert.match($('start-context').textContent, /Global note/);
  assert.doesNotMatch($('start-context').textContent, /Résumé/);

  $('rename-material-profile').click();
  $('material-profile-name').value = 'Technical interview';
  await $('material-profile-editor').onsubmit({ preventDefault() {} });
  assert.equal($('materials-select').querySelector(`[value="${profile.id}"]`).textContent, 'Technical interview');

  assert.equal($('delete-material-profile').hidden, false);
  d.h.electron.dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.message, 'Delete the profile “Technical interview”?');
    assert.equal(options.defaultId, options.cancelId);
    return { response: 0 };
  };
  await $('delete-material-profile').onclick();
  assert.ok($('materials-select').querySelector(`[value="${profile.id}"]`));
  assert.match($('context-list').textContent, /Résumé/);

  d.h.electron.dialog.showMessageBox = async () => ({ response: 1 });
  await $('delete-material-profile').onclick();
  assert.equal($('materials-select').querySelector(`[value="${profile.id}"]`), null);
  assert.equal($('delete-material-profile').hidden, true);
  assert.match($('context-list').textContent, /Global note/);
});

test('opening Materials from the panel returns to the active chat profile', () => {
  const d = dashboard();
  const state = d.fixture();
  const get = id => d.document.getElementById(id);
  state.materialProfiles.push({ id: 'interview', name: 'Interview' });
  state.contextItems.push({
    id: 'sample', profileId: 'interview', kind: 'text', name: 'Interview notes', chars: 10, enabled: true,
  });
  d.render(state);
  choose(get('materials-select'), 'interview');
  get('materials-select').onchange();
  get('add-text').click();
  assert.equal(get('text-editor').hidden, false);
  assert.match(get('context-list').textContent, /Interview notes/);

  d.navigate('materials');

  assert.equal(get('page-materials').hidden, false);
  assert.equal(get('text-editor').hidden, true);
  assert.doesNotMatch(get('context-list').textContent, /Interview notes/);
});

test('Settings can request a provider change before the current connection recovers', async () => {
  const { byId, state, view } = materialsView();
  const status = 'Claude Code disconnected';
  Object.assign(state, { status, connected: false, selectedProvider: 'claude' });
  const open = byId('open-provider-app');
  const login = byId('claude-login');
  const show = patch => {
    view.render({ ...state, ...patch });
    assert.equal(open.hidden, false);
  };
  show();
  const captions = {
    'claude-setup': 'Set up Claude Code…', reconnect: 'Reconnect Claude Code',
    connection: status, 'open-provider-app': 'Open Claude app',
  };
  for (const [id, label] of Object.entries(captions)) assert.equal(byId(id).textContent, label);
  const account = byId('account-claude-profiles');
  assert.equal(account.querySelector('label span').textContent, 'Claude Code profile');
  assert.equal(login.hidden, false);
  const picker = byId('provider');
  choose(picker, 'codex');
  await picker.onchange();
  assert.deepEqual(last(view), { value: 'codex', name: 'provider' });
  show({ selectedProvider: 'codex' });
  assert.equal(byId('codex-login').hidden, false);
  await open.onclick();
  assert.equal(last(view).name, 'open-provider-app');
  state.accountSignInRequired = true;
  show();
  assert.equal(login.hidden, false);
  assert.equal(login.textContent, 'Sign in to Claude Code in Terminal…');
  await login.onclick();
  assert.equal(last(view).name, 'claude-login');
  show({ connected: true, accountSignInRequired: false });
  assert.equal(login.hidden, false);
  show({ connected: true, selectedProvider: 'antigravity' });
  assert.equal(open.textContent, 'Open Antigravity app');
  assert.equal(byId('antigravity-login').hidden, false);
  assert.equal(login.hidden, true);
});

test('voice output settings preserve the device and offer a separate enable switch', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  s.preferences.voiceOutput = 'headphones';
  const output = d.document.getElementById('voice-output');
  let selectedOutput;
  Object.defineProperty(output, 'value', {
    get: () => selectedOutput,
    set: value => { selectedOutput = value; },
  });
  d.render(s);

  const hint = d.document.getElementById('voice-output-help');
  const refresh = d.document.getElementById('refresh-voice-outputs');
  const voiceHint = 'Когда собеседник заговорит снова, озвучивание прервётся.';
  assert.equal(hint.textContent, voiceHint);
  const toggle = d.document.getElementById('voice-enabled');
  assert.equal(toggle.checked, false);
  toggle.checked = true;
  await toggle.onchange();
  assert.deepEqual(last(d), { name: 'widget-preferences', value: { speakAnswers: true } });
  assert.equal(d.document.getElementById('shortcut-replayAnswer-label').textContent, 'Озвучить последний ответ снова');
  assert.equal(d.document.getElementById('shortcut-replayAnswer-value').textContent, 'Ctrl+Option+R');

  let voiceOutputs = [];
  d.window.artemio.action = async name => {
    assert.equal(name, 'sources');
    return { ok: true, value: { microphones: [], voiceOutputs } };
  };
  await refresh.onclick();
  assert.equal(hint.textContent, 'Подключите устройство и нажмите «Обновить список аудиовыходов».');
  assert.equal(d.document.getElementById('voice-output').options[1].textContent, 'Выбранный аудиовыход недоступен');

  voiceOutputs = [{ id: 'headphones', name: 'Headphones' }];
  await refresh.onclick();
  assert.equal(hint.textContent, voiceHint);
  assert.equal(d.document.getElementById('voice-output').value, 'headphones');

  voiceOutputs = [];
  s.preferences.uiLocale = 'en';
  d.render(s);
  await refresh.onclick();
  assert.equal(hint.textContent, 'Connect an audio output and click “Refresh audio outputs”.');
});

test('quick reply attachments have per-reply controls and preserve unsaved prompt text', async () => {
 const d = dashboard();
 const s = d.fixture();
 s.preferences.uiLocale = 'ru';
 d.render(s);
 const fields = d.document.getElementById('quick-reply-fields');
 const row = fields.children[1];
 row.querySelector('input').value = 'Несохранённый запрос';
 const add = row.querySelector('[data-quick-reply-add]');
 assert.equal(add.textContent, 'Прикрепить…');
 assert.equal(add.getAttribute('aria-label'), 'Прикрепить файлы к быстрому ответу 2');
 await fields.onclick({target:add});
 assert.deepEqual(last(d), {name:'add-quick-reply-files',value:1});

 s.quickReplyAttachments[1] = [{id:'file',name:'<план>.pdf'}];
 d.render(s);
 assert.equal(row.querySelector('input').value, 'Несохранённый запрос');
 assert.equal(row.querySelector('li span').textContent, '<план>.pdf');
 assert.ok(row.querySelector('li .file-icon').src.endsWith('/pdf.svg'));
 assert.equal(fields.children[0].querySelector('ul').hidden, true);
 await fields.onclick({target:row.querySelector('[data-quick-reply-remove]')});
 assert.deepEqual(last(d), {name:'remove-quick-reply-file',value:{index:1,id:'file'}});
});

test('Home offers modes and context in a saved Codex chat without switching providers', async () => {
  const { h, fixture, render, document } = dashboard();
  const get = id => document.getElementById(id);
  h.run(`
    active().codexTarget = { id: 'linked', title: 'Saved chat' };
    restoreActiveSession();
    contextItems = [{ id: 'note', kind: 'text', name: 'Notes', text: 'Private notes', enabled: true }];
  `);
  render(fixture());
  assert.equal(get('start-options').hidden, false);
  assert.equal(get('start-provider').parentElement.hidden, true);
  assert.equal(get('start-context-card').hidden, false);
  assert.equal(get('start-plain').hidden, true);
  assert.equal(get('start-context').querySelector('input').disabled, false);
  await h.run("action('mode','plain')");
  render(fixture());
  assert.equal(get('start-plain').hidden, false);
  assert.equal(get('start-context').querySelector('input').disabled, true);
});

test('a linked chat allows switching to another profile even while disconnected',async()=>{
 const d=dashboard();const s=d.fixture();
 s.preferences.uiLocale='ru';s.connected=false;s.codexProfileChoice='/first';s.codexProfilePinned='/first';
 s.session.codexTarget={id:'linked'};s.codexProfiles=[{home:'/first',name:'First',available:true},{home:'/second',name:'Second',available:true}];
 d.render(s);
 const select=d.document.getElementById('account-codex-profile');
 assert.equal(select.disabled,false);
 assert.equal(d.document.getElementById('choose-codex-profile-folder').disabled,false);
 assert.match(d.document.getElementById('account-codex-profile-status').textContent,/откроется новый чат/);
 assert.equal(d.document.getElementById('open-provider-app').textContent,'Открыть Codex');
 choose(select,'/second');await select.onchange();
 assert.deepEqual(last(d),{name:'codex-profile',value:'/second'});
 s.listening=true;d.render(s);assert.equal(select.disabled,true);
});

test('Only user-created modes expose the delete button', () => {
  const { state, byId, render } = materialsView();
  const remove = byId('delete-mode');
  const picker = byId('mode-select');
  assert.equal(remove.hidden, true);
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  state.modes.push({ id, instructions: '', notesTemplate: '', name: 'Mine' });
  choose(picker, id);
  render();
  picker.onchange();
  assert.equal(remove.hidden, false);
});

test('Exam is selectable and applies localized instructions to the current chat', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.h.run("preferences.uiLocale='ru'");
  d.window.artemio.action = async (name, value) => ({
    ok: true,
    value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`),
  });
  d.render(d.fixture());
  assert.equal($('start-mode').querySelector('[value="exam"]').textContent, 'Экзамен');
  assert.equal($('mode-select').querySelector('[value="exam"]').textContent, 'Экзамен');
  choose($('mode-select'), 'exam');
  $('mode-select').onchange();
  await $('activate-mode').onclick();
  assert.equal(d.fixture().session.modeId, 'exam');
  await d.h.run("ask({text:'Какую роль сыграл Гутенберг в развитии книгопечатания?'})");
  assert.match(d.h.calls[0].instructions, /Mode: Exam\nОтвечай на текущий экзаменационный вопрос по любому предмету/);
  assert.match(d.h.calls[0].text, /Гутенберг/);
});

test('the five new modes are available in both Dashboard pickers with localized instructions', () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.h.run("preferences.uiLocale='ru'");
  d.render(d.fixture());
  for (const [id, label, instructions] of [
    ['exam-practice', 'Тренировка к экзамену', /задай один вопрос и дождись ответа/],
    ['project-defense', 'Защита проекта', /Опирайся на слайды, отчёт/],
    ['negotiations', 'Переговоры', /предложениями и уступками/],
    ['troubleshooting', 'Разбор ошибки', /Предложи одну конкретную безопасную проверку/],
    ['interpreter', 'Переводчик', /естественную реплику на языке собеседника/],
  ]) {
    assert.equal($('start-mode').querySelector(`[value="${id}"]`).textContent, label);
    assert.equal($('mode-select').querySelector(`[value="${id}"]`).textContent, label);
    choose($('mode-select'), id);
    $('mode-select').onchange();
    assert.match($('mode-instructions').value, instructions);
  }
});

test('Interpreter preserves a suggested reply in the speaker’s language with a fixed translation language', async () => {
  const d = dashboard();
  d.h.run("preferences.uiLocale='ru';preferences.language='Interface'");
  await d.h.run("action('mode','interpreter')");
  d.h.run("active().transcript=[{source:'Computer',text:'When can you deliver the report?',at:1}]");
  await d.h.run("ask({kind:'latest'})");
  const { instructions, text } = d.h.calls[0];
  assert.match(instructions, /use Russian for the translation/);
  assert.match(instructions, /suggested reply in the other person’s language/);
  assert.match(text, /When can you deliver the report\?/);
});

test('restoring a built-in mode replaces saved edits and the editor draft', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const { localizeMode } = require('../src/conversation/prompts.cjs');
  const defaultMode = d.fixture().modes.find(mode => mode.id === 'coding');
  d.h.run("preferences.uiLocale='ru'");
  await d.h.run("action('save-mode', { id:'coding', name:'Моё собеседование', instructions:'Saved instructions', notesTemplate:'Saved notes' })");
  const { createdModeId } = await d.h.run("action('duplicate-mode', { id:'coding' })");
  const edited = d.fixture();
  d.window.artemio.action = async (name, value) => ({
    ok: true,
    value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`),
  });
  d.render(edited);
  const reset = $('reset-mode');
  choose($('mode-select'), createdModeId);
  $('mode-select').onchange();
  assert.equal(reset.hidden, true);
  await assert.rejects(d.h.run(`action('reset-mode', ${JSON.stringify(createdModeId)})`), /no editable defaults/);
  choose($('mode-select'), 'coding');
  $('mode-select').onchange();
  assert.equal(reset.hidden, false);
  assert.equal(reset.textContent, 'Восстановить по умолчанию');
  $('mode-instructions').value = 'Unsaved instructions';
  d.window.confirm = message => {
    assert.match(message, /Моё собеседование/);
    return false;
  };
  await reset.onclick();
  assert.equal($('mode-instructions').value, 'Unsaved instructions');
  assert.deepEqual(d.fixture().modes, edited.modes);
  d.window.confirm = () => true;
  await reset.onclick();
  const restored = d.fixture();
  const expected = localizeMode(defaultMode, 'ru');
  assert.equal($('mode-name').value, 'Собеседование по программированию');
  assert.equal($('mode-instructions').value, expected.instructions);
  assert.equal($('mode-notes-template').value, expected.notesTemplate);
  assert.equal($('mode-status').textContent, 'Исходные настройки режима восстановлены.');
  assert.equal(restored.modeId, edited.modeId);
  assert.deepEqual(restored.modes, edited.modes.map(mode => mode.id === 'coding' ? expected : mode));
  d.h.run("preferences.uiLocale='en'");
  assert.deepEqual(d.fixture().modes.find(mode => mode.id === 'coding'), defaultMode);
});

test('a mode draft can be previewed, duplicated, edited and made active from the Dashboard', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  let preview;
  const previewed = new Promise(resolve => { preview = resolve; });
  d.window.artemio.action = async (name, value) => {
    const result = await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`);
    if (name === 'preview-mode') preview(result);
    return { ok: true, value: result };
  };
  d.h.run("preferences.uiLocale='ru';preferences.language='Russian';contextItems=[{id:'one',name:'Test context',text:'Enabled evidence',enabled:true},{id:'two',name:'Unused context',text:'Disabled evidence',enabled:false}]");
  const initial = d.fixture();
  const original = initial.modes.find(m => m.id === 'general');
  d.render(initial);
  d.document.querySelector('[data-page="modes"]').click();
  $('mode-instructions').value = 'Draft instructions';
  $('mode-notes-template').value = 'Custom notes format';
  $('mode-preview').open = true;
  $('mode-preview').ontoggle();
  const prompt = await previewed;
  assert.match(prompt, /Mode: General\nDraft instructions/);
  assert.match(prompt, /Context: Test context\nEnabled evidence/);
  assert.match(prompt, /Write your reply in Russian/);
  assert.doesNotMatch(prompt, /Disabled evidence|Custom notes format/);
  await $('duplicate-mode').onclick();
  assert.equal($('mode-name').value, 'Общий (копия)');
  assert.equal($('mode-instructions').value, 'Draft instructions');
  assert.equal($('mode-notes-template').value, 'Custom notes format');
  assert.equal(d.fixture().modeId, 'general');
  assert.deepEqual(d.fixture().modes.find(m => m.id === 'general'), original);
  $('mode-name').value = 'My mode';
  await $('save-mode').onclick();
  await $('activate-mode').onclick();
  assert.equal(d.fixture().modeId, d.fixture().session.modeId);
  assert.equal(d.fixture().modes.find(m => m.id === d.fixture().modeId).name, 'My mode');
  await d.h.run("ask({kind:'notes'})");
  assert.match(d.h.calls[0].instructions, /Mode: My mode\nDraft instructions/);
  assert.match(d.h.calls[0].text, /Notes template:\nCustom notes format/);
  choose($('mode-select'), 'plain');
  $('mode-select').onchange();
  assert.equal($('mode-editor').hidden, true);
  assert.equal($('duplicate-mode').hidden, true);
  assert.equal($('mode-preview').hidden, false);
});

function resumeMaterial() {
  return { name: 'Resume', text: 'Built a C++ simulator', enabled: true, id: 'cv', kind: 'text', chars: 21 };
}

test('A request includes the selected material and excludes the disabled item', async () => {
  const app = scenario();
  const disabled = { kind: 'text', id: 'old', name: 'Old notes', chars: 15, text: 'Unrelated draft', enabled: false };
  const enabled = resumeMaterial();
  app.run('contextItems').push(enabled, disabled);
  const text = 'Tell me about yourself';
  const reply = await app.send({ text });
  assert.equal(reply.text, text);
  assert.ok(reply.instructions.includes('Context: ' + enabled.name + '\n' + enabled.text));
  assert.ok(!reply.instructions.includes(disabled.text));
  assert.deepEqual(app.chat().messages[0].context.files, [enabled.name]);
});

test('adding, editing and selecting context can exceed 200,000 characters',async()=>{
 const h=harness();
 for (let i=0; i<3; i++) await h.run(`action('add-context-text',{name:'Notes ${i}',text:'x'.repeat(80000)})`);
 assert.equal(h.run('snapshot().contextChars'),240000);
 assert.equal(h.run('snapshot().contextLimit'),undefined);
 await h.run("action('update-context',{id:contextItems[2].id,enabled:false})");
 await h.run("action('update-context',{id:contextItems[2].id,enabled:true,text:'y'.repeat(70000)})");
 assert.equal(h.run('snapshot().contextChars'),230000);
});

test('a context warning uses the selected model and lets the user keep their draft', async () => {
 const h = harness();
 h.run("models.push({model:'small'}); selectedModel='small'; preferences.uiLocale='ru'; active().draft='Мой вопрос'");
 h.codex.contextBudget = ({ model }) => ({ window: model === 'small' ? 1000 : 500000 });
 const warnings = [];
 h.electron.dialog.showMessageBox = async (_window, options) => { warnings.push(options); return { response: 0 }; };
 for (let i=0; i<3; i++) await h.run(`action('add-context-text',{name:'Заметки ${i}',text:'Пример контекста. '.repeat(4500)})`);

 const send = h.ipc.get('action');
 const refused = await send(null, 'ask', { text: 'Мой вопрос' });
 assert.equal(refused.ok, false);
 assert.equal(warnings.length, 1);
 assert.equal(warnings[0].type, 'warning');
 assert.match(warnings[0].message, /контекстное окно/);
 assert.match(warnings[0].detail, /токенов/);
 assert.equal(h.calls.length, 0);
 assert.equal(h.run('active().messages.length'), 0);
 assert.equal(h.run('active().draft'), 'Мой вопрос');

 h.run("selectedModel='fixture'");
 assert.equal((await send(null, 'ask', { text: 'Мой вопрос' })).ok, true);
 assert.equal(warnings.length, 1);
 assert.equal(h.calls.length, 1);
 assert.ok(h.calls[0].instructions.length > 200000);
});

test('the warning accounts for retained history and requires an explicit override', async () => {
 const h = harness();
 h.run("active().threadId='previous-thread'; active().messages.push({role:'assistant',text:'Previous answer'});");
 h.codex.contextBudget = ({ threadId }) => ({ window: 10000, usedTokens: threadId === 'previous-thread' ? 9750 : 0 });
 let confirmation;
 h.electron.dialog.showMessageBox = async (_window, options) => { confirmation = options; return { response: 1 }; };
 await assert.rejects(h.run("ask({text:'Next question'}, [], { automatic: true })"), /exceed the model/);
 assert.equal(h.calls.length, 0);
 assert.equal(confirmation, undefined);

 await h.run("ask({text:'Next question'})");
 assert.deepEqual(Array.from(confirmation.buttons), ['Go back', 'Send anyway']);
 assert.equal(confirmation.defaultId, 0);
 assert.equal(h.calls.length, 1);
});

test('Starting a session and returning home alternate the visible window', async () => {
  const app = scenario();
  app.run('dashboard = { webContents: { send() {} }, focus() {}, isDestroyed: () => false }; app.focus = () => {}');
  const views = [app.run('dashboard'), app.run('win')];
  for (const window of views) {
    let visible = true;
    window.isVisible = () => visible;
    window.hide = () => { visible = false; };
    window.show = () => { visible = true; };
  }
  const visibility = () => views.map(view => view.isVisible());
  await app.action('compact', true);
  assert.equal((await app.action('start')).compact, false);
  assert.deepEqual(visibility(), [false, true]);
  await app.action('open-dashboard', 'context');
  assert.deepEqual(visibility(), [true, false]);
  app.chat().messages.push({ text: 'Earlier', role: 'user' });
  const previous = app.run('activeId');
  assert.equal((await app.action('start', { newChat: true })).compact, false);
  assert.deepEqual(visibility(), [false, true]);
  assert.notEqual(app.run('activeId'), previous);
});

test('closing the current chat on Home finishes transcription and keeps the conversation in history', async () => {
  const d = dashboard();
  const { h } = d;
  const $ = id => d.document.getElementById(id);
  d.window.artemio.action = (name, value) => h.ipc.get('action')(null, name, value);
  h.run("preferences.uiLocale='ru'; win.isVisible=()=>false; win.show=()=>{throw new Error('The panel opened')}");
  d.render(d.fixture());
  assert.equal($('close-chat').hidden, true);

  const chatId = h.run('activeId');
  h.run("listening=true; sessionRunning=true; active().messages.push({role:'user',text:'Saved question'})");
  h.audio.pending.set('last', true);
  h.audio.stop = async () => {
    assert.equal(h.run('activeId'), chatId);
    h.audio.emit('transcript', { sessionId: chatId, source: 'Me', text: 'Final words', at: 1 });
    h.audio.pending.clear();
    h.audio.emit('listening', false);
  };
  d.render(d.fixture());
  assert.equal($('start').textContent, 'Продолжить текущий чат');
  assert.equal($('close-chat').textContent, 'Закрыть текущий чат');
  assert.equal($('close-chat').hidden, false);
  assert.equal($('speech-to-text').disabled, true);
  await $('close-chat').onclick();

  assert.notEqual(h.run('activeId'), chatId);
  assert.equal(h.run('sessionRunning'), false);
  assert.equal($('start').textContent, 'Новая встреча');
  assert.equal($('close-chat').hidden, true);
  assert.equal($('speech-to-text').disabled, false);
  assert.equal(d.fixture().sessions.length, 1);
  assert.equal(d.fixture().sessions[0].id, chatId);
  h.audio.stop = async () => {};
  const resumed = await d.window.artemio.action('session', chatId);
  assert.equal(resumed.value.session.messages[0].text, 'Saved question');
  assert.equal(resumed.value.session.transcript[0].text, 'Final words');
});

test('Plain mode sends no Artёmio instructions or context, only the user turn', async () => {
  const { PLAIN_INSTRUCTIONS } = require('../src/conversation/prompts.cjs');
  const app = scenario();
  app.run('contextItems').push(resumeMaterial());
  app.run("modeId='plain'");
  app.speak('Tell me about yourself');
  const request = await app.send({ text: 'Help' });
  assert.deepEqual(app.chat().messages[0].context.files, []);
  assert.equal(request.instructions, PLAIN_INSTRUCTIONS);
  assert.doesNotMatch(request.instructions, /simulator|Artёmio|Mode:/);
  assert.match(request.text, /Tell me about yourself/);
  assert.match(request.text, /Help$/);
  app.complete();
  await assert.rejects(app.action('save-mode', { instructions: 'x', id: 'plain' }), /nothing/);
});

test('The notes template stays out of normal instructions along with inactive research settings', () => {
  const api = require('../src/conversation/prompts.cjs');
  const mode = api.defaultModes().find(item => item.id === 'general');
  const chat = preferences => api.buildRequest({ mode, preferences, session: { transcript: [] }, text: 'Hi' });
  assert.doesNotMatch(chat().instructions, /Notes template|Web research is disabled/);
  assert.match(chat({ smart: true }).instructions, /Web research is enabled/);
  const transcript = [{ text: 'We ship Friday', source: 'Me', at: 1 }];
  const notes = api.buildRequest({ session: { transcript }, mode, kind: 'notes' });
  assert.match(notes.prompt, /Notes template:\nSummary/);
  for (const [language, heading, response] of [
    ['Interface', 'Краткое резюме', 'Russian'],
    ['English', 'Summary', 'English'],
  ]) {
    const preferences = { language, uiLocale: 'ru' };
    const result = api.buildRequest({ kind: 'notes', session: { transcript: [] }, preferences, mode });
    assert.ok(result.instructions.includes('Write your reply in ' + response));
    assert.ok(result.prompt.includes('Notes template:\n' + heading));
  }
});

test('Upgrading saved modes makes Plain available alongside existing entries', () => {
  const saved = [{ name: 'General', instructions: 'x', id: 'general' }];
  const { upgradeModes } = require('../src/conversation/prompts.cjs');
  const plain = upgradeModes(saved).filter(item => item.id === 'plain');
  assert.equal(plain.length, 1);
});

test('Clearing the context selection disables every active source', async () => {
  const doc = { path: '/cv.pdf', enabled: true, chars: 10, kind: 'file', name: 'resume.pdf', id: 'cv' };
  const { view, render } = materialsView([doc]);
  const controls = view.document.querySelectorAll('[data-untick-all]');
  assert.equal(controls.length, 2);
  const [reset] = controls;
  assert.equal(reset.hidden, false);
  await reset.onclick();
  assert.deepEqual(last(view), { value: 'global', name: 'untick-all-context' });
  doc.enabled = false;
  render();
  assert.equal(reset.hidden, true);

  const app = scenario();
  const items = app.run('contextItems');
  items.push({ enabled: true, text: 'x', id: 'a' }, { enabled: true, text: 'y', id: 'b' });
  await app.action('untick-all-context');
  assert.equal(app.run('enabledContext()').length, 0);
});

test('The speech engine picker explains data handling and persists the selection', () => {
  const { view, state, render, byId } = materialsView();
  const prefs = state.preferences;
  const engine = byId('speech-to-text');
  const language = byId('whisper-language');
  const help = byId('speech-to-text-help');
  const expectLanguageRow = visible => assert.equal(byId('whisper-language-row').hidden, !visible);
  function set(field, value) {
    const control = field === 'speechToText' ? engine : language;
    choose(control, value);
    control.onchange();
    assert.deepEqual(last(view), { value: { [field]: value }, name: 'preferences' });
  }
  function display(speechToText) {
    prefs.speechToText = speechToText;
    render();
    expectLanguageRow(speechToText === 'whisper');
  }
  assert.deepEqual(Array.from(engine.options, option => option.value), ['gigaam', 'whisper', 'parakeet', 'codex']);
  assert.deepEqual([prefs.speechToText, prefs.whisperLanguage], ['gigaam', 'auto']);
  expectLanguageRow(false);
  assert.match(help.textContent, /GigaAM recognizes Russian and English/);
  display('parakeet');
  assert.match(help.textContent, /downloads Parakeet when it opens/);
  set('speechToText', 'whisper');
  display('whisper');
  set('whisperLanguage', 'ru');
  state.pendingAudio = 1;
  render();
  assert.ok(engine.disabled && language.disabled);
  state.pendingAudio = 0;
  set('speechToText', 'gigaam');
  display('gigaam');
  display('codex');
  assert.match(help.textContent, /Sends each speech segment to OpenAI through your Codex account/);
  assert.match(help.textContent, /undocumented service may stop working/);
  assert.match(help.textContent, /request fails.*local Parakeet.*Listen session/);
  set('speechToText', 'parakeet');
  Object.assign(prefs, { uiLocale: 'ru', microphoneBrowser: 'com.google.Chrome' });
  render();
  assert.equal(engine.disabled, true);
  assert.match(help.textContent, /Микрофон в Artёmio/);
});

test('theme can be changed independently of the answer in progress', async () => {
  const d = dashboard();
  const snapshot = d.fixture();
  assert.equal(snapshot.preferences.theme, 'dark');
  snapshot.preferences.uiLocale = 'ru';
  snapshot.requesting = true;
  d.render(snapshot);
  const select = d.document.getElementById('theme');
  assert.equal(select.disabled, false);
  assert.deepEqual([...select.options].map(option => option.textContent), ['Как в системе', 'Светлая', 'Тёмная']);
  choose(select, 'light');
  await select.onchange();
  assert.deepEqual(last(d), { name: 'theme', value: 'light' });

  d.h.run('requesting=true');
  for (const theme of ['light', 'system', 'dark']) {
    const updated = await d.h.run(`action('theme', '${theme}')`);
    assert.equal(updated.preferences.theme, theme);
    assert.equal(d.h.electron.nativeTheme.themeSource, theme);
  }
  await d.h.run("action('theme', 'invalid')");
  assert.equal(d.h.run('preferences.theme'), 'dark');
  assert.equal(d.h.electron.nativeTheme.themeSource, 'dark');
});

test('interface locale switches in place and keeps response language and edit drafts separate', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.render(d.fixture());
  assert.match($('mode-instructions').value, /^Give practical help/);
  $('mode-instructions').value = 'Uncommitted instructions';
  $('base-instructions').value = 'Uncommitted base instructions';
  choose($('ui-locale'), 'ru');
  await $('ui-locale').onchange();
  assert.deepEqual(last(d), { name: 'ui-locale', value: 'ru' });
  await d.h.run("action('ui-locale','ru')");
  d.render(d.fixture());
  assert.equal(d.document.documentElement.lang, 'ru');
  assert.equal(d.document.querySelector('[data-page="settings"]').textContent, 'Настройки');
  assert.equal(d.document.querySelector('#language option[value="Russian"]').textContent, 'Русский');
  assert.equal($('mode-name').value, 'Общий');
  assert.equal($('mode-instructions').value, 'Uncommitted instructions');
  assert.equal($('base-instructions').value, 'Uncommitted base instructions');
  assert.match($('mode-notes-template').value, /^Краткое резюме\nРешения\nЗадачи/);
  assert.match($('transcribe-instructions').value, /^Перепиши текст/);
  assert.equal(d.h.run('preferences.language'), 'Auto');
  await d.h.run("action('ui-locale','en')");
  d.render(d.fixture());
  assert.equal(d.document.querySelector('#language option[value="Russian"]').textContent, 'Russian');
  assert.equal($('mode-instructions').value, 'Uncommitted instructions');
  assert.match($('mode-notes-template').value, /^Summary\nDecisions\nAction items/);
});

test('saving Russian settings preserves defaults and stores custom edits verbatim', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.window.artemio.action = async (name, value) => ({
    ok: true, value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`),
  });
  await d.h.run("action('ui-locale','ru')");
  d.render(d.fixture());
  assert.match($('mode-instructions').value, /^Помогай с тем/);
  assert.match($('base-instructions').value, /^Ты — Artёmio/);
  assert.ok(d.fixture().modes.filter(mode => mode.id !== 'plain').every(mode => /[а-яё]/i.test(mode.instructions)));
  $('mode-notes-template').value = 'My private template';
  $('base-instructions').value = 'My base instructions';
  await $('save-mode').onclick();
  await $('save-base').onclick();
  await d.h.run("action('ui-locale','en')");
  d.render(d.fixture());
  assert.equal($('mode-name').value, 'General');
  assert.match($('mode-instructions').value, /^Give practical help/);
  assert.equal($('mode-notes-template').value, 'My private template');
  assert.equal($('base-instructions').value, 'My base instructions');
  assert.match($('transcribe-instructions').value, /^Transcribe the text/);
  await d.h.run("action('ui-locale','ru')");
  d.render(d.fixture());
  await $('new-mode').onclick();
  assert.equal($('mode-name').value, 'Мой режим');
  assert.equal($('mode-notes-template').value, 'Обзор\nДоговорённости\nЗадачи\nВопросы для обсуждения');
});

for (const provider of ['Codex','Claude','Antigravity']) test(`Dashboard lists and opens local ${provider} chats`, async () => {
  const d = dashboard();
  const providerId=provider.toLowerCase();
  const s = { ...d.fixture(), selectedProvider:providerId, connectedAntigravityProfile: '/profile' };
  const $ = id => d.document.getElementById(id);
  const antigravity = providerId === 'antigravity';
  const id = '019ac17c-1234-7000-8000-0123456789ab';
  const target = { id: antigravity ? `desktop:${id}` : id, title: '<Project chat>', ...(antigravity && { source: 'desktop' }) };
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    if (name === `list-${providerId}-chats`) return { ok: true, value: [target] };
    return { ok: true, value: { ...s, session: { ...s.session, [`${providerId}Target`]: target } } };
  };
  d.render(s);
  const idLabels = { codex: 'Codex chat ID or link', claude: 'Claude Code chat ID', antigravity: 'Antigravity chat ID' };
  assert.equal($('provider-chat-id-label').textContent, idLabels[providerId]);
  assert.equal($('provider-chat-manual').hasAttribute('open'), false);
  assert.equal(d.actions.length, 0);
  $('provider-chats').open = true;
  const loading = $('provider-chats').ontoggle();
  assert.equal($('provider-chat-list-status').textContent, 'Loading recent chats…');
  d.render(s);
  await loading;
  assert.deepEqual(d.actions.map(action => action.name), [`list-${providerId}-chats`]);
  assert.equal($('provider-chat-recent').lastElementChild.textContent, antigravity ? '<Project chat> (Antigravity Desktop)' : '<Project chat>');
  choose($('provider-chat-recent'), target.id);
  $('provider-chat-recent').onchange();
  assert.equal($('provider-chat-id').value, '');
  await $('provider-chat-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(last(d), { name: `use-${providerId}-chat`, value: providerId === 'antigravity' ? { id: target.id, home: '/profile' } : target.id });
  assert.equal($('provider-chat-current').textContent, `Sending to ${providerId === 'claude' ? 'Claude Code' : provider}: <Project chat>`);
  assert.equal($('start-new').hidden, false);
});

test('Antigravity chat results and manual IDs refresh when the connected profile changes', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const s = { ...d.fixture(), selectedProvider: 'antigravity', connectedAntigravityProfile: '/first' };
  const resolvers = [];
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    if (name === 'list-antigravity-chats') return new Promise(resolve => resolvers.push(resolve));
    return { ok: true, value: s };
  };
  d.render(s);
  $('provider-chats').open = true;
  const first = $('provider-chats').ontoggle();
  $('provider-chat-id').value = 'first-profile-id';
  s.connectedAntigravityProfile = '/second';
  d.render(s);
  assert.equal($('provider-chat-id').value, '');
  assert.equal(resolvers.length, 2);
  assert.deepEqual(d.actions.map(action => action.value), ['/first', '/second']);
  resolvers[0]({ ok: true, value: [{ id: 'one', title: 'First profile chat' }] });
  await first;
  assert.doesNotMatch($('provider-chat-recent').textContent, /First profile chat/);
  resolvers[1]({ ok: true, value: [{ id: 'two', title: 'Second profile chat' }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('provider-chat-recent').textContent, /Second profile chat/);
  assert.equal($('provider-chat-id-label').textContent, 'Antigravity chat ID');
});

test('An expanded chat picker loads when Codex connects and can retry a failure', async () => {
  const d = dashboard();
  const s = { ...d.fixture(), connected: false };
  const $ = id => d.document.getElementById(id);
  const link = 'codex://threads/019ac17c-1234-7000-8000-0123456789ab';
  let listAttempts = 0;
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    if (name === 'list-codex-chats') return ++listAttempts === 1 ? { ok: false } : { ok: true, value: [] };
    return { ok: true, value: s };
  };
  $('provider-chats').open = true;
  d.render(s);
  assert.equal(listAttempts, 0);
  s.connected = true;
  s.connectedCodexProfile = '/codex';
  d.render(s);
  await new Promise(setImmediate);
  d.render(s);
  assert.equal(listAttempts, 1);
  assert.equal($('provider-chat-list-status').textContent, 'Could not load recent chats.');
  await $('load-provider-chats').onclick();
  assert.equal($('provider-chat-list-status').textContent, 'No recent chats found.');
  $('provider-chat-manual').open = true;
  $('provider-chat-id').value = link;
  $('provider-chat-id').oninput();
  $('provider-chat-manual').open = false;
  $('provider-chat-manual').ontoggle();
  assert.equal($('use-provider-chat').disabled, true);
  $('provider-chat-manual').open = true;
  $('provider-chat-manual').ontoggle();
  await $('provider-chat-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(last(d), { name: 'use-codex-chat', value: link });
});

function transferPanel() {
  const d = dashboard();
  const element = id => d.document.getElementById(id);
  const dialog = element('transfer-dialog');
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  const snapshot = d.fixture();
  snapshot.preferences.uiLocale = 'ru';
  snapshot.sessions = [{ id: snapshot.session.id, title: 'First', createdAt: 1 }, { id: 'other', title: 'Second', createdAt: 2 }];
  d.render(snapshot);
  const boxes = () => [...element('transfer-options').querySelectorAll('input')];
  return { d, snapshot, element, boxes, dialog };
}

test('JSON import previews safe titles, lets the user pick groups, chats and attachments, and can cancel', async () => {
  const { d, snapshot, element, boxes, dialog } = transferPanel();
  const preview = {
    token: 'preview', name: 'profile.json', sections: ['settings', 'shortcuts', 'replies'], repliesFiles: 1,
    chats: [{ title: '<img src="local">', createdAt: 1, messages: 2, files: 1 }, { title: 'Second', createdAt: 2, messages: 1, files: 0 }],
  };
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    return { ok: true, value: name === 'preview-import' ? preview : snapshot };
  };
  await element('profile-import').onclick();
  assert.equal(dialog.hasAttribute('open'), true);
  assert.equal(element('transfer-title').textContent, 'Импорт профиля');
  assert.equal(boxes().length, 5);
  assert.equal(dialog.querySelector('img'), null);
  assert.equal(element('transfer-files-row').hidden, false);
  element('transfer-chats').onclick();
  assert.deepEqual(boxes().map(box => box.checked), [true, true, true, false, false]);
  element('transfer-all').onclick();
  assert.ok(boxes().every(box => box.checked));
  element('transfer-all').onclick();
  assert.equal(element('transfer-confirm').disabled, true);
  boxes()[1].checked = boxes()[3].checked = true;
  element('transfer-options').onchange();
  element('transfer-files').checked = false;
  await element('transfer-confirm').onclick();
  assert.deepEqual(last(d), { name: 'import-json', value: { token: 'preview', sections: ['shortcuts'], chats: [0], includeFiles: false } });
  assert.equal(dialog.hasAttribute('open'), false);
  assert.equal(element('profile-status').hidden, false);
  await element('profile-import').onclick();
  element('transfer-cancel').onclick();
  assert.deepEqual(last(d), { name: 'cancel-import', value: 'preview' });
});

test('history keeps TXT and exports the selected JSON chats, including the Edit selection', async () => {
  const { d, element, boxes } = transferPanel();
  await element('export').onclick();
  assert.deepEqual(last(d), { name: 'export' });
  element('history-export').onclick();
  assert.equal(boxes().length, 2);
  assert.equal(boxes()[0].checked, true);
  boxes()[0].checked = false;
  boxes()[1].checked = true;
  element('transfer-options').onchange();
  await element('transfer-confirm').onclick();
  assert.deepEqual(last(d), { name: 'export-json', value: { scope: 'history', ids: ['other'] } });
  element('transfer-cancel').onclick();
  element('history-edit').onclick();
  const box = d.document.querySelector('[data-history-select="other"]');
  box.checked = true;
  element('history-list').onchange({ target: box });
  element('history-export-selected').onclick();
  assert.equal(boxes().length, 1);
  assert.equal(boxes()[0].checked, true);
});
