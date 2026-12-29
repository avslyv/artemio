const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { createDesktopDispatcher, desktopPage, windowsTasks, linkStartMenuShortcut } = require('../src/main/desktop-actions.cjs');
const { BUNDLE_ID } = require('../src/shared/branding.cjs');
const { translator } = require('../src/shared/i18n.js');
const { desktopEntry } = require('../scripts/build-linux.cjs');
const { localizeActions } = require('../scripts/compile-intents.cjs');
const testDirectory = require('./helpers/test-directory.cjs');

const pages = ['history', 'modes', 'settings'];
const allPages = [...pages, 'new-chat', 'start-recording', 'choose-mode'];
const labels = ['История', 'Режимы', 'Настройки', 'Новый чат', 'Начать запись', 'Выбрать режим'];

test('macOS action titles in the bundle match all six Swift intents', async t => {
  const resources = await testDirectory(t, 'desktop-locales');
  localizeActions(resources);
  const source = fs.readFileSync(require.resolve('../native/macos/DesktopIntents.swift'), 'utf8');
  const titles = Array.from(source.matchAll(/static let title: LocalizedStringResource = "([^"]+)"/g), match => match[1]);
  assert.equal(titles.length, 6);
  for (const folder of fs.readdirSync(resources)) {
    const strings = fs.readFileSync(path.join(resources, folder, 'Localizable.strings'), 'utf8');
    const ui = translator(folder.split('.')[0]);
    for (const title of titles) assert.ok(strings.includes(JSON.stringify(title) + ' = ' + JSON.stringify(ui(title)) + ';'));
  }
});

test('Windows tasks and Linux desktop actions only advertise fixed translated actions', () => {
  const exe = 'C:\\Program Files\\Artёmio\\artemio.exe';
  const tasks = windowsTasks(exe, translator('ru'));
  assert.deepEqual(tasks.map(task => task.title), labels);
  const [main, ...actions] = desktopEntry('/opt/artemio/artemio').trim().split('\n\n');
  assert.match(main, /^Actions=history;modes;settings;new-chat;start-recording;choose-mode;$/m);
  assert.equal(actions.length, allPages.length);
  for (const [index, page] of allPages.entries()) {
    const task = tasks[index];
    assert.equal(task.program, exe);
    assert.equal(desktopPage([exe, '--original-process-start-time=100', task.arguments]), page);
    const lines = actions[index].split('\n');
    assert.equal(lines[0], '[Desktop Action ' + page + ']');
    assert.ok(lines.includes('Name[ru]=' + labels[index]));
    assert.ok(lines.includes('Exec=/opt/artemio/artemio ' + task.arguments));
  }
  for (const argv of [[], ['--artemio-page=quit'], ['--artemio-page=../../history'],
    ['--artemio-page=history --listen'], ['--artemio-page=modes', '--artemio-page=settings']]) {
    assert.equal(desktopPage(argv), undefined);
  }
});

test('only an unmodified Start menu shortcut to this executable gets the Jump List ID', () => {
  const executable = 'C:\\Apps\\artemio.exe';
  const writes = [];
  for (const details of [null, { target: 'other.exe' }, { target: executable, args: '--other' },
    { target: executable, appUserModelId: 'other.id' }, { target: executable }]) {
    linkStartMenuShortcut({
      readShortcutLink() {
        if (!details) throw new Error('No shortcut');
        return details;
      },
      writeShortcutLink(...args) { writes.push(args); },
    }, 'data', executable);
  }
  assert.deepEqual(writes, [[
    path.join('data', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Artёmio.lnk'),
    'update', { target: executable, appUserModelId: BUNDLE_ID },
  ]]);
});

function loadMain(name, electron, argv = []) {
  const filename = require.resolve('../src/main/' + name + '.cjs');
  const load = createRequire(filename);
  const module = { exports: {} };
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module', 'process'], { filename })(
    id => id === 'electron' ? electron : id === 'node:fs/promises' ? { mkdir() {} } : load(id),
    module, { argv },
  );
  return module.exports;
}

test('startup, second launches and App Intents navigate through the dashboard after it loads', async () => {
  for (const source of ['argv', 'second', 'intent', 'normal', 'resume', 'dashboard', 'recovery', 'onboarding']) {
    const opened = [];
    const launchChoices = [];
    const ready = Promise.withResolvers();
    const app = Object.assign(new EventEmitter(), {
      requestSingleInstanceLock: () => true, whenReady: () => ready.promise, isPackaged: true,
    });
    let intent;
    const systemPreferences = {
      subscribeLocalNotification(name, handle) {
        assert.equal(name, BUNDLE_ID + '.open-dashboard');
        intent = page => handle(name, { page });
        return 1;
      },
    };
    const argv = source === 'argv' ? ['artemio', '--artemio-page=history'] : ['artemio'];
    const { createLifecycle } = loadMain('lifecycle', { app, systemPreferences }, argv);
    const startupView = { resume: 'last-chat', dashboard: 'dashboard' }[source] || 'new-chat';
    const parts = {
      lifecycle: { state: {} }, settings: { state: { preferences: { speechToText: 'codex', startupView } } },
      ipc: { registerHandlers() {} }, persistence: { restoreHistory() {}, save() {} },
      recovery: { hasPendingRecovery() { return source === 'recovery'; }, startRecovery() { return false; }, async resumeMedia() {} },
      presentation: { report: assert.fail },
      webhooks: { load() {} }, mcp: { load() {} }, sync: { loadSync() {}, startSync() {} },
      providers: { loadApiSettings() {}, initializeProvider() {}, connect() {} },
      recording: { state: { permissionsOnboarding: source === 'onboarding' }, preparePermissionOnboarding() {}, initializeAudio() {}, bindRecordingEvents() {}, recoverPendingAudio() {} },
      sessions: { restoreActiveSession({ newChat }) { launchChoices.push(newChat); }, historyMeaning: { start() {} } }, materials: { loadMaterials() {} }, answers: { bindProviderEvents() {} },
      windows: {
        initializeTheme() {}, initializeWindows() {},
        openInitialWindow(page) { opened.push(page); }, openDashboard(page) { opened.push(page); },
      },
      shortcuts: { initializeShortcuts() {} }, screenContext: { initialize() {} }, updates: { start() {} },
    };
    createLifecycle({ dataDir: 'data', macOS: source === 'intent' }, parts).start();
    if (source === 'second') app.emit('second-instance', {}, ['artemio', '--artemio-page=settings']);
    if (source === 'intent') {
      intent('settings');
      intent('listen');
    } else assert.equal(intent, undefined);
    app.emit('activate');
    assert.deepEqual(opened, []);
    ready.resolve();
    await new Promise(resolve => setImmediate(resolve));
    app.emit('second-instance', {}, ['artemio', '--artemio-restarted']);
    app.emit('second-instance', {}, ['artemio', '--artemio-page=modes']);
    app.emit('second-instance', {}, ['artemio', '--artemio-page=listen']);
    const initial = { argv: 'history', second: 'settings', intent: 'settings' }[source];
    assert.deepEqual(opened, [initial, 'modes', undefined]);
    assert.deepEqual(launchChoices, [source === 'normal'], source);
    if (intent) {
      opened.length = 0;
      for (const page of [...pages, '../settings', 'quit', undefined, null, ['history']]) intent(page);
      assert.deepEqual(opened, pages);
    }
  }
});

test('Dock navigation uses the current locale and disappears in privacy mode', () => {
  const opened = [];
  let dock;
  const { createWindowMenus } = loadMain('window-menus', {
    app: { dock: { setMenu: menu => { dock = menu; } } },
    Menu: { buildFromTemplate: items => items, setApplicationMenu() {} },
    Tray: class { setToolTip() {} setContextMenu() {} destroy() {} },
    nativeImage: { createFromPath() {} },
  });
  const preferences = { shortcuts: {}, contentProtection: true };
  const parts = {
    answers: {}, providers: {}, recording: {}, sessions: {}, windows: {}, lifecycle: { navigate: page => opened.push(page) },
    settings: { state: { preferences } }, presentation: { ui: translator('ru') },
  };
  const menus = createWindowMenus({ root: '.', macOS: true }, parts, { openDashboard: page => opened.push(page) });
  menus.initialize();
  assert.deepEqual(dock, []);
  preferences.contentProtection = false;
  menus.updateTray();
  assert.deepEqual(dock.map(item => item.label), labels);
  for (const item of dock) item.click();
  assert.deepEqual(opened, allPages);
  parts.presentation.ui = translator('en');
  menus.updateTray();
  assert.deepEqual(dock.map(item => item.label), ['History', 'Modes', 'Settings', 'New chat', 'Start recording', 'Choose mode']);
  preferences.contentProtection = true;
  menus.updateTray();
  assert.deepEqual(dock, []);
  menus.dispose();
});

test('desktop commands open a new chat or mode selector and only start recording once after consent', async () => {
  const calls = [];
  let session = {}, decision = 0;
  const state = {};
  const run = createDesktopDispatcher({
    actions: { action: (...args) => calls.push(args) }, lifecycle: { state: {} },
    live: { liveStatus: () => false }, presentation: { ui: translator('en') },
    sessions: { active: () => session }, windows: { showWindow() {} }, recording: { state },
  }, { showMessageBox: async () => ({ response: decision }) });
  await run('new-chat');
  await run('choose-mode');
  await run('start-recording');
  decision = 1;
  const old = run('start-recording');
  session = {};
  await old;
  await Promise.all([run('start-recording'), run('start-recording')]);
  state.listening = true;
  await run('start-recording');
  await run('new-chat');
  assert.deepEqual(calls, [['start', { newChat: true }], ['choose-mode'], ['listen']]);
});

test('the system new chat action leaves an unsent draft in its original chat', async () => {
  const app = require('./helpers/app-scenario.cjs')();
  const original = app.chat();
  original.draft = 'keep this draft';
  const launch = createDesktopDispatcher(app.application, app.electron.dialog);
  await launch('new-chat');
  assert.notEqual(app.chat().id, original.id);
  assert.equal(app.application.sessions.sessionById(original.id).draft, 'keep this draft');
  assert.ok(!app.chat().draft);
});
