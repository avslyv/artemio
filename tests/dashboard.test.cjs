const testDirectory = require('./helpers/test-directory.cjs');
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
    ArtemioThemes: require('../src/shared/themes.js'),
    ArtemioAnswerVoice: require('../src/shared/answer-voice.js'),
    ArtemioI18n: require('../src/shared/i18n.js'),
  });
  const scripts = ['../shared/appearance', '../shared/controls', '../shared/autosave', '../shared/capture-sources', '../shared/keyboard', '../shared/command-palette', '../shared/desktop-tools', '../shared/connection-info', '../shared/file-icon-theme', '../shared/file-icons', 'theme-editor', 'theme-transfer', 'appearance-view', 'transfer-view', 'history-view', 'mode-editor', 'materials-view', 'provider-chat-picker', 'navigation', 'settings-search', 'webhook-settings', 'mcp-settings', 'sync-settings', 'dashboard'];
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
function choose(element, value, writable = false) {
  Object.defineProperty(element, 'value', { value, configurable: true, writable });
}

function last({ actions }) {
  // Serialize the payload as the IPC boundary would, dropping undefined fields.
  return JSON.parse(JSON.stringify(actions.at(-1)));
}

test('dashboard recovery returns to the selected settings section and reading position', () => {
  const d = dashboard();
  d.render(d.fixture());
  const saved = [];
  d.window.artemio.saveWorkspace = view => saved.push(view);
  d.navigate('appearance');
  assert.equal(saved.at(-1).page, 'appearance');
  d.navigate('history');
  d.navigate({ workspace: { page: 'shortcuts', top: 567 } });
  assert.equal(d.document.getElementById('page-settings').hidden, false);
  assert.equal(d.document.querySelector('[data-settings][aria-current]').dataset.settings, 'shortcuts');
  assert.equal(d.document.querySelector('main').scrollTop, 567);
});

test('the dashboard menu uses the current button bounds during setup and regular use', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  const menu = d.document.getElementById('dashboard-menu');
  for (const permissionsOnboarding of [true, false]) {
    d.render({ ...s, permissionsOnboarding });
    assert.equal(menu.getAttribute('aria-haspopup'), 'menu');
    assert.equal(menu.getAttribute('aria-label'), 'Меню Artёmio');
    const left = permissionsOnboarding ? 716 : 876.5;
    menu.getBoundingClientRect = () => ({ left, bottom: 37, top: 5, right: left + 32 });
    await menu.onclick();
    assert.deepEqual(last(d), { name: 'dashboard-menu', value: { x: left + 16, y: 37 } });
  }
});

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
  assert.equal(shortcut('notepad'), `Ctrl+${alt}+M`);
  assert.equal(shortcut('listen'), `Ctrl+${alt}+L`);
  assert.equal(shortcut('visibility'), `${meta}+K`);
  assert.ok(d.document.getElementById('dashboard-return').textContent.includes(`${primary}+,`));
 }
 const hideWindowsLabel = d.document.getElementById('shortcut-hideWindows-label');
 d.render({ ...s, preferences: { ...s.preferences, uiLocale: 'ru' } });
 assert.equal(hideWindowsLabel.textContent, 'Скрыть/показать все окна');
 assert.equal(d.document.getElementById('shortcut-notepad-label').textContent, 'Показать или скрыть мои заметки');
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

test('the startup switches change only the selected launch setting', async () => {
  const d = dashboard();
  const s = d.fixture();
  const $ = id => d.document.getElementById(id);
  Object.assign(s.preferences, { startInStealthMode: false, startInMiniMode: true, contentProtection: true });
  d.render(s);
  for (const [id, field, checked] of [
    ['start-in-stealth-mode', 'startInStealthMode', false], ['start-in-mini-mode', 'startInMiniMode', true],
  ]) {
    assert.equal($(id).checked, checked);
    $(id).checked = !checked;
    await $(id).onchange();
    assert.deepEqual(last(d), { name: 'preferences', value: { [field]: !checked } });
  }
  assert.equal($('content-protection').checked, true);
});

test('the startup selector shows one destination and only changes that preference', async () => {
  const d = dashboard();
  const s = d.fixture();
  const options = Array.from(d.document.querySelectorAll('#startup-view input'));
  assert.deepEqual(options.map(option => option.value), ['dashboard', 'last-chat', 'new-chat']);
  for (const option of options) {
    s.preferences.startupView = option.value;
    d.render(s);
    assert.deepEqual(options.filter(input => input.checked).map(input => input.value), [option.value]);
    await option.onchange();
    assert.deepEqual(last(d), { name: 'preferences', value: { startupView: option.value } });
  }
  d.render({ ...s, busy: true });
  assert.ok(options.every(option => option.disabled));
});

test('Privacy distinguishes saved naming preferences from the running process and preserves edits during updates', async () => {
  const d = dashboard();
  const s = d.fixture();
  const $ = id => d.document.getElementById(id);
  const mode = $('process-name-mode');
  const input = $('custom-window-title');
  const status = $('process-name-status');
  choose(mode, '', true);
  d.render(s);
  assert.equal(mode.value, 'default');
  assert.ok(input.parentElement.hidden && status.hidden);
  mode.value = 'custom';
  await mode.onchange();
  assert.deepEqual(last(d), { name: 'preferences', value: { processNameMode: 'custom' } });
  s.preferences.processNameMode = 'custom';
  d.render(s);
  assert.equal(input.parentElement.hidden, false);
  input.value = 'Встреча';
  input.dispatchEvent(new d.window.Event('input'));
  d.render(s);
  assert.equal(input.value, 'Встреча');
  await input.onchange();
  assert.deepEqual(last(d), { name: 'preferences', value: { customWindowTitle: 'Встреча' } });
  s.preferences.processNameMode = 'random';
  s.preferences.uiLocale = 'ru';
  d.render({ ...s, launchName: { processName: 'a1b2c3d4e5f6' } });
  assert.equal(mode.value, 'random');
  assert.ok(input.parentElement.hidden);
  assert.equal(status.textContent, 'Текущее имя процесса — a1b2c3d4e5f6.');
  s.preferences.uiLocale = 'en';
  d.render({ ...s, windows: true, launchName: { failed: true } });
  assert.ok(status.classList.contains('warning'));
  assert.match(status.textContent, /Only the window title changed/);
  assert.match($('process-name-help').textContent, /hard links/);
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
  $('api-model-id').oninput();
  $('api-key').value = 'fixture-key';
  $('api-key').oninput();
  d.render(s);
  assert.equal($('api-model-id').value, 'vision');
  await vm.runInContext('autosave.flush()', d.context);
  assert.deepEqual(last(d), { name: 'save-api-settings', value: {
    provider: 'custom', baseURL: 'http://localhost:8000/v1', apiKey: 'fixture-key', manualModel: 'vision',
  } });
  assert.equal($('api-key').value, '');
  await $('api-connection-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(last(d), { name: 'configure-api', value: { provider: 'custom' } });
  await $('remove-api-key').onclick();
  assert.deepEqual(last(d), { name: 'configure-api', value: { provider: 'custom', removeKey: true } });
});

test('editing API fields writes the draft after an idle pause without connecting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const apiConnection = { baseURL: 'https://active.example/v1', manualModel: 'old' };
  d.render({ ...d.fixture(), selectedProvider: 'custom', apiConnection });
  $('api-model-id').value = 'partial';
  $('api-model-id').oninput();
  t.mock.timers.tick(100);
  $('api-model-id').value = 'final';
  $('api-model-id').oninput();
  assert.equal(d.actions.length, 0);
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(d.actions.length, 1);
  assert.equal(last(d).name, 'save-api-settings');
  assert.equal(last(d).value.manualModel, 'final');
});

test('API edits survive snapshots and cannot carry a typed key to a new address', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const draft = { baseURL: 'https://draft.example/v1', manualModel: 'staged', hasKey: true };
  const apiConnection = { baseURL: 'https://active.example/v1', manualModel: 'active', draft };
  const s = { ...d.fixture(), selectedProvider: 'custom', apiConnection };
  d.render(s);
  assert.equal($('api-base-url').value, draft.baseURL);
  assert.equal($('api-model-id').value, draft.manualModel);
  assert.equal($('api-key').value, '');
  assert.equal($('start-api-address').textContent, apiConnection.baseURL);
  $('api-key').value = 'private';
  $('api-key').oninput();
  $('api-base-url').value = 'https://other.example/v1';
  $('api-base-url').oninput();
  assert.equal($('api-key').value, '');
  d.render({ ...s, apiConnection: { ...apiConnection, draft: { ...draft, manualModel: 'older' } } });
  assert.equal($('api-base-url').value, 'https://other.example/v1');
  assert.equal($('api-model-id').value, draft.manualModel);
  d.render({ ...s, selectedProvider: 'anthropic', apiConnection: { baseURL: 'https://api.anthropic.com/v1' } });
  await vm.runInContext('autosave.flush()', d.context);
  assert.deepEqual(last(d), { name: 'save-api-settings', value: {
    provider: 'custom', baseURL: 'https://other.example/v1', manualModel: 'staged', apiKey: '',
  } });
  assert.equal($('api-base-url').value, 'https://api.anthropic.com/v1');
});

test('Connect waits for the latest API edit and does not connect on a rejected save', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.render({ ...d.fixture(), selectedProvider: 'custom', apiConnection: { baseURL: 'https://example.test/v1' } });
  const calls = [];
  d.window.artemio.action = async (name, value) => {
    calls.push(name);
    if (name === 'save-api-settings') return { ok: value.manualModel === 'valid' };
    return { ok: true };
  };
  const connect = () => $('api-connection-form').onsubmit({ preventDefault() {} });
  $('api-model-id').value = 'bad';
  $('api-model-id').oninput();
  await connect();
  assert.deepEqual(calls, ['save-api-settings']);
  $('api-model-id').value = 'valid';
  $('api-model-id').oninput();
  await connect();
  assert.deepEqual(calls, ['save-api-settings', 'save-api-settings', 'configure-api']);
});

test('a declined API warning stays local and discarding the failed change clears the secret', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const apiConnection = { baseURL: 'https://active.example/v1', manualModel: 'old' };
  d.render({ ...d.fixture(), selectedProvider: 'custom', apiConnection });
  let attempts = 0;
  d.window.artemio.action = async name => {
    assert.equal(name, 'save-api-settings');
    attempts++;
    return { ok: true, value: null };
  };
  $('api-base-url').value = 'http://192.168.10.3:8000/v1';
  $('api-base-url').oninput();
  $('api-key').value = 'private';
  $('api-key').oninput();
  assert.equal(await vm.runInContext('autosave.flush()', d.context), false);
  assert.equal($('api-discard').hidden, false);
  assert.equal($('api-edit-error').hidden, false);
  choose($('provider'), 'anthropic', true);
  await $('provider').onchange();
  assert.equal($('provider').value, 'custom');
  assert.equal(attempts, 1);
  $('api-discard').onclick();
  assert.equal($('api-key').value, '');
  assert.equal($('api-base-url').value, apiConnection.baseURL);
  assert.equal($('api-edit-error').hidden, true);
  assert.equal(await vm.runInContext('autosave.flush()', d.context), true);
  assert.equal(attempts, 1);
});

test('API edits arriving during an in-flight save supersede its error without losing input', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const apiConnection = { baseURL: 'https://active.example/v1', manualModel: 'old' };
  d.render({ ...d.fixture(), selectedProvider: 'custom', apiConnection });
  const first = Promise.withResolvers();
  const began = Promise.withResolvers();
  const saved = [];
  d.window.artemio.action = async (name, value) => {
    saved.push(value.manualModel);
    if (saved.length === 1) {
      began.resolve();
      return first.promise;
    }
    return { ok: true, value: { ...apiConnection, draft: { ...apiConnection, manualModel: value.manualModel } } };
  };
  $('api-model-id').value = 'incomplete';
  $('api-model-id').oninput();
  const writing = vm.runInContext('autosave.flush()', d.context);
  await began.promise;
  $('api-model-id').value = 'final';
  $('api-model-id').oninput();
  first.resolve({ ok: false, error: 'old error' });
  assert.equal(await writing, true);
  assert.deepEqual(saved, ['incomplete', 'final']);
  assert.equal($('api-model-id').value, 'final');
  assert.equal($('api-edit-error').hidden, true);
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

test('the account page refreshes Codex and only offers the available model for a restricted linked chat', () => {
  const d = dashboard();
  d.h.run(`
    active().codexTarget = { id: 'existing', model: 'fixture' };
    account = { type: 'chatgpt' };
    codexConnection = { profile: {}, restricted: true };
    models = [{ model: 'gpt-reserve', displayName: 'Luna Reserve' }];
  `);
  d.render(d.fixture());
  d.navigate('account');
  const picker = d.document.getElementById('answer-model');
  assert.deepEqual(Array.from(picker.options, option => option.textContent), ['Luna Reserve']);
  assert.equal(last(d).name, 'refresh-codex-models');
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

test('Quick Look controls follow the original file availability, platform and privacy setting', async () => {
  const { view, state, render, byId } = materialsView([
    { id: 'a', name: 'CV.pdf', kind: 'file', path: '/CV.pdf', chars: 100 },
    { id: 'b', name: 'Draft', kind: 'text', chars: 12 },
    { id: 'c', name: 'Old', kind: 'file', path: '/Old', missing: true, chars: 40 },
  ]);
  state.knowledgeDocuments = [
    { id: 'd', name: 'doc.txt', folderPath: 'Notes', linked: true, chars: 42 },
    { id: 'e', name: 'Local copy', linked: true, unavailable: true, chars: 12 },
    { id: 'f', name: 'Imported copy', chars: 58 },
  ];
  state.preferences.contentProtection = false;
  render();
  const previews = () => view.document.querySelectorAll('.preview-file');
  assert.equal(previews().length, 2);
  const cv = byId('context-list').querySelector('.preview-file');
  assert.match(cv.getAttribute('aria-label'), /CV\.pdf/);
  await cv.onclick();
  assert.deepEqual(last(view), { name: 'preview-material', value: { kind: 'context', id: 'a', profileId: 'global' } });
  const note = byId('knowledge-list').querySelector('.preview-file');
  assert.match(note.title, /Notes\/doc\.txt/);
  await note.onclick();
  assert.deepEqual(last(view), { name: 'preview-material', value: { kind: 'knowledge', id: 'd', profileId: 'global' } });
  state.preferences.contentProtection = true;
  render();
  assert.equal(previews().length, 0);
  state.preferences.contentProtection = false;
  render();
  assert.equal(previews().length, 2);
  view.render({ ...state, linux: true });
  assert.equal(previews().length, 0);
});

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
  for (const [locale, addContext, addFiles, pasteText, addKnowledge, addNote, emptyKnowledge] of [
    ['ru', 'Добавить файлы или текст', 'Добавить файлы в контекст…', 'Вставить текст…', 'Добавить файлы…', 'Добавить заметку…', 'В базе знаний пока нет файлов и заметок.'],
    ['en', 'Add files or text', 'Add files to user context…', 'Paste text…', 'Add files…', 'Add note…', 'No files or notes in the knowledge base yet.'],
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
    assert.equal($('page-materials').querySelectorAll('.materials-section').length, 3);
    assert.equal($('add-knowledge-note').textContent, addNote);
    assert.ok($('knowledge-list').closest('section').contains($('add-knowledge-note')));
    assert.ok($('knowledge-list').closest('section').contains($('knowledge-note-editor')));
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
  const flush = () => vm.runInContext('autosave.flush()', view.context);
  const item = { text: 'Low-latency C++', name: 'Exegy posting', profileId: 'global' };
  await byId('add-text').onclick();
  assert.equal(editor.hidden, false);
  byId('text-name').value = item.name;
  byId('text-body').value = item.text;
  byId('text-body').oninput();
  await flush();
  assert.deepEqual(last(view), { value: item, name: 'add-context-text' });
  assert.equal(editor.hidden, false);
  await editor.onsubmit({ preventDefault() {} });
  assert.equal(editor.hidden, true);
  const target = view.document.querySelector('[data-edit="notes"]');
  await byId('context-list').onclick({ target });
  assert.equal(byId('text-body').value, 'Saved text');
  byId('text-body').value = 'Revised text';
  byId('text-body').oninput();
  await flush();
  const update = view.actions.at(-1);
  assert.deepEqual([update.name, update.value.id], ['update-context', 'notes']);
});

test('material editors reuse the assigned ID when typing continues during the first write', async () => {
  for (const [button, field, create, update, createdId] of [
    ['add-text', 'text-body', 'add-context-text', 'update-context', 'createdContextId'],
    ['add-memory', 'profile-memory-body', 'save-memory', 'save-memory', 'createdMemoryId'],
    ['new-material-profile', 'material-profile-name', 'save-material-profile', 'save-material-profile', 'createdMaterialProfileId'],
  ]) {
    const { view, state, byId, render } = materialsView();
    const gate = Promise.withResolvers();
    const writes = [];
    view.window.artemio.action = async (command, value) => {
      writes.push([command, value.id, value.text ?? value.name]);
      if (writes.length === 1) await gate.promise;
      return { ok: true, value: { ...state, [createdId]: 'new' } };
    };
    await byId(button).onclick();
    const input = byId(field);
    input.value = 'First';
    input.oninput();
    const finished = vm.runInContext('autosave.flush()', view.context);
    await new Promise(setImmediate);
    input.value = 'First draft';
    input.oninput();
    render();
    gate.resolve();
    assert.equal(await finished, true);
    assert.deepEqual(writes, [[create, undefined, 'First'], [update, 'new', 'First draft']]);
    assert.equal(input.value, 'First draft');
  }
});

test('dictionary autosave keeps a failing draft with its profile and clearing a rule persists', async () => {
  const { view, state, render, byId } = materialsView();
  state.materialProfiles.push({ id: 'course', name: 'Course', vocabulary: 'foo = Foo' });
  render();
  const field = byId('vocabulary-source'), select = byId('materials-select');
  const flush = () => vm.runInContext('autosave.flush()', view.context);
  const writes = [];
  view.window.artemio.action = async (command, { profileId, source }) => {
    writes.push([command, profileId, source]);
    if (source === 'invalid') return { ok: false, error: 'Invalid rule' };
    state.materialProfiles.find(item => item.id === profileId).vocabulary = source;
    return { ok: true, value: state };
  };
  choose(select, 'course');
  await select.onchange();
  assert.equal(field.value, 'foo = Foo');
  field.value = 'invalid';
  field.oninput();
  assert.equal(await flush(), false);
  assert.equal(byId('vocabulary-status').textContent, 'Invalid rule');
  assert.equal(byId('vocabulary-reset').hidden, false);
  choose(select, 'global');
  await select.onchange();
  assert.equal(field.value, '');
  choose(select, 'course');
  await select.onchange();
  assert.equal(field.value, 'invalid');
  field.value = '';
  field.oninput();
  assert.equal(await byId('vocabulary-save').onclick(), true);
  assert.equal(byId('vocabulary-status').textContent, '');
  assert.equal(byId('vocabulary-reset').hidden, true);
  assert.ok(writes.every(([command, id]) => command === 'save-vocabulary' && id === 'course'));
  assert.equal(writes.at(-1)[2], '');
});

test('switching a materials profile flushes pending text and retains invalid edits for correction', async () => {
  const { view, state, render, byId } = materialsView();
  state.materialProfiles.push({ id: 'course', name: 'Course' });
  render();
  const editor = byId('text-editor'), select = byId('materials-select');
  await byId('add-text').onclick();
  byId('text-name').value = 'Notes';
  byId('text-name').oninput();
  choose(select, 'course');
  await select.onchange();
  assert.equal(editor.hidden, false);
  assert.equal(byId('text-discard').hidden, false);
  assert.equal(view.actions.length, 0);
  byId('text-body').value = 'First draft';
  byId('text-body').oninput();
  choose(select, 'course');
  await select.onchange();
  assert.equal(editor.hidden, true);
  assert.deepEqual(last(view), { name: 'add-context-text', value: { profileId: 'global', name: 'Notes', text: 'First draft' } });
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
  $('material-profile-name').oninput();
  await vm.runInContext('autosave.flush()', d.context);
  const profile = d.fixture().materialProfiles.find(item => item.name === 'Interview');
  assert.equal($('materials-select').querySelector(`[value="${profile.id}"]`).textContent, 'Interview');
  assert.equal(d.fixture().materialProfileId, 'global');
  assert.doesNotMatch($('context-list').textContent, /Global note/);

  $('add-text').click();
  $('text-name').value = 'Résumé';
  $('text-body').value = 'My interview background';
  $('text-body').oninput();
  await vm.runInContext('autosave.flush()', d.context);
  d.render(d.fixture());
  assert.match($('context-list').textContent, /Résumé/);
  assert.match($('start-context').textContent, /Global note/);
  assert.doesNotMatch($('start-context').textContent, /Résumé/);

  $('rename-material-profile').click();
  $('material-profile-name').value = 'Technical interview';
  $('material-profile-name').oninput();
  await vm.runInContext('autosave.flush()', d.context);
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
 fields.oninput();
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
  $('mode-instructions').oninput();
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

test('switching modes waits for newer text entered during autosave and preserves a failed edit', async () => {
  const d = dashboard();
  const input = d.document.getElementById('mode-instructions');
  const select = d.document.getElementById('mode-select');
  const initial = d.fixture();
  const coding = initial.modes.find(mode => mode.id === 'coding');
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const edits = [];
  d.render(initial);
  d.window.artemio.action = async (name, value) => {
    edits.push({ ...value });
    if (edits.length === 1) {
      started.resolve();
      await resume.promise;
    }
    if (edits.length === 2) return { ok: false };
    return { ok: true, value: await d.h.run(`action('${name}', ${JSON.stringify(value)})`) };
  };
  input.value = 'First';
  input.oninput();
  const saving = vm.runInContext('autosave.flush()', d.context);
  await started.promise;
  input.value = 'First and second';
  input.oninput();
  d.render(initial);
  choose(select, 'coding', true);
  const switching = select.onchange();
  resume.resolve();
  await switching;
  assert.equal(await saving, false);
  assert.equal(input.value, 'First and second');
  assert.equal(select.value, initial.modeId);
  assert.deepEqual(edits, [
    { id: initial.modeId, instructions: 'First' },
    { id: initial.modeId, instructions: 'First and second' },
  ]);
  select.value = 'coding';
  await select.onchange();
  assert.equal(input.value, coding.instructions);
  assert.equal(d.fixture().modes.find(mode => mode.id === initial.modeId).instructions, 'First and second');
  assert.deepEqual(d.fixture().modes.find(mode => mode.id === 'coding'), coding);
});

test('mode edits autosave before duplication and activation without a manual save', async () => {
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
  $('mode-instructions').oninput();
  $('mode-notes-template').value = 'Custom notes format';
  $('mode-notes-template').oninput();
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
  assert.deepEqual(d.fixture().modes.find(m => m.id === 'general'), {
    ...original, instructions: 'Draft instructions', notesTemplate: 'Custom notes format',
  });
  $('mode-name').value = 'My mode';
  $('mode-name').oninput();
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

test('Home opens Mini with the current conversation and keeps the full and new chat actions separate', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  s.session.messages.push({ role: 'user', text: 'Previous question' });
  d.render(s);
  const mini = d.document.getElementById('start-mini');
  assert.equal(mini.textContent.trim(), 'Виджет');
  assert.equal(mini.getAttribute('aria-label'), 'Открыть виджет');
  await mini.onclick();
  assert.deepEqual(last(d), { name: 'start', value: { mini: true } });
  await d.document.getElementById('start').onclick();
  assert.deepEqual(last(d), { name: 'start' });
  await d.document.getElementById('start-new').onclick();
  assert.deepEqual(last(d), { name: 'start', value: { newChat: true } });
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
    ['Spanish', 'Resumen', 'Spanish'],
    ['French', 'Résumé', 'French'],
    ['German', 'Zusammenfassung', 'German'],
    ['Italian', 'Riepilogo', 'Italian'],
    ['Portuguese', 'Resumo', 'Portuguese'],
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
  assert.deepEqual(Array.from(engine.options, option => option.value), ['gigaam', 'whisper', 'parakeet', 'tinyasr', 'codex']);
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
  assert.deepEqual([...select.options].slice(0, 3).map(option => option.textContent), ['Как в системе', 'Светлая', 'Тёмная']);
  assert.deepEqual([...select.options].map(option => option.value), require('../src/shared/themes.js').THEMES);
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

test('the appearance gallery filters themes and updates colors without interrupting hex edits', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  s.preferences.theme = 'tokyo-night';
  d.render(s);
  d.navigate('appearance');
  const get = id => d.document.getElementById(id);
  const root = d.document.documentElement;
  assert.equal(d.document.querySelector('[data-settings-page=appearance]').hidden, false);
  assert.equal(root.style.getPropertyValue('--bg'), '#1a1b26');
  const choice = id => get('theme-gallery').querySelector('[value="' + id + '"]');
  assert.equal(choice('tokyo-night').checked, true);
  get('theme-filters').querySelector('[data-filter=light]').onclick();
  assert.equal(choice('tokyo-night').parentElement.hidden, true);
  assert.equal(choice('solarized-light').parentElement.hidden, false);
  await choice('solarized-light').onchange();
  assert.deepEqual(last(d), { name: 'theme', value: 'solarized-light' });

  const hex = get('accent-hex');
  hex.value = 'bad';
  const actions = d.actions.length;
  await hex.onchange();
  assert.equal(d.actions.length, actions);
  assert.equal(hex.getAttribute('aria-invalid'), 'true');
  assert.match(get('accent-hint').textContent, /#7AA2F7/);
  hex.value = '88a';
  d.render(s);
  assert.equal(hex.value, '88a');
  hex.value = '88aAfF';
  hex.oninput();
  assert.equal(await vm.runInContext('autosave.flush()', d.context), true);
  assert.deepEqual(last(d), { name: 'accent-color', value: '#88aaff' });
  s.preferences.accentColor = '#88aaff';
  d.render(s);
  assert.equal(hex.value, '#88AAFF');
  assert.equal(get('accent-color').value, '#88aaff');
  assert.equal(hex.hasAttribute('aria-invalid'), false);
  assert.equal(root.style.getPropertyValue('--accent'), '#88aaff');
  await hex.onchange();
  assert.equal(d.actions.length, actions + 1);
  s.preferences.theme = 'solarized-light';
  d.render(s);
  assert.equal(hex.value, '#88AAFF');
  assert.match(get('accent-hint').textContent, /Для контраста/);
  assert.notEqual(root.style.getPropertyValue('--accent'), '#88aaff');
  await get('accent-reset').onclick();
  assert.deepEqual(last(d), { name: 'accent-color', value: '' });
  Object.assign(s.preferences, { theme: 'dark', accentColor: '', uiLocale: 'en' });
  d.render(s);
  assert.equal(get('accent-reset').disabled, true);
  assert.equal(get('accent-hint').textContent, '');
  assert.equal(choice('system').parentElement.textContent, 'Same as system');
  assert.equal(choice('dark').parentElement.hidden, false);
  assert.equal(root.hasAttribute('data-palette'), false);
  assert.ok(!root.style.getPropertyValue('--accent'));
});

test('choosing a swatch or clearing the accent supersedes a pending hex color', async () => {
  const d = dashboard();
  d.render(d.fixture());
  const hex = d.document.getElementById('accent-hex');
  hex.value = 'faddee';
  hex.oninput();
  const swatch = d.document.querySelector('#accent-presets input');
  await swatch.onchange();
  hex.value = '#0A040D';
  hex.oninput();
  await d.document.getElementById('accent-reset').onclick();
  hex.value = '#0A040D';
  hex.oninput();
  hex.value = '#0A04';
  hex.oninput();
  await vm.runInContext('autosave.flush()', d.context);
  assert.deepEqual(d.actions.filter(item => item.name === 'accent-color').map(item => item.value), [swatch.value, '']);
});

function themeEditorFixture() {
  const d = dashboard(), s = d.fixture();
  const get = id => d.document.getElementById(id);
  const dialog = get('theme-editor');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  choose(get('theme-base'), '', true);
  choose(get('theme'), '', true);
  const enter = (field, value) => {
    const input = get('theme-' + field);
    input.value = value;
    input.oninput();
  };
  const submit = () => get('theme-form').onsubmit({ preventDefault() {} });
  return { d, s, get, dialog, enter, submit };
}

test('the theme editor previews four colors and autosaves an independent copy while open', async () => {
  const { d, s, get, dialog, enter, submit } = themeEditorFixture();
  Object.assign(s.preferences, { theme: 'nord', accentColor: '#ddaaff', uiLocale: 'ru' });
  d.render(s);
  d.navigate('appearance');
  get('create-theme').onclick();
  assert.equal(get('theme-name').value, 'Копия «Nord»');
  assert.equal(get('theme-accent').value, '#ddaaff');
  assert.equal(get('theme-override').hidden, false);
  assert.equal(get('delete-theme').hidden, true);
  assert.ok(![...get('theme-base').options].some(opt => opt.value === 'system'));
  get('theme-base').value = 'tokyo-night';
  get('theme-base').onchange();
  assert.equal(get('theme-name').value, 'Копия «Tokyo Night»');
  assert.equal(get('theme-accent').value, '#7aa2f7');
  enter('name', '  Аметист  ');
  enter('bg-hex', '130A23');
  enter('panel', '#281733');
  enter('ink-hex', '#281733');
  assert.match(get('theme-contrast').textContent, /Текст #/);
  assert.notEqual(get('theme-preview').style.getPropertyValue('--text'), '#281733');
  enter('ink-hex', '#EEDDFF');
  enter('accent', '#dd88ee');
  d.render(s);
  assert.equal(get('theme-name').value, '  Аметист  ');
  assert.equal(get('theme-contrast').textContent, '');
  assert.equal(get('theme-accent-hex').value, '#DD88EE');
  assert.equal(get('theme-preview').style.getPropertyValue('--bg'), '#130a23');
  assert.equal(d.document.documentElement.style.getPropertyValue('--bg'), '#2e3440');
  // The next streaming state may arrive later than the result of the save.
  const action = d.window.artemio.action;
  d.window.artemio.action = async (command, value) => {
    const result = await action(command, value);
    if (command !== 'save-custom-theme') return result;
    const saved = { ...value, id: 'custom-amethyst' };
    result.value = { preferences: { ...s.preferences, theme: saved.id, customThemes: [saved], accentColor: '' } };
    return result;
  };
  assert.equal(await vm.runInContext('autosave.flush()', d.context), true);
  assert.equal(dialog.open, true);
  assert.equal(get('delete-theme').hidden, false);
  assert.equal(get('current-theme').textContent, 'Аметист');
  await submit();
  assert.equal(dialog.open, false);
  assert.equal(d.actions.filter(action => action.name === 'save-custom-theme').length, 1);
  assert.equal(get('theme-gallery').querySelector('[value=custom-amethyst]').checked, true);
  assert.deepEqual(last(d), { name: 'save-custom-theme', value: {
    name: 'Аметист', base: 'tokyo-night', bg: '#130a23', panel: '#281733', ink: '#eeddff', accent: '#dd88ee',
  } });
});

test('a late theme creation supplies its ID to subsequent edits and Escape flushes the last color', async () => {
  const { d, s, get, dialog, enter, submit } = themeEditorFixture();
  d.render(s);
  get('create-theme').onclick();
  await submit();
  assert.equal(dialog.open, false);
  assert.equal(d.actions.length, 0);
  get('create-theme').onclick();
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const edits = [];
  d.window.artemio.action = async (name, value) => {
    edits.push({ ...value });
    if (edits.length === 1) {
      started.resolve();
      await resume.promise;
    }
    return { ok: true, value: await d.h.run(`action('${name}', ${JSON.stringify(value)})`) };
  };
  enter('name', 'Lavender');
  const saving = vm.runInContext('autosave.flush()', d.context);
  await started.promise;
  enter('name', 'Lavender mist');
  enter('bg-hex', '004477');
  const closing = dialog.oncancel({ preventDefault() {} });
  assert.equal(dialog.open, true);
  resume.resolve();
  assert.equal(await saving, true);
  await closing;
  assert.equal(dialog.open, false);
  const { customThemes, theme } = d.fixture().preferences;
  assert.equal(customThemes.length, 1);
  assert.equal(edits.length, 2);
  assert.equal(edits[0].id, undefined);
  assert.equal(edits[1].id, theme);
  assert.equal(customThemes[0].bg, '#004477');
  assert.equal(customThemes[0].name, 'Lavender mist');
});

test('invalid theme names and colors stay editable and can be discarded without a write', async context => {
  const { d, s, get, dialog, enter, submit } = themeEditorFixture();
  Object.assign(s.preferences, { theme: 'system', uiLocale: 'en' });
  const previous = d.window.matchMedia;
  d.window.matchMedia = () => ({ matches: true, addEventListener() {} });
  context.after(() => { d.window.matchMedia = previous; });
  d.render(s);
  get('create-theme').onclick();
  assert.equal(get('theme-base').value, 'dark');
  const actions = d.actions.length;
  enter('name', '   ');
  await submit();
  assert.equal(get('theme-error').textContent, 'Enter a theme name.');
  enter('name', ' drAcUlA ');
  await submit();
  assert.match(get('theme-error').textContent, /already exists/);
  enter('name', 'New');
  enter('panel-hex', '#f34');
  await submit();
  assert.equal(get('theme-panel-hex').getAttribute('aria-invalid'), 'true');
  assert.equal(dialog.open, true);
  assert.equal(get('theme-discard').hidden, false);
  get('theme-discard').onclick();
  assert.equal(dialog.open, false);
  assert.equal(await vm.runInContext('autosave.flush()', d.context), true);
  assert.equal(d.actions.length, actions);
});

test('saved themes can be filtered, cloned, renamed in place and deleted with confirmation', async () => {
  const { d, s, get, dialog, enter, submit } = themeEditorFixture();
  const saved = { id: 'custom-night', name: 'Blue <i>moon</i>', base: 'nord',
    bg: '#101020', panel: '#202030', ink: '#e6e6ff', accent: '#aaccee' };
  Object.assign(s.preferences, { theme: saved.id, customThemes: [saved] });
  d.h.run(`Object.assign(preferences, ${JSON.stringify(s.preferences)})`);
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    return { ok: true, value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`) };
  };
  d.render(s);
  const mine = get('theme-filters').querySelector('[data-filter=custom]');
  assert.equal(mine.hidden, false);
  mine.onclick();
  const visible = [...get('theme-gallery').children].filter(item => !item.hidden);
  assert.deepEqual(visible.map(item => item.textContent), [saved.name]);
  assert.equal(visible[0].querySelector('i'), null);
  assert.equal(get('theme').value, saved.id);
  get('create-theme').onclick();
  assert.equal(get('theme-base').value, saved.id);
  enter('name', 'New moon');
  await submit();
  assert.deepEqual(last(d), { name: 'save-custom-theme', value: {
    name: 'New moon', base: saved.base, bg: saved.bg, panel: saved.panel, ink: saved.ink, accent: saved.accent,
  } });
  assert.equal(dialog.open, false);
  d.render(await d.h.run(`action('theme', '${saved.id}')`));
  get('edit-theme').onclick();
  assert.equal(get('theme-base').value, saved.base);
  assert.equal(get('theme-name').value, saved.name);
  enter('name', 'Full moon');
  enter('bg-hex', '#101040');
  await submit();
  const edited = { ...saved, name: 'Full moon', bg: '#101040' };
  assert.deepEqual(last(d), { name: 'save-custom-theme', value: edited });
  s.preferences.customThemes = [edited];
  d.render(s);
  assert.equal(get('current-theme').textContent, edited.name);
  assert.equal(d.document.documentElement.style.getPropertyValue('--bg'), edited.bg);
  assert.equal(get('theme-gallery').querySelector('.theme-preview').style.getPropertyValue('--sample-bg'), edited.bg);
  get('edit-theme').onclick();
  d.window.confirm = () => false;
  await get('delete-theme').onclick();
  assert.equal(dialog.open, true);
  assert.equal(last(d).name, 'save-custom-theme');
  d.window.confirm = () => true;
  await get('delete-theme').onclick();
  assert.deepEqual(last(d), { name: 'delete-custom-theme', value: saved.id });
  Object.assign(s.preferences, { theme: saved.base, customThemes: [] });
  d.render(s);
  assert.equal(mine.hidden, true);
  assert.equal(get('edit-theme').hidden, true);
});

test('custom theme cards edit and delete the named theme without selecting it', async () => {
  const { d, get, dialog, enter, submit } = themeEditorFixture();
  d.h.run("preferences.uiLocale = 'ru'");
  d.window.artemio.action = async (name, value) => {
    d.actions.push({ name, value });
    return { ok: true, value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`) };
  };
  d.render(d.fixture());
  d.navigate('appearance');
  get('create-theme').onclick();
  enter('name', 'Моя <i>тема</i>');
  await submit();
  const id = d.fixture().preferences.theme;
  const card = theme => get('theme-gallery').querySelector(`[value="${theme}"]`).closest('.theme-choice');
  const edit = () => card(id).querySelector('[data-edit-theme]');
  const remove = () => card(id).querySelector('[data-delete-theme]');
  assert.ok(edit() && remove());
  assert.equal(card('light').querySelector('button'), null);
  await d.h.run("action('theme', 'light')");
  d.render(await d.h.run("action('accent-color', '#482297')"));
  get('theme-filters').querySelector('[data-filter=custom]').onclick();
  assert.equal(get('edit-theme').hidden, true);
  assert.equal(card(id).hidden, false);
  assert.equal(edit().closest('label'), null);
  assert.equal(remove().closest('label'), null);
  assert.match(edit().getAttribute('aria-label'), /Изменить тему.*Моя <i>тема<\/i>/);
  assert.equal(card(id).querySelector('i'), null);
  edit().onclick();
  assert.equal(dialog.open, true);
  assert.equal(get('theme-name').value, 'Моя <i>тема</i>');
  assert.equal(get('theme-override').hidden, true);
  enter('name', 'Сумерки');
  await vm.runInContext('autosave.flush()', d.context);
  enter('bg-hex', '130A23');
  await submit();
  assert.equal(dialog.open, false);
  const prefs = d.fixture().preferences;
  assert.equal(prefs.customThemes.length, 1);
  assert.equal(prefs.customThemes[0].id, id);
  assert.equal(prefs.customThemes[0].name, 'Сумерки');
  assert.equal(prefs.customThemes[0].bg, '#130a23');
  assert.equal(prefs.theme, 'light');
  assert.equal(prefs.accentColor, '#482297');
  assert.equal(card('light').hidden, true);
  assert.equal(card(id).querySelector('.theme-name').textContent, 'Сумерки');
  assert.match(remove().getAttribute('aria-label'), /Удалить тему.*Сумерки/);
  d.window.confirm = message => {
    assert.equal(message, 'Удалить тему «Сумерки»?');
    return false;
  };
  await remove().onclick();
  assert.equal(last(d).name, 'save-custom-theme');
  d.window.confirm = () => true;
  await remove().onclick();
  assert.deepEqual(last(d), { name: 'delete-custom-theme', value: id });
  assert.deepEqual(d.fixture().preferences.customThemes, []);
  assert.equal(get('theme-gallery').querySelector('[data-delete-theme]'), null);
  assert.equal(card('light').querySelector('input').checked, true);
  assert.equal(card('light').hidden, false);
  assert.equal(d.fixture().preferences.accentColor, '#482297');
});

function themeTransferFixture() {
  const d = dashboard(), s = d.fixture();
  const get = id => d.document.getElementById(id);
  const dialog = get('theme-transfer'), options = get('theme-transfer-options');
  const boxes = () => [...options.querySelectorAll('input')];
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  choose(get('theme'), '', true);
  const a = { id: 'custom-blue', name: 'Blue <i>moon</i>', base: 'nord',
    bg: '#101020', panel: '#202030', ink: '#e6e6ff', accent: '#aaccee' };
  const b = { ...a, id: 'custom-ice', name: 'Ice', base: 'light', bg: '#fafaff', ink: '#101020' };
  const replies = {};
  const action = d.window.artemio.action;
  d.window.artemio.action = async (command, value) => {
    const result = await action(command, value);
    return replies[command] || result;
  };
  return { d, s, get, dialog, options, boxes, replies, a, b };
}

test('theme export shares only selected saved IDs and retains the selection after cancelling the file picker', async () => {
  const { d, s, get, dialog, options, boxes, replies, a, b } = themeTransferFixture();
  d.render(s);
  assert.equal(get('export-themes').disabled, true);
  assert.equal(get('import-themes').disabled, false);
  Object.assign(s.preferences, { theme: b.id, customThemes: [a, b], uiLocale: 'ru' });
  d.render(s);
  assert.equal(get('export-themes').disabled, false);
  get('export-themes').onclick();
  assert.equal(dialog.open, true);
  assert.equal(get('theme-transfer-title').textContent, 'Экспорт тем');
  assert.deepEqual(boxes().map(box => box.checked), [false, true]);
  assert.equal(options.querySelector('i'), null);
  assert.equal(options.querySelectorAll('.theme-file-colors span').length, 8);
  const confirm = get('theme-transfer-confirm');
  replies['export-themes'] = { ok: true, value: false };
  await confirm.onclick();
  assert.equal(dialog.open, true);
  assert.deepEqual(last(d), { name: 'export-themes', value: { ids: [b.id] } });
  get('theme-transfer-all').onclick();
  assert.deepEqual(boxes().map(box => box.checked), [true, true]);
  get('theme-transfer-all').onclick();
  assert.equal(confirm.disabled, true);
  get('theme-transfer-all').onclick();
  replies['export-themes'] = { ok: true, value: true };
  await confirm.onclick();
  assert.deepEqual(last(d), { name: 'export-themes', value: { ids: [a.id, b.id] } });
  assert.equal(dialog.open, false);
  assert.match(get('theme-transfer-status').textContent, /JSON/);
});

test('theme import previews conflicts and skips duplicates without switching theme or accent', async () => {
  const { d, s, get, dialog, options, boxes, replies, a, b } = themeTransferFixture();
  Object.assign(s.preferences, { theme: 'nord', accentColor: '#f0d7ba', customThemes: [a] });
  d.render(s);
  const c = { ...a, id: 'custom-new', bg: '#111133', targetName: a.name + ' (2)' };
  const token = 'selection';
  replies['preview-theme-import'] = { ok: true, value: {
    token, themes: [{ ...a, id: 'custom-existing', existing: true }, b, c],
  } };
  get('theme-search').value = 'unrelated';
  await get('import-themes').onclick();
  assert.equal(dialog.open, true);
  assert.equal(boxes()[0].disabled, true);
  assert.deepEqual(boxes().map(box => box.checked), [false, true, true]);
  assert.ok(options.textContent.includes(c.targetName));
  assert.equal(options.querySelector('i'), null);
  boxes()[1].checked = false;
  options.onchange();
  d.render(s);
  assert.equal(boxes()[1].checked, false);
  const imported = { ...a, id: 'custom-imported', name: c.targetName, bg: c.bg };
  const snapshot = { preferences: { ...s.preferences, customThemes: [a, imported] } };
  replies['import-themes'] = { ok: true, value: { added: 1, skipped: 0, snapshot } };
  await get('theme-transfer-confirm').onclick();
  assert.deepEqual(last(d), { name: 'import-themes', value: { token, ids: [c.id] } });
  assert.equal(dialog.open, false);
  assert.equal(get('theme-search').value, '');
  const visible = [...get('theme-gallery').children].filter(item => !item.hidden);
  assert.deepEqual(visible.map(item => item.textContent), [a.name, imported.name]);
  assert.equal(get('theme').value, 'nord');
  assert.equal(get('accent-color').value, '#f0d7ba');
  assert.match(get('theme-transfer-status').textContent, /Themes added · 1/);
});

test('invalid theme files, existing themes and Escape never call the import action', async () => {
  const { d, s, get, dialog, replies, a } = themeTransferFixture();
  d.render(s);
  replies['preview-theme-import'] = { ok: false, error: 'Invalid theme file' };
  await get('import-themes').onclick();
  assert.ok(!dialog.open);
  assert.equal(get('theme-transfer-status').textContent, 'Invalid theme file');
  replies['preview-theme-import'] = { ok: true, value: null };
  await get('import-themes').onclick();
  assert.equal(get('theme-transfer-status').hidden, true);
  replies['preview-theme-import'] = { ok: true, value: { token: 'preview', themes: [{ ...a, existing: true }] } };
  await get('import-themes').onclick();
  assert.equal(get('theme-transfer-confirm').disabled, true);
  await dialog.oncancel({ preventDefault() {} });
  assert.deepEqual(last(d), { name: 'cancel-theme-import', value: 'preview' });
  assert.equal(dialog.open, false);
  assert.ok(!d.actions.some(item => item.name === 'import-themes'));
});

test('theme search combines a scheme with a name, and the current theme button clears both', () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.theme = 'dracula';
  d.render(s);
  const get = id => d.document.getElementById(id);
  const search = get('theme-search');
  const results = () => [...get('theme-gallery').children].filter(label => !label.hidden).map(label => label.textContent);
  const find = value => { search.value = value; search.oninput(); return results(); };
  assert.equal(find('artemio').length, 6);
  assert.deepEqual(find('christmas'), ['Christmas']);
  assert.equal(find('rose pine').length, 3);
  assert.deepEqual(find('frappe'), ['Catppuccin Frappé']);
  assert.equal(find('Tokyo Night').length, 4);
  get('theme-filters').querySelector('[data-filter=light]').onclick();
  assert.deepEqual(results(), ['Tokyo Night Day']);
  assert.deepEqual(find('nord'), []);
  assert.equal(get('no-themes').hidden, false);
  assert.equal(get('current-theme').textContent, 'Dracula');
  get('current-theme').onclick();
  assert.equal(search.value, '');
  assert.equal(get('no-themes').hidden, true);
  assert.equal(results().length, 85);
});

test('appearance controls use the same settings as the floating panel', async () => {
  const d = dashboard();
  const get = id => d.document.getElementById(id);
  const s = d.fixture();
  d.render(s);
  const swatch = get('accent-presets').querySelector('input');
  await swatch.onchange();
  assert.deepEqual(last(d), { name: 'accent-color', value: swatch.value });
  get('accent-color').value = '#abcdef';
  await get('accent-color').onchange();
  assert.deepEqual(last(d), { name: 'accent-color', value: '#abcdef' });
  for (const [id, key, value, suffix] of [
    ['panel-opacity', 'panelOpacity', 65, '%'], ['answer-size', 'answerFontSize', 19, ' px'],
  ]) {
    get(id).value = String(value);
    get(id).oninput();
    d.render(s);
    assert.equal(get(id + '-value').textContent, value + suffix);
    await get(id).onchange();
    assert.deepEqual(last(d), { name: 'widget-preferences', value: { [key]: value } });
    s.preferences[key] = value + 1;
    d.render(s);
    assert.equal(get(id + '-value').textContent, value + 1 + suffix);
  }
});

test('language pickers share the catalog but keep independent settings', async () => {
  const d = dashboard();
  const { interfaceLocales, translator } = require('../src/shared/i18n.js');
  const { prompt } = require('../src/prompts/registry.cjs');
  const options = id => Array.from(d.document.getElementById(id).options, item => item.value);
  d.h.run("Object.assign(preferences, { language: 'Interface', speechToText: 'whisper', whisperLanguage: 'it' })");
  for (const { id, name, responseLanguage } of interfaceLocales) {
    const snapshot = await d.h.run(`action('ui-locale', ${JSON.stringify(id)})`);
    d.render(snapshot);
    assert.equal(d.document.documentElement.lang, id);
    assert.equal(d.document.querySelector(`#ui-locale option[value="${id}"]`).textContent, name);
    assert.equal(snapshot.preferences.language, 'Interface');
    assert.equal(snapshot.preferences.whisperLanguage, 'it');
    assert.equal(snapshot.preferences.baseInstructions, prompt('system/base', id));
    assert.equal(d.document.querySelector('#language option[value="Interface"]').textContent, translator(id)('Same as interface'));
    assert.ok(options('language').includes(responseLanguage));
  }
  assert.deepEqual(options('language'), ['Auto', 'Interface', ...interfaceLocales.map(item => item.responseLanguage)]);
  assert.deepEqual(options('whisper-language'), ['auto', ...interfaceLocales.filter(item => item.whisper).map(item => item.id)]);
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

test('autosaving Russian settings preserves defaults and stores custom edits verbatim', async () => {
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
  $('mode-notes-template').oninput();
  $('base-instructions').value = 'My base instructions';
  $('base-instructions').oninput();
  assert.equal(await vm.runInContext('autosave.flush()', d.context), true);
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
  const row = $('provider-chat-rows').firstElementChild;
  assert.equal(row.textContent, antigravity ? '<Project chat> (Antigravity Desktop)' : '<Project chat>');
  const radio = row.querySelector('input');
  assert.equal(radio.value, target.id);
  $('provider-chat-recent').onchange({ target: radio });
  assert.equal($('provider-chat-id').value, '');
  await $('provider-chat-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(last(d), { name: `use-${providerId}-chat`, value: providerId === 'antigravity' ? { id: target.id, home: '/profile' } : target.id });
  assert.equal($('provider-chat-current').textContent, `Sending to ${providerId === 'claude' ? 'Claude Code' : provider}: <Project chat>`);
  assert.equal($('start-new').hidden, false);
});

test('The chat picker sorts by activity, searches titles and combines project and calendar filters', async () => {
  const d = dashboard();
  const s = d.fixture();
  const $ = name => d.document.getElementById('provider-chat-' + name);
  const ids = () => Array.from($('rows').querySelectorAll('input'), radio => radio.value);
  const change = (name, value) => { choose($(name), value, true); $(name).onchange(); };
  const daysAgo = days => {
    const date = new Date();
    return date.setDate(date.getDate() - days);
  };
  const chats = [
    { id: 'old', title: 'Отчёт 2', cwd: '/a/repo', updatedAt: daysAgo(29) },
    { id: 'unknown', title: 'Без даты', cwd: '/b/repo' },
    { id: 'other', title: 'Project', cwd: '/отчет', updatedAt: daysAgo(3) },
    { id: 'today', title: 'Отчёт 10', cwd: '/b/repo', updatedAt: Date.now() },
    { id: 'week', title: 'Отчёт 1', cwd: '/a/repo', updatedAt: daysAgo(6) },
  ];
  d.window.artemio.action = async name => {
    d.actions.push(name);
    return { ok: true, value: chats };
  };
  s.preferences.uiLocale = 'ru';
  d.render(s);
  const panel = d.document.getElementById('provider-chats');
  panel.open = true;
  await panel.ontoggle();
  assert.deepEqual(ids(), ['today', 'other', 'week', 'old', 'unknown']);
  assert.equal($('project').hidden, false);
  assert.match($('project').textContent, /\/a\/repo/);
  assert.equal($('source').hidden, true);
  assert.equal($('reset').hidden, true);
  assert.ok($('rows').querySelector('small').textContent);
  $('recent').onchange({ target: $('rows').querySelector('input') });
  $('search').value = ' ОТЧЕТ ';
  $('search').oninput();
  assert.deepEqual(ids(), ['today', 'week', 'old']);
  assert.equal(d.document.getElementById('use-provider-chat').disabled, false);
  change('period', '7');
  change('project', '/a/repo');
  assert.deepEqual(ids(), ['week']);
  assert.equal(d.document.getElementById('use-provider-chat').disabled, true);
  await $('form').onsubmit({ preventDefault() {} });
  change('period', '1');
  assert.deepEqual(ids(), []);
  assert.equal($('list-status').textContent, 'Чаты не найдены.');
  change('period', '30');
  change('project', '');
  change('sort', 'title');
  assert.deepEqual(ids(), ['week', 'old', 'today']);
  change('sort', 'oldest');
  assert.deepEqual(ids(), ['old', 'week', 'today']);
  $('reset').onclick();
  assert.equal($('search').value, '');
  assert.deepEqual(ids(), ['today', 'other', 'week', 'old', 'unknown']);
  assert.equal($('reset').hidden, true);
  assert.deepEqual(d.actions, ['list-codex-chats']);
});

test('Chat title search includes unloaded rows and Antigravity mixes both sources by activity', async () => {
  const d = dashboard();
  const $ = name => d.document.getElementById('provider-chat-' + name);
  const s = { ...d.fixture(), selectedProvider: 'antigravity', connectedAntigravityProfile: '/profile' };
  const chats = Array.from({ length: 60 }, (_, i) => ({
    id: 'chat-' + i, title: 'Title ' + i, updatedAt: Date.now() - i * 1000, ...(i % 2 && { source: 'desktop' }),
  }));
  d.window.artemio.action = async () => ({ ok: true, value: [...chats].reverse() });
  d.render(s);
  const panel = d.document.getElementById('provider-chats');
  panel.open = true;
  await panel.ontoggle();
  assert.equal($('rows').firstElementChild.querySelector('input').value, 'chat-0');
  assert.equal($('source').hidden, false);
  assert.equal($('more').hidden, false);
  assert.doesNotMatch($('rows').textContent, /Title 59/);
  $('search').value = 'title 59';
  $('search').oninput();
  assert.match($('rows').textContent, /Title 59/);
  assert.equal($('more').hidden, true);
  choose($('source'), 'cli', true);
  $('source').onchange();
  assert.equal($('recent').hidden, true);
  choose($('source'), 'desktop', true);
  $('source').onchange();
  assert.equal($('rows').childElementCount, 1);
  $('reset').onclick();
  $('more').onclick();
  assert.equal($('rows').childElementCount, 60);
  assert.equal($('more').hidden, true);
  $('search').value = 'Title 10';
  $('search').oninput();
  d.render({ ...s, account: { email: 'another@example.org' } });
  assert.equal($('search').value, '');
  assert.equal($('rows').childElementCount, 0);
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

test('profile memory controls are separate from imported files and scoped to the edited profile', async () => {
  const { view, state, render, byId } = materialsView();
  state.knowledgeDocuments = [{ id: 'note', profileId:'global', memory:true, enabled:true, name:'SQLite <b>', chars:18, updatedAt:Date.now() }];
  render();
  view.navigate('materials');
  const list = byId('profile-memory-list');
  assert.match(list.textContent, /SQLite <b>/);
  assert.equal(list.querySelector('b'), null);
  assert.equal(byId('knowledge-list').querySelector('[data-link-file]'), null);
  assert.equal(byId('knowledge-list').querySelector('.file-icon'), null);
  const checkbox = list.querySelector('input');
  checkbox.checked = false;
  await list.onchange({target:checkbox});
  assert.deepEqual(last(view), {name:'save-memory',value:{profileId:'global',id:'note',enabled:false}});
  byId('add-memory').onclick();
  byId('profile-memory-body').value = 'We chose SQLite.';
  byId('profile-memory-body').oninput();
  await vm.runInContext('autosave.flush()', view.context);
  assert.deepEqual(last(view), {name:'save-memory',value:{profileId:'global',name:'',text:'We chose SQLite.'}});
  await list.onclick({target:list.querySelector('[data-memory-remove]')});
  assert.deepEqual(last(view), {name:'remove-knowledge-document',value:'note'});
});

test('version 0.1.0 uses the usual minor release label and GitHub notes fallback', () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  const release = { version: '0.1.0', published: '2026-12-17', notes: '' };
  s.updates = { github: true, phase: 'current', version: '0.1.0', history: [release] };
  d.render(s);
  const list = d.document.getElementById('release-list');
  assert.equal(list.querySelector('summary span').textContent, 'Новые возможности');
  assert.equal(list.querySelector('p').textContent, 'К этой версии нет описания.');
  release.notes = 'Добавили расшифровку встреч.';
  d.render(s);
  assert.equal(list.querySelector('p').textContent, release.notes);
});

test('GitHub update notice opens localized notes by version, postpones and locks installation during a session', () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  s.updates = { github: true, phase: 'available', kind: 'mac', version: '0.1.0', next: '0.2.0', size: 1024 ** 2,
    history: [
      { version: '0.2.0', notes: 'Поиск <img src=x>', published: '2026-03-02' },
      { version: '0.1.1', notes: 'Запись', published: '2026-03-01' },
    ] };
  const $ = id => d.document.getElementById(id);
  d.render(s);
  assert.equal($('update-banner').hidden, false);
  assert.match($('update-ready').textContent, /0\.2\.0/);
  $('update-later').click();
  d.render(s);
  assert.equal($('update-banner').hidden, true);
  d.render({ ...s, updates: { ...s.updates, next: '0.2.1' } });
  assert.equal($('update-banner').hidden, false);
  $('update-ready').click();
  d.render({ ...s, sessionRunning: true });
  assert.equal($('page-settings').hidden, false);
  assert.equal($('update-banner').hidden, true);
  assert.equal($('install-update').disabled, true);
  assert.equal($('check-updates').disabled, false);
  assert.equal($('release-history').open, true);
  const versions = $('release-list').querySelectorAll('details');
  assert.match(versions[0].textContent, /0\.2\.0Новые возможности.*Поиск <img src=x>/);
  assert.match(versions[1].textContent, /0\.1\.1Исправления.*Запись/);
  assert.equal($('release-list').querySelector('img'), null);
  versions[1].open = true;
  d.render(s);
  assert.equal($('release-list').lastElementChild.open, true);
  assert.equal($('install-update').disabled, false);
  $('install-update').click();
  assert.deepEqual(last(d), { name: 'install-update', value: '0.2.0' });
  d.render({ ...s, updates: { ...s.updates, phase: 'downloading', progress: 42 } });
  assert.equal($('install-update').hidden, true);
  assert.equal($('update-progress').value, 42);
  d.render({ ...s, updates: { ...s.updates, phase: 'manual' } });
  assert.equal($('install-update').hidden, true);
  assert.equal($('open-releases').hidden, false);
});

test('a failed match verifier leaves semantic search available and an incomplete index offers a retry', () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  state.preferences.uiLocale = 'en';
  state.knowledgeIndexStatus = 'ready';
  state.knowledgeRerankerStatus = 'unavailable';
  d.render(state);
  d.document.querySelector('[data-page="materials"]').click();
  assert.match($('knowledge-index-status').textContent, /retry automatically/);
  assert.equal($('retry-knowledge-index').hidden, true);
  d.render({ ...state, knowledgeRerankerStatus: 'ready' });
  assert.match($('knowledge-index-status').textContent, /verification are ready/);
  d.render({ ...state, knowledgeIndexStatus: 'partial' });
  assert.equal($('retry-knowledge-index').hidden, false);
  assert.match($('knowledge-index-status').textContent, /available documents/);
});

test('knowledge folders follow the edited profile and preserve expanded branches across updates and locale changes', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  state.materialProfiles.push({ id: 'course', name: 'Course' });
  state.knowledgeDocuments = [
    { id: 'a', name: 'example.md', folderPath: 'матан/модуль 2/<b>лекции', profileId:'course', chars: 30 },
    { id: 'b', name: 'example.md', folderPath: 'матан/модуль 10', profileId:'course', chars: 60 },
    { id: 'x', name: 'other.md', folderPath: 'Private', profileId:'global', chars: 1 },
  ];
  state.preferences.uiLocale = 'ru';
  d.render(state);
  d.document.querySelector('[data-page="materials"]').click();
  choose($('materials-select'), 'course');
  $('materials-select').onchange();
  assert.equal($('add-knowledge-folder').textContent, 'Добавить папку…');
  await $('add-knowledge-folder').onclick();
  assert.deepEqual(last(d), { name: 'add-knowledge-folder', value: 'course' });
  const list = $('knowledge-list');
  assert.equal(list.querySelector('b'), null);
  assert.doesNotMatch(list.textContent, /Private/);
  assert.match(list.querySelector('summary').textContent, /матан2 файла/);
  assert.deepEqual([...list.querySelectorAll('details')].map(el => el.dataset.folder),
    ['матан', 'матан/модуль 2', 'матан/модуль 2/<b>лекции', 'матан/модуль 10']);
  list.querySelector('details').setAttribute('open', '');
  state.preferences.uiLocale = 'en';
  state.importingKnowledge = true;
  state.knowledgeImport = { processed: 1, total: 3 };
  d.render(state);
  assert.equal($('add-knowledge-folder').disabled, true);
  assert.equal($('knowledge-import-status').textContent, 'Files processed: 1 of 3');
  await $('stop-knowledge-import').onclick();
  assert.equal(last(d).name, 'stop-knowledge-import');
  state.importingKnowledge = false;
  delete state.knowledgeImport;
  d.render(state);
  assert.equal($('add-knowledge-folder').textContent, 'Add folder…');
  assert.ok(list.querySelector('details[open]'));
  assert.match(list.querySelector('summary').textContent, /2 files/);
  const root = list.querySelector('[data-toggle-folder="матан"]');
  assert.equal(root.checked, true);
  state.knowledgeDocuments[0].enabled = false;
  d.render(state);
  assert.equal(root.indeterminate, true);
  root.checked = false;
  await root.onchange();
  assert.deepEqual(last(d), { name: 'set-knowledge-folder-enabled', value: { profileId:'course', folderPath:'матан', enabled:false } });
  await list.onclick({ target: list.querySelector('[data-remove-folder="матан/модуль 2"]') });
  assert.deepEqual(last(d), { name: 'remove-knowledge-folder', value: { profileId:'course', folderPath:'матан/модуль 2' } });
});

test('Obsidian uses the edited profile and identifies vaults and unavailable notes in both languages', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  state.materialProfiles.push({ id:'team', name:'Team' });
  state.preferences.uiLocale = 'ru';
  state.knowledgeDocuments = [{ id:'n', name:'Plan.md', profileId:'team', folderPath:'Vault/Daily', chars:12,
    linked:true, obsidian:true, unavailable:true }];
  d.render(state);
  d.document.querySelector('[data-page="materials"]').click();
  choose($('materials-select'), 'team');
  $('materials-select').onchange();
  assert.equal($('connect-obsidian').textContent, 'Подключить Obsidian…');
  await $('connect-obsidian').onclick();
  assert.deepEqual(last(d), { name:'connect-obsidian', value:'team' });
  const list = $('knowledge-list');
  assert.equal(list.querySelectorAll('.obsidian-vault').length, 1);
  assert.match(list.querySelector('.obsidian-vault').textContent, /VaultObsidian · 1 файл/);
  assert.match(list.textContent, /Заметка недоступна и исключена из поиска/);
  state.preferences.uiLocale = 'en';
  state.importingKnowledge = true;
  d.render(state);
  assert.equal($('connect-obsidian').disabled, true);
  assert.equal($('connect-obsidian').textContent, 'Connect Obsidian…');
  assert.match(list.textContent, /Note unavailable. Excluded from search/);
  state.importingKnowledge = false;
  state.knowledgeDocuments[0].linked = false;
  d.render(state);
  assert.match($('knowledge-sync-status').textContent, /Connect Obsidian/);
  assert.doesNotMatch($('knowledge-sync-status').textContent, /Add folder/);
});

test('meeting autosave chooses a vault in the edited profile and keeps automatic generation separate', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  state.preferences.uiLocale = 'ru';
  const vault = { id:'vault1', name:'Команда', saveMeetings:false, notesFolder:'Artemio/Meetings' };
  state.materialProfiles.push({ id:'team', name:'Team', obsidianVaults:[vault, { id:'other', name:'Archive' }] });
  d.render(state);
  d.document.querySelector('[data-page="materials"]').click();
  assert.equal($('obsidian-saving').hidden, true);
  choose($('materials-select'), 'team');
  $('materials-select').onchange();
  assert.equal($('obsidian-saving').hidden, false);
  assert.equal($('obsidian-generation').hidden, true);
  const select = $('obsidian-meeting-vault');
  assert.deepEqual([...select.querySelectorAll('option')].map(el => el.textContent), ['Отключено','Команда','Archive']);
  assert.equal($('knowledge-list').querySelectorAll('summary.obsidian-vault').length, 2);
  choose(select, 'vault1', true);
  await select.onchange();
  assert.deepEqual(last(d), { name:'obsidian-meeting-vault', value:{ profileId:'team', vaultId:'vault1' } });
  vault.saveMeetings = true;
  d.render(state);
  assert.equal($('obsidian-generation').hidden, false);
  assert.equal($('obsidian-notes-folder').textContent, 'Artemio/Meetings');
  assert.equal($('obsidian-tasks-folder').textContent, 'Вместе с конспектом');
  assert.equal($('reset-obsidian-tasks').hidden, true);
  const taskNotes = $('obsidian-task-notes');
  assert.equal(taskNotes.checked, false);
  taskNotes.checked = true;
  await taskNotes.onchange();
  assert.deepEqual(last(d), {name:'obsidian-task-notes', value:{profileId:'team', vaultId:'vault1', enabled:true}});
  vault.individualTasks = true;
  d.render(state);
  assert.equal($('obsidian-tasks-folder').textContent, 'В папке с конспектами');
  for (const kind of ['notes', 'tasks']) {
    await $('choose-obsidian-' + kind).onclick();
    assert.deepEqual(last(d), {name:'obsidian-meeting-folder', value:{profileId:'team', vaultId:'vault1', kind, reset:false}});
  }
  Object.assign(vault, {notesFolder:'', customNotesFolder:true, tasksFolder:'Проекты/Задачи'});
  d.render(state);
  assert.equal($('obsidian-notes-folder').textContent, 'Корень хранилища');
  assert.equal($('obsidian-tasks-folder').textContent, 'Проекты/Задачи');
  for (const kind of ['tasks', 'notes']) {
    assert.equal($('reset-obsidian-' + kind).hidden, false);
    await $('reset-obsidian-' + kind).onclick();
    assert.deepEqual(last(d), {name:'obsidian-meeting-folder', value:{profileId:'team', vaultId:'vault1', kind, reset:true}});
  }
  $('obsidian-auto-notes').checked = true;
  await $('obsidian-auto-notes').onchange();
  assert.deepEqual(last(d), {name:'preferences', value:{ autoNotes:true }});
  state.preferences.autoNotes = true;
  state.preferences.uiLocale = 'en';
  d.render(state);
  assert.equal(select.value, 'vault1');
  assert.equal($('obsidian-auto-notes').checked, true);
  assert.equal($('auto-notes').checked, true);
  assert.match($('obsidian-saving-help').textContent, /separate checklist/);
  assert.equal(taskNotes.checked, true);
  assert.match($('obsidian-task-notes-help').textContent, /link to the meeting note/);
  assert.equal($('reset-obsidian-tasks').textContent, 'Same folder as meeting notes');
  assert.equal($('obsidian-notes-folder').textContent, 'Vault root');
  assert.equal($('obsidian-tasks-folder').textContent, 'Проекты/Задачи');
  select.value = '';
  await select.onchange();
  assert.deepEqual(last(d), { name:'obsidian-meeting-vault', value:{ profileId:'team', vaultId:'' } });
});

test('knowledge base shows automatic updates, unavailable copies and legacy linking in both languages', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  state.preferences.uiLocale = 'ru';
  state.knowledgeDocuments = [
    { id: 'a', name: 'one.md', folderPath:'архив', profileId:'global', chars: 30, linked:true, unavailable:true },
    { id: 'b', name: 'two.md', profileId:'global', chars: 60 },
    { id: 'c', name: 'three.md', folderPath:'матан', profileId:'global', chars: 1 },
  ];
  d.render(state);
  d.document.querySelector('[data-page="materials"]').click();
  assert.match($('knowledge-sync-status').textContent, /автоматически/);
  assert.match($('knowledge-sync-status').textContent, /Добавить папку/);
  assert.match($('knowledge-list').textContent, /Оригинал недоступен/);
  const buttons = $('knowledge-list').querySelectorAll('[data-link-file]');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].textContent, 'Связать с файлом…');
  await buttons[0].onclick();
  assert.deepEqual(last(d), { name: 'link-knowledge-file', value: { profileId: 'global', id: 'b' } });
  state.preferences.uiLocale = 'en';
  state.knowledgeDocuments[1].linked = state.knowledgeDocuments[2].linked = true;
  d.render(state);
  assert.match($('knowledge-sync-status').textContent, /automatically/);
  assert.doesNotMatch($('knowledge-sync-status').textContent, /Add folder/);
  assert.match($('knowledge-list').textContent, /Original unavailable/);
  assert.equal($('knowledge-list').querySelector('[data-link-file]'), null);
});

test('dashboard hides Saved two seconds after the latest save and keeps errors visible', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const d = dashboard();
  const state = d.fixture();
  state.preferences.uiLocale = 'ru';
  d.render(state);
  const status = d.document.getElementById('autosave-status');
  const input = d.document.getElementById('custom-window-title');
  const save = value => {
    input.value = value;
    input.oninput({ target: input });
    return input.onchange();
  };
  await save('A');
  t.mock.timers.tick(1000);
  await save('B');
  t.mock.timers.tick(1999);
  assert.equal(status.textContent, 'Сохранено');
  assert.equal(status.hidden, false);
  t.mock.timers.tick(1);
  assert.equal(status.hidden, true);
  state.preferences.uiLocale = 'en';
  d.render(state);
  assert.equal(status.hidden, true);

  await save('C');
  d.window.artemio.action = async () => ({ ok: false });
  await save('D');
  t.mock.timers.tick(3000);
  assert.equal(status.textContent, 'Changes not saved');
  assert.equal(status.hidden, false);
});

test('quick reply edits survive stale snapshots and save automatically on navigation and after an answer', async () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  d.render({ ...s, busy: true });
  const reply = d.document.getElementById('quick-reply-0');
  const status = d.document.getElementById('autosave-status');
  const change = value => {
    reply.value = value;
    reply.dispatchEvent(new d.window.Event('input', { bubbles: true }));
  };
  change('Часть');
  change('Точный текст');
  assert.equal(await vm.runInContext('autosave.flush()', d.context), false);
  assert.equal(d.actions.length, 0);
  assert.match(status.textContent, /Ожидание/);
  d.render(s);
  await new Promise(setImmediate);
  assert.equal(d.document.getElementById('quick-reply-0'), reply);
  assert.equal(last(d).value.quickReplies[0], 'Точный текст');
  assert.equal(status.textContent, 'Сохранено');
  change('');
  d.navigate('modes');
  await new Promise(setImmediate);
  assert.equal(last(d).value.quickReplies[0], '');
  const count = d.actions.length;
  await d.document.getElementById('save-quick-replies').onclick();
  assert.equal(d.actions.length, count, 'manual save does not duplicate a completed autosave');
});

test('recorded shortcuts apply immediately, Esc leaves the current shortcut in place', async () => {
  const d = dashboard();
  d.render(d.fixture());
  const button = d.document.querySelector('[data-shortcut="listen"]');
  const record = async value => {
    d.window.artemio.recordShortcut = async () => value;
    button.click();
    await new Promise(setImmediate);
  };
  await record('Control+Alt+J');
  assert.equal(last(d).name, 'preferences');
  assert.equal(last(d).value.shortcuts.listen, 'Control+Alt+J');
  await record(null);
  assert.equal(d.actions.length, 1);
  assert.equal(button.dataset.accelerator, 'Control+Alt+J');
  await record('');
  assert.equal(last(d).value.shortcuts.listen, '');
  const count = d.actions.length;
  await d.document.getElementById('save-shortcuts').onclick();
  assert.equal(d.actions.length, count, 'manual save does not duplicate a completed autosave');
});

test('automatic memory controls follow the profile being edited and saved entries remain editable', async () => {
  const { view, state, render, byId } = materialsView();
  state.materialProfiles.push({id:'team', name:'Team', automaticMemory:true});
  state.knowledgeDocuments = [{id:'m', profileId:'team', memory:true, automatic:true, enabled:true, name:'We use SQLite.', chars:14}];
  render();
  view.navigate('materials');
  const box = byId('automatic-memory');
  assert.equal(box.checked, false);
  choose(byId('materials-select'), 'team');
  await byId('materials-select').onchange();
  assert.equal(box.checked, true);
  box.checked = false;
  await box.onchange();
  assert.deepEqual(last(view), {name:'automatic-memory',value:{profileId:'team', enabled:false}});
  const list = byId('profile-memory-list');
  assert.match(list.textContent, /Saved automatically/);
  const calls = [];
  view.window.artemio.action = async (name, value) => {
    calls.push({name, value:JSON.parse(JSON.stringify(value))});
    return {ok:true, value:name === 'memory-text' ? 'We use SQLite.' : undefined};
  };
  await list.onclick({target:list.querySelector('[data-memory-edit]')});
  assert.equal(byId('profile-memory-name').value, '');
  assert.equal(byId('profile-memory-body').value, 'We use SQLite.');
  byId('profile-memory-body').value = 'We use PostgreSQL.';
  byId('profile-memory-body').oninput();
  await vm.runInContext('autosave.flush()', view.context);
  assert.deepEqual(calls, [
    {name:'memory-text', value:'m'},
    {name:'save-memory', value:{profileId:'team',id:'m',name:'',text:'We use PostgreSQL.'}},
  ]);
});

test('opting into automatic memory during profile creation never enables it for Global', async () => {
  const d = dashboard();
  const get = id => d.document.getElementById(id);
  d.window.artemio.action = async (name, value) => ({ ok:true, value:await d.h.run(
    `action(${JSON.stringify(name)}, ${JSON.stringify(value)})`,
  ) });
  d.render(d.fixture());
  d.navigate('materials');
  get('new-material-profile').click();
  get('material-profile-name').value = 'New team';
  get('material-profile-name').oninput();
  get('automatic-memory').checked = true;
  await get('automatic-memory').onchange();
  const profiles = d.fixture().materialProfiles;
  assert.ok(!profiles[0].automaticMemory);
  assert.equal(profiles.find(profile => profile.name === 'New team').automaticMemory, true);
});

test('Dashboard UI searches localized settings across tabs without changing their values', () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  d.render(s);
  d.navigate('settings');
  const $ = id => d.document.getElementById(id);
  const input = $('settings-search');
  const results = $('settings-results');
  const key = name => input.onkeydown({ key: name, preventDefault() {} });
  input.value = 'МОДЕЛЬ';
  input.oninput();
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.match(results.firstElementChild.textContent, /^МодельАккаунт/);
  const first = input.getAttribute('aria-activedescendant');
  key('ArrowDown');
  const second = input.getAttribute('aria-activedescendant');
  assert.notEqual(first, second);
  d.render(s);
  assert.equal(input.getAttribute('aria-activedescendant'), second);
  key('ArrowUp');
  let focused = false;
  $('answer-model').focus = () => { focused = true; };
  key('Enter');
  assert.equal(focused, true);
  assert.equal(d.document.querySelector('[data-settings=account]').getAttribute('aria-current'), 'page');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  assert.equal(input.value, '');
  assert.ok(d.actions.every(action => action.name === 'sources'));

  $('api-key').value = 'private-test-input';
  for (const query of ['private-test-input', 'Ключ API']) {
    input.value = query;
    input.oninput();
    assert.equal(results.hidden, true);
    assert.equal($('settings-empty').hidden, false);
    key('Escape');
    assert.equal(input.value, '');
    assert.equal($('settings-empty').hidden, true);
  }
});

test('empty settings search browses sections, preserves selection and closes on Escape', () => {
  const d = dashboard();
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  d.render(s);
  d.navigate('settings');
  const $ = id => d.document.getElementById(id);
  const input = $('settings-search');
  const key = name => input.onkeydown({ key: name, preventDefault() {} });
  assert.equal($('settings-popover').hidden, true);
  key('ArrowDown');
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  const options = [...$('settings-results').children];
  assert.equal(options[0].textContent, 'Обновления приложенияОсновные');
  assert.equal(options[1].textContent, 'ИнтерфейсОсновные');
  assert.ok(options.some(item => item.textContent === 'Модель для ответовАккаунт'));
  key('ArrowDown');
  d.render(s);
  assert.equal(input.getAttribute('aria-activedescendant'), options[1].id);
  key('Escape');
  d.render(s);
  assert.equal($('settings-popover').hidden, true);
  input.onclick();
  key('ArrowDown');
  key('ArrowDown');
  key('Enter');
  assert.equal($('settings-permissions-title').hasAttribute('data-found'), true);
  assert.equal(input.getAttribute('aria-expanded'), 'false');
});

test('settings find words in the section and field, highlight them and focus the actual control', () => {
  const d = dashboard();
  const s = d.fixture();
  const $ = id => d.document.getElementById(id);
  s.preferences.uiLocale = 'ru';
  d.render(s);
  d.navigate('account');
  const input = $('settings-search');
  input.value = '  звук   МИКР ';
  input.oninput();
  const first = $('settings-results').firstElementChild;
  assert.deepEqual(Array.from(first.querySelectorAll('mark'), mark => mark.textContent), ['Микр', 'Звук']);
  let focused;
  $('microphone').focus = () => { focused = true; };
  input.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.ok(focused);
  assert.equal(d.document.querySelector('[data-settings=general]').getAttribute('aria-current'), 'page');
  input.value = 'звук <img>';
  input.oninput();
  assert.equal($('settings-empty').hidden, false);
  assert.equal($('settings-results').childElementCount, 0);
});

test('dashboard navigation supports directional keys without consuming modifier shortcuts', () => {
  const d = dashboard();
  d.render(d.fixture());
  const press = (selector, key, ctrlKey = false) => {
    const event = new d.window.Event('keydown', { bubbles: true, cancelable: true });
    d.document.querySelector(selector).dispatchEvent(Object.assign(event, { key, ctrlKey }));
    return event.defaultPrevented;
  };
  let focused;
  const settings = d.document.querySelector('[data-page=settings]');
  const appearance = d.document.querySelector('[data-settings=appearance]');
  const account = d.document.querySelector('[data-settings=account]');
  for (const button of [settings, appearance, account]) button.focus = () => { focused = button; };
  assert.ok(press('[data-page=start]', 'ArrowUp'));
  assert.equal(focused === settings, true);
  settings.click();
  assert.equal(d.document.getElementById('page-settings').hidden, false);
  assert.ok(!press('[data-settings=general]', 'ArrowRight', true));
  assert.equal(d.document.querySelector('[data-settings-page=general]').hidden, false);
  assert.ok(press('[data-settings=general]', 'ArrowRight'));
  assert.equal(focused === appearance, true);
  assert.ok(press('[data-settings=appearance]', 'ArrowRight'));
  assert.equal(focused === account, true);
  account.click();
  assert.equal(d.document.querySelector('[data-settings-page=account]').hidden, false);
});

test('mode drafts preview chat button names and save only from the mode editor', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.h.run("preferences.uiLocale = 'ru'");
  const s = d.fixture();
  d.render(s);
  d.navigate('modes');
  const label = $('mode-action-label-1');
  const prompt = $('mode-action-prompt-1');
  assert.equal(label.placeholder, 'Короче');
  prompt.value = 'Мой пример';
  prompt.dispatchEvent(new d.window.Event('input', { bubbles: true }));
  assert.equal(label.placeholder, 'Мой пример');
  assert.equal(label.value, '');
  const send = (target, modifiers) => {
    const event = new d.window.Event('keydown', { bubbles: true, cancelable: true });
    target.dispatchEvent(Object.assign(event, { code: 'KeyS', ...modifiers }));
    return event.defaultPrevented;
  };
  assert.equal(send($('base-instructions'), { metaKey: true }), false);
  assert.equal(send(prompt, { ctrlKey: true, shiftKey: true }), false);
  assert.equal(send(prompt, { metaKey: true, isComposing: true }), false);
  assert.equal(send(prompt, { ctrlKey: true }), true);
  await vm.runInContext('autosave.flush()', d.context);
  assert.equal(last(d).name, 'save-mode');
  assert.deepEqual(last(d).value.quickActions[1], { label: '', prompt: 'Мой пример' });
});

test('Dashboard UI keeps the draft when the user cancels switching or creating a mode', async () => {
  const d = dashboard();
  const s = d.fixture();
  d.render(s);
  const $ = id => d.document.getElementById(id);
  const input = $('mode-instructions');
  const draft = input.value + ' (draft)';
  input.value = draft;
  input.oninput();
  assert.equal($('mode-dirty').hidden, false);
  // A local draft without a queued autosave still requires discard confirmation.
  vm.runInContext("autosave.cancel('mode')", d.context);
  d.window.confirm = () => false;
  choose($('mode-select'), 'coding', true);
  $('mode-select').onchange();
  assert.equal($('mode-select').value, s.modeId);
  await $('new-mode').onclick();
  assert.equal(d.actions.length, 0);
  d.render(s);
  assert.equal(input.value, draft);
  d.window.confirm = () => true;
  $('mode-select').value = 'coding';
  $('mode-select').onchange();
  assert.equal($('mode-dirty').hidden, true);
  assert.equal(input.value, s.modes.find(mode => mode.id === 'coding').instructions);
});

test('Dashboard UI shows the current title as text and moves through history without opening chats', () => {
  const d = dashboard();
  const s = d.fixture();
  const $ = id => d.document.getElementById(id);
  s.session.title = '<img> Research';
  s.session.messages.push({role: 'user', text: 'Question'});
  s.sessions = [s.session, {id: 'second', title: 'Review', createdAt: Date.now()}];
  d.render(s);
  assert.equal($('current-chat-title').textContent, s.session.title);
  assert.equal($('current-chat-title').children.length, 0);
  assert.equal($('history-list').querySelector('img'), null);
  d.navigate('history');
  const search = $('history-search');
  const actionsBefore = d.actions.length;
  const [first, second] = $('history-list').querySelectorAll('[data-session]');
  let focused;
  for (const row of [search, first, second]) row.focus = () => { focused = row; };
  for (const [target, key, expected] of [[search, 'ArrowDown', first], [first, 'ArrowDown', second],
    [second, 'Home', first], [first, 'End', second], [first, 'ArrowUp', search]]) {
    const event = new d.window.Event('keydown', { bubbles: true, cancelable: true });
    target.dispatchEvent(Object.assign(event, { key }));
    assert.equal(event.defaultPrevented, true);
    assert.equal(focused === expected, true);
  }
  const end = new d.window.Event('keydown', { bubbles: true, cancelable: true });
  search.dispatchEvent(Object.assign(end, { key: 'End' }));
  assert.equal(end.defaultPrevented, false, 'keep native caret movement');
  assert.equal(d.actions.length, actionsBefore);
  d.render(d.fixture());
  assert.equal($('current-chat-title').hidden, true);
  assert.equal($('current-chat-title').textContent, '');
});

test('history previews searchable choices without exposing their serialization or changing code examples', async () => {
  const d = dashboard();
  const markup = '<choices><choice>Compare metrics</choice></choices>';
  d.h.run(`Object.assign(active(), {title:'Metrics review', messages:${JSON.stringify([
    { role: 'assistant', text: 'Preface '.repeat(15) + '\n\nReady.\n' + markup },
    { role: 'assistant', text: 'Launch', suggestions: ['Set a deadline'] },
    { role: 'assistant', text: '', suggestions: ['Explain milestones'] },
    { role: 'assistant', text: '`<choices>` is a literal example' },
  ])}})`);
  d.render(d.fixture());
  const search = d.document.getElementById('history-search');
  const preview = async value => {
    search.value = value;
    await search.oninput();
    return d.document.querySelector('.meeting-hit').textContent;
  };
  assert.match(await preview('metrics'), /…Ready\. · Compare metrics$/);
  assert.equal(d.document.querySelector('.history-copy > span mark').textContent, 'Metrics');
  assert.match(await preview('deadline'), /Launch · Set a deadline/);
  assert.match(await preview('milestones'), /Explain milestones/);
  assert.match(await preview('choices'), /<choices>.*literal example/);
});

test('history highlights punctuation and markup as literal search terms', async () => {
  const d = dashboard();
  d.h.run("active().notes = 'Compare C++ and C# with <img> [draft]'");
  d.render(d.fixture());
  const search = d.document.getElementById('history-search');
  search.value = 'C++ <img> [draft]';
  await search.oninput();
  const hit = d.document.querySelector('.meeting-hit');
  assert.deepEqual(Array.from(hit.querySelectorAll('mark'), item => item.textContent), ['C++', '<img>', '[draft]']);
  assert.equal(hit.querySelector('img'), null);
});

test('quick reply link goes straight to the editor and locale changes preserve unsaved text', () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const state = d.fixture();
  d.render(state);
  d.navigate('modes');
  let sectionFocused = false;
  $('reply-prompts').querySelector('h2').focus = () => { sectionFocused = true; };
  d.document.querySelector('[data-section=reply-prompts]').click();
  assert.ok(sectionFocused);
  assert.equal(d.document.querySelector('[data-settings-page=shortcuts]').hidden, false);
  $('quick-reply-0').value = 'Summarize in one sentence';
  $('quick-reply-0').dispatchEvent(new d.window.Event('input', { bubbles: true }));
  assert.equal($('replies-dirty').hidden, false);
  state.preferences.uiLocale = 'ru';
  state.quickReplyDefaults[0] = 'Предложи ответ';
  d.render(state);
  assert.equal($('quick-reply-0').value, 'Summarize in one sentence');
  assert.equal($('quick-reply-0').placeholder, 'Предложи ответ');
  assert.equal($('replies-dirty').hidden, false);
  state.preferences.quickReplies[0] = $('quick-reply-0').value;
  d.render(state);
  assert.equal($('replies-dirty').hidden, true);
});

test('Home resumes a plan before the first message and changes only the shared context preference', async () => {
  const { state, view, render, byId } = materialsView([{ id:'one', kind:'text', name:'Brief', chars:5, enabled:true }]);
  state.session.agenda = [{text:'Scope'}];
  state.preferences.systemContext = false;
  render();
  assert.equal(byId('start-new').hidden, false);
  assert.equal(byId('start').textContent, 'Continue current chat');
  const toggle = byId('start-use-context');
  assert.equal(toggle.hidden, false);
  assert.equal(toggle.checked, false);
  toggle.checked = true;
  await toggle.onchange();
  assert.deepEqual(last(view), { name: 'widget-preferences', value: {systemContext:true} });
  state.modeId = 'plain';
  render();
  assert.equal(toggle.hidden, true);
});

test('reopening material editors preserves drafts and cancelling a profile change keeps both editors', () => {
  const { state, view, render, byId } = materialsView();
  state.materialProfiles.push({id:'team',name:'Team'});
  render();
  view.navigate('materials');
  const text = byId('text-body');
  const note = byId('knowledge-note-body');
  byId('add-text').click();
  text.value = 'a'.repeat(100001);
  text.oninput();
  assert.equal(byId('text-save').disabled, true);
  assert.equal(byId('text-limit').hidden, false);
  text.value = 'Still drafting';
  text.oninput();
  assert.equal(byId('text-save').disabled, false);
  assert.equal(byId('text-limit').hidden, true);
  byId('add-text').click();
  byId('add-knowledge-note').click();
  note.value = 'My note';
  byId('add-knowledge-note').click();
  view.window.confirm = () => false;
  choose(byId('materials-select'), 'team', true);
  byId('materials-select').onchange();
  assert.equal(byId('materials-select').value, 'global');
  assert.equal(text.value, 'Still drafting');
  assert.equal(note.value, 'My note');
  assert.equal(byId('knowledge-note-editor').hidden, false);
  assert.equal(byId('text-editor').hidden, false);
});

test('each shared prompt restores its localized default without overwriting other drafts', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const act = (name, value) => d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`);
  d.window.artemio.action = async (name, value) => ({ ok: true, value: await act(name, value) });
  d.render(await act('ui-locale', 'ru'));
  d.navigate('modes');
  const names = ['base', 'transcribe', 'fulfill'];
  const fields = names.map(name => $(name + '-instructions'));
  const resets = names.map(name => $('reset-' + name + '-instructions'));
  const defaults = fields.map(field => field.value);
  assert.match(defaults[0], /^Ты — Artёmio/);
  assert.match(defaults[1], /^Перепиши текст/);
  assert.match(defaults[2], /^Предыдущий ответ/);
  for (const [i, field] of fields.entries()) {
    assert.equal(resets[i].textContent, 'Восстановить по умолчанию');
    assert.ok(resets[i].disabled);
    field.value = 'Custom ' + i;
    field.oninput();
    assert.ok(!resets[i].disabled);
  }
  await $('save-base').onclick();
  assert.equal(d.fixture().preferences.fulfillInstructions, 'Custom 2');
  fields[0].value = 'Unrelated draft';
  fields[0].oninput();
  resets[2].click();
  d.render(d.fixture());
  assert.deepEqual(fields.map(field => field.value), ['Unrelated draft', 'Custom 1', defaults[2]]);
  assert.equal(d.fixture().preferences.fulfillInstructions, 'Custom 2');
  await $('save-base').onclick();
  assert.equal(d.fixture().preferences.fulfillInstructions, defaults[2]);
  assert.equal(d.fixture().preferences.baseInstructions, 'Unrelated draft');
  resets[0].click();
  resets[1].click();
  d.render(await act('ui-locale', 'en'));
  assert.match(fields[0].value, /^You are Artёmio/);
  assert.match(fields[1].value, /^Transcribe the text/);
  fields[1].value = 'Edited after reset';
  fields[1].oninput();
  await $('save-base').onclick();
  d.render(await act('ui-locale', 'ru'));
  assert.deepEqual(fields.map(field => field.value), [defaults[0], 'Edited after reset', defaults[2]]);
  const { BASE_INSTRUCTIONS } = require('../src/conversation/mode-presets.cjs');
  d.render(await act('preferences', { baseInstructions: BASE_INSTRUCTIONS }));
  d.render(await act('ui-locale', 'en'));
  assert.equal(fields[0].value, BASE_INSTRUCTIONS);
  assert.ok(!resets[0].disabled);
  resets[0].click();
  await $('save-base').onclick();
  d.render(await act('ui-locale', 'ru'));
  assert.equal(fields[0].value, defaults[0]);
  assert.ok(resets[0].disabled);
});

test('knowledge base lists existing notes and files together with controls for each type', async () => {
  const { view, state, render, byId } = materialsView();
  state.knowledgeDocuments = [
    { id: 'file', profileId: 'global', name: 'Guide.pdf', chars: 100 },
    { id: 'note', profileId: 'global', memory: true, enabled: true, name: 'SQLite <b>', chars: 18, updatedAt: Date.now() },
  ];
  render();
  view.navigate('materials');
  const list = byId('knowledge-list');
  const [note, file] = list.querySelectorAll('.item');
  assert.equal(note.querySelector('strong').textContent, 'SQLite <b>');
  assert.match(note.querySelector('small').textContent, /^Note · /);
  assert.equal(list.querySelector('b'), null);
  assert.equal(file.querySelector('strong').textContent, 'Guide.pdf');
  assert.match(file.querySelector('small').textContent, /^File · /);
  assert.ok(file.querySelector('.file-icon'));
  assert.equal(file.querySelector('[data-edit-note]'), null);
  for (const [row, id] of [[note, 'note'], [file, 'file']]) {
    const checkbox = row.querySelector('input[type=checkbox]');
    assert.ok(checkbox.hasAttribute('checked'));
    assert.ok(checkbox.getAttribute('aria-label').includes(row.querySelector('strong').textContent));
    checkbox.checked = false;
    await list.onchange({ target: checkbox });
    assert.deepEqual(last(view), { name: 'set-knowledge-enabled', value: { profileId: 'global', id, enabled: false } });
    state.knowledgeDocuments.find(item => item.id === id).enabled = false;
    render();
    assert.equal(list.querySelector(`[data-toggle="${id}"]`), checkbox);
    assert.match(row.querySelector('small').textContent, /Excluded from search/);
    await list.onclick({ target: row.querySelector('[data-remove-knowledge]') });
    assert.deepEqual(last(view), { name: 'remove-knowledge-document', value: id });
  }
});

test('a failed file selection reverts the checkbox in the profile being edited', async () => {
  const { view, state, render, byId } = materialsView();
  state.materialProfiles.push({ id: 'team', name: 'Team' });
  state.knowledgeDocuments = [{ id: 'guide', profileId: 'team', name: 'Guide.pdf', chars: 100, enabled: false }];
  render();
  view.navigate('materials');
  choose(byId('materials-select'), 'team');
  byId('materials-select').onchange();
  const list = byId('knowledge-list');
  const checkbox = list.querySelector('input');
  assert.equal(checkbox.checked, false);
  view.window.artemio.action = async (name, value) => {
    view.actions.push({ name, value });
    return { ok: false };
  };
  checkbox.checked = true;
  await list.onchange({ target: checkbox });
  assert.deepEqual(last(view), { name: 'set-knowledge-enabled', value: { id: 'guide', profileId: 'team', enabled: true } });
  assert.equal(checkbox.checked, false);
  assert.match(list.textContent, /Excluded from search/);
});

test('pasting a long note keeps the entire draft and explains how to save it', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  const s = d.fixture();
  s.preferences.uiLocale = 'ru';
  d.render(s);
  d.navigate('materials');
  $('add-knowledge-note').click();
  const body = $('knowledge-note-body');
  assert.equal(body.hasAttribute('maxlength'), false);
  assert.equal($('knowledge-note-save').disabled, true);
  body.value = 'я'.repeat(1201);
  body.oninput();
  assert.equal(body.getAttribute('aria-invalid'), 'true');
  assert.equal($(body.getAttribute('aria-errormessage')).hidden, false);
  assert.equal($('knowledge-note-count').textContent, '1201 / 1200');
  await $('knowledge-note-editor').onsubmit({ preventDefault() {} });
  assert.equal(d.actions.some(action => action.name === 'save-memory'), false);
  assert.equal(body.value.length, 1201);
  body.value = body.value.slice(1);
  body.oninput();
  assert.equal(body.getAttribute('aria-invalid'), 'false');
  assert.equal($('knowledge-note-limit').hidden, true);
  assert.equal($('knowledge-note-save').disabled, false);
});

test('the knowledge base note editor follows the selected profile and preserves disabled notes', async t => {
  const app = scenario({ dataDir: await testDirectory(t, 'knowledge-notes') });
  app.run("materialProfiles = [{ id: 'team', name: 'Team' }]");
  await app.action('save-memory', { profileId: 'team', name: 'Decision', text: 'Use SQLite.', enabled: false });
  const view = dashboard();
  const $ = id => view.document.getElementById(id);
  view.window.artemio.action = async (name, value) => ({ ok: true, value: await app.action(name, value) });
  view.render(app.snapshot());
  view.navigate('materials');
  const list = $('knowledge-list');
  const editor = $('knowledge-note-editor');
  const body = $('knowledge-note-body');
  assert.ok(list.querySelector('.empty'));
  $('add-knowledge-note').click();
  body.value = 'Draft';
  choose($('materials-select'), 'team');
  $('materials-select').onchange();
  assert.equal(editor.hidden, true);
  assert.equal(body.value, '');
  assert.equal(list.querySelector('.empty'), null);
  assert.equal(list.querySelector('input').hasAttribute('checked'), false);
  assert.match(list.textContent, /Excluded from search/);
  await list.onclick({ target: list.querySelector('[data-edit-note]') });
  assert.equal(body.value, 'Use SQLite.');
  assert.equal($('knowledge-note-count').textContent, '11 / 1200');
  body.value = 'Use Postgres.';
  await editor.onsubmit({ preventDefault() {} });
  const [saved] = app.snapshot().knowledgeDocuments;
  assert.equal(saved.enabled, false);
  assert.equal(await app.action('memory-text', saved.id), 'Use Postgres.');
  $('add-knowledge-note').click();
  body.value = 'New fact';
  await editor.onsubmit({ preventDefault() {} });
  view.render(app.snapshot());
  assert.equal(list.querySelectorAll('.item').length, 2);
  assert.match(list.textContent, /New fact/);
  assert.equal(app.snapshot().contextItems.length, 0);
});

test('mode action editor saves a label and prompt and switches them with the current mode', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.window.artemio.action = async (name, value) => ({
    ok: true, value: await d.h.run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`),
  });
  d.render(d.fixture());
  choose($('mode-select'), 'coding', true);
  $('mode-select').onchange();
  const label = $('mode-action-label-0'), prompt = $('mode-action-prompt-0');
  label.value = 'Complexity';
  prompt.value = 'Count comparisons.';
  prompt.oninput();
  assert.equal($('mode-dirty').hidden, false);
  await $('save-mode').onclick();
  await $('activate-mode').onclick();
  assert.equal(d.fixture().modeActions[0].label, 'Complexity');
  assert.equal(d.fixture().modeActions[0].prompt, 'Count comparisons.');
  await d.h.run("action('quick-reply', 0)");
  assert.match(d.h.calls.at(-1).text, /Count comparisons/);
  d.h.codex.emit('completed', { status: 'completed' });
  await d.h.run("action('mode','meeting')");
  assert.equal(d.fixture().modeActions[0].label, 'Summarize');
  await d.h.run("action('mode','interview')");
  assert.equal(d.fixture().modeActions[0].label, 'Shorter');
  await d.h.run("action('mode','coding')");
  assert.equal(d.fixture().modeActions[0].label, 'Complexity');
  await d.h.run("action('reset-mode','coding')");
  assert.equal(d.fixture().modeActions[0].label, 'Explain code');
});

test('both views of a note share edits without replacing a pending draft', async () => {
  const { view, state, render, byId } = materialsView();
  state.knowledgeDocuments = [{ id: 'm', profileId: 'global', enabled: true, memory: true, name: 'Decision', chars: 5 }];
  render();
  const writes = [];
  let text = 'First';
  view.window.artemio.action = async (command, value) => {
    if (command === 'memory-text') return { ok: true, value: text };
    assert.equal(command, 'save-memory');
    writes.push(value.id);
    text = value.text;
    return { ok: true };
  };
  const notes = byId('knowledge-list'), memories = byId('profile-memory-list');
  const openMemory = () => memories.onclick({ target: memories.querySelector('[data-memory-edit]') });
  await openMemory();
  byId('profile-memory-body').value = 'New';
  byId('profile-memory-body').oninput();
  await notes.onclick({ target: notes.querySelector('[data-edit-note]') });
  assert.equal(byId('profile-memory-editor').hidden, true);
  assert.deepEqual(writes, ['m']);
  assert.equal(byId('knowledge-note-body').value, 'New');
  byId('knowledge-note-body').value = 'Draft';
  view.window.confirm = () => false;
  await openMemory();
  assert.equal(byId('profile-memory-editor').hidden, true);
  assert.equal(byId('knowledge-note-body').value, 'Draft');
  view.window.confirm = () => true;
  await memories.onclick({ target: memories.querySelector('input') });
  assert.equal(byId('knowledge-note-body').value, 'Draft');
  await byId('knowledge-note-editor').onsubmit({ preventDefault() {} });
  await openMemory();
  assert.equal(byId('profile-memory-body').value, 'Draft');
  assert.deepEqual(writes, ['m', 'm']);
});

test('history automatically appends semantic hits after immediate text matches and ignores old queries', async () => {
  const d = dashboard();
  const $ = id => d.document.getElementById(id);
  d.h.run(`preferences.uiLocale='ru';
    Object.assign(active(), {id:'literal', notes:'возврат'});
    Object.assign(newSession(), {id:'similar', notes:'вернуть деньги'})`);
  d.render(d.fixture());
  d.navigate('history');
  assert.equal($('history-meaning'), null);
  const input = $('history-search');
  const list = $('history-list');
  const ids = () => Array.from(list.querySelectorAll('[data-session]'), row => row.dataset.session);
  const original = d.window.artemio.action;
  const late = Promise.withResolvers();
  let requests = 0;
  d.window.artemio.action = async (name, value) => {
    if (name !== 'search-history' || !value.semantic) return original(name, value);
    requests++;
    if (value.query === 'отмена') return late.promise;
    const hits = [{id:'literal', source:'notes', snippet:'возврат'}];
    if (requests > 1) hits.push({id:'similar', source:'notes', snippet:'вернуть деньги', similarity:0.91});
    return {ok:true, value:{hits, indexing:requests === 1}};
  };
  const waitFor = async predicate => {
    for (let n = 0; n < 100; n++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('Timed out waiting for search results');
  };
  input.value = 'возврат';
  await input.oninput();
  assert.deepEqual(ids(), ['literal']);
  assert.equal(requests, 0);
  await waitFor(() => !$('history-meaning-status').hidden);
  assert.deepEqual(ids(), ['literal']);
  await waitFor(() => ids().length === 2);
  assert.deepEqual(ids(), ['literal', 'similar']);
  assert.match(list.textContent, /Похоже по смыслу/);
  assert.ok($('history-meaning-status').hidden);
  input.value = 'отмена';
  await input.oninput();
  await waitFor(() => requests === 3);
  await $('history-reset').onclick();
  late.resolve({ok:true, value:{hits:[],unavailable:true}});
  await new Promise(setImmediate);
  assert.ok($('history-meaning-status').hidden);
  assert.deepEqual(ids(), ['similar', 'literal']);
});
