const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');
const { bindPanelResize, createPanelLayout } = require('../src/main/windows/panel-layout.cjs');

function panelWindow() {
  let bounds = { x: 90, y: 120, width: 820, height: 600 };
  let minimum = [360, 180];
  return {
    getBounds: () => ({ ...bounds }),
    getMinimumSize: () => minimum,
    getContentSize: () => [bounds.width, bounds.height],
    setMinimumSize(width, height) { minimum = [width, height]; },
    setSize(width, height) { bounds = { ...bounds, width, height }; },
    setBounds(next) { bounds = { ...next }; },
  };
}

function fixture(options) {
  const app = scenario(options);
  const win = Object.assign(app.run('win'), panelWindow());
  return { ...app, win, screen: app.electron.screen };
}

test('a vertical drag pins the footer once and ignores a late frame after release', async () => {
  const win = Object.assign(new EventEmitter(), panelWindow(), {
    getNativeWindowHandle: () => 'panel', isDestroyed: () => false,
  });
  const captures = [];
  const commands = [];
  const pins = [];
  win.webContents = Object.assign(new EventEmitter(), {
    capturePage: rect => new Promise(resolve => captures.push({ rect, resolve })),
    send: (_, command) => commands.push(command.pinnedFooter),
  });
  bindPanelResize(win, (...args) => pins.push(args), () => true);
  const resize = (width, height) => win.emit('will-resize', { preventDefault() {} }, { width, height });
  const image = { isEmpty: () => false, getNativeHandle: () => 'image' };
  resize(820, 560);
  win.emit('resized');
  assert.deepEqual(win.getBounds(), { x: 90, y: 160, width: 820, height: 560 });
  resize(820, 580);
  resize(820, 510);
  assert.equal(captures.length, 2);
  assert.deepEqual(captures[1].rect, { x: 0, y: 480, width: 820, height: 80 });
  captures[0].resolve(image);
  captures[1].resolve(image);
  await delay(0);
  assert.deepEqual(pins, [['panel', 'image', 80]]);
  assert.deepEqual(win.getBounds(), { x: 90, y: 210, width: 820, height: 510 });
  resize(830, 510);
  win.emit('resized');
  assert.deepEqual(pins.at(-1), ['panel']);
  assert.deepEqual(commands, [true, false]);
});

test('a clean restart reopens the widget at the last drag, even when a reply and quick settings moved it up', async t => {
  const dataDir = await testDirectory(t, 'widget-restart');
  const first = fixture({ dataDir });
  await first.run('restoreHistory({})');
  first.run('restoreActiveSession(); setMini(true)');
  const corner = { x: 1442, y: 825, width: 504, height: 159 };
  first.win.setBounds(corner);
  first.run("setCompact(false); setQuickSettings('open')");
  assert.equal(first.win.getBounds().y, 500);
  first.run('quitting = true; closeWindowResources()');
  assert.equal(await first.run('flush()'), true);
  await first.run('closeHistory()');

  const next = fixture({ dataDir });
  let shown = false;
  next.win.show = () => { shown = true; };
  next.win.focus = () => assert.fail('Restoring a widget should not take focus');
  await next.run('restoreHistory({})');
  next.run('restoreActiveSession(); openInitialWindow()');
  assert.equal(next.run('preferences.startInMiniMode'), false);
  assert.equal(shown, true);
  assert.deepEqual(next.win.getBounds(), corner);
  assert.equal(next.run('mini && compact && !listening'), true);
  next.run('setMini(false)');
  assert.deepEqual(next.win.getBounds(), panelWindow().getBounds());
  next.run('quitting = true; closeWindowResources()');
  assert.equal(await next.run('flush()'), true);
  await next.run('closeHistory()');

  const last = fixture({ dataDir });
  await last.run('restoreHistory({})');
  last.run('restoreActiveSession(); openInitialWindow()');
  assert.equal(last.run('mini'), false);
});

test('only a visible regular widget is restored automatically, including during temporary capture hiding', () => {
  for (const reason of ['visible', 'full', 'hidden', 'minimized', 'incognito', 'capture']) {
    const first = fixture();
    first.run('setMini(true)');
    const corner = { x: 115, y: 97, width: 380, height: 104 };
    first.win.setBounds(corner);
    if (reason === 'full') first.run('setMini(false)');
    if (reason === 'hidden' || reason === 'capture') first.win.isVisible = () => false;
    if (reason === 'capture') first.run('restorePanelAfterCapture = true');
    if (reason === 'minimized') first.win.isMinimized = () => true;
    if (reason === 'incognito') first.chat().incognito = true;
    first.run('closeWindowResources()');
    const saved = first.run('preferences.widgetPlacement');
    const reopen = reason === 'visible' || reason === 'capture';
    assert.equal(saved.open, reopen, reason);
    assert.equal(first.run('preferences.startInMiniMode'), false, reason);
    const next = fixture();
    next.run(`preferences.widgetPlacement = ${JSON.stringify(saved)}; openInitialWindow()`);
    assert.equal(next.run('mini'), reopen, reason);
    next.run('setMini(true)');
    assert.deepEqual(next.win.getBounds(), corner);
  }
});

test('mini startup can be forced after closing the widget, or restored with a new chat', () => {
  for (const [force, open, x, expected] of [
    [true, false, 50, true], [false, true, 50, true], [false, false, 50, false], [false, true, 'bad', false],
  ]) {
    const app = fixture();
    Object.assign(app.run('preferences'), { startupView: 'new-chat', startInMiniMode: force, widgetPlacement: { x, y: 70, open } });
    app.run('openInitialWindow()');
    assert.equal(app.run('mini'), expected);
  }
});

test('restored privacy and mini mode work independently, even without saved bounds', () => {
  for (const [contentProtection, noFocusWhenPrivate] of [[false, false], [true, false], [false, true], [true, true]]) {
    for (const startInMiniMode of [false, true]) {
      const app = fixture();
      const shown = [];
      app.win.show = () => shown.push('mini');
      app.electron.app.focus = () => {};
      app.application.windows.state.dashboard = {
        isDestroyed: () => false, isVisible: () => false, focus() {},
        show: () => shown.push('dashboard'), showInactive: () => shown.push('inactive'),
      };
      Object.assign(app.run('preferences'), { startInMiniMode, contentProtection, noFocusWhenPrivate });
      app.run('openInitialWindow()');
      assert.equal(app.run('mini'), startInMiniMode);
      assert.deepEqual(shown, [startInMiniMode ? 'mini' : contentProtection && noFocusWhenPrivate ? 'inactive' : 'dashboard']);
    }
  }
});

test('both chat destinations open the panel directly and respect mini and stealth settings', () => {
  for (const startupView of ['last-chat', 'new-chat']) for (const startInMiniMode of [false, true]) {
    for (const startInStealthMode of [false, true]) {
      const app = fixture();
      const shown = [];
      app.win.show = () => shown.push('chat');
      app.win.focus = () => shown.push('focus');
      Object.assign(app.run('preferences'), {
        startupView, startInMiniMode, startInStealthMode, contentProtection: startInStealthMode, noFocusWhenPrivate: startInStealthMode,
      });
      app.run('openInitialWindow()');
      assert.equal(app.run('mini'), startInMiniMode);
      assert.deepEqual(shown, startInMiniMode || startInStealthMode ? ['chat'] : ['chat', 'focus']);
    }
  }
});

test('startup respects explicit pages and onboarding and fits the widget to the remaining display', () => {
  for (const start of ["openInitialWindow('history')", 'permissionsOnboarding = true; openInitialWindow()']) {
    const app = fixture();
    app.run('preferences.startInMiniMode = true; preferences.widgetPlacement = { x: -700, y: 129 }; ' + start);
    assert.equal(app.run('mini'), false);
    app.run('setMini(true)');
    assert.deepEqual(app.win.getBounds(), { x: 0, y: 129, width: 380, height: 104 });
  }
  const app = fixture();
  app.run("preferences.startInMiniMode = true; preferences.widgetPlacement = { x: '10', y: 75 }; openInitialWindow()");
  assert.equal(app.run('mini'), true);
  const next = fixture();
  next.run('preferences.startInMiniMode = true; preferences.widgetPlacement = { x: -800, y: 243 }; openInitialWindow()');
  assert.deepEqual(next.win.getBounds(), { x: 0, y: 243, width: 380, height: 104 });
});

test('opening Mini from Home preserves the draft and keeps recording compact until the user expands it', async () => {
  const { audio, chat, action, win } = fixture();
  const original = win.getBounds();
  const session = chat();
  session.draft = 'Next question';
  const opened = await action('start', { mini: true });
  assert.equal(opened.session.id, session.id);
  assert.equal(opened.session.draft, session.draft);
  assert.equal(opened.listening, false);
  audio.usesCodex = () => false;
  audio.engineLabel = () => 'Test';
  audio.start = async () => audio.emit('listening', true);
  const recording = await action('toggle-session');
  assert.equal(recording.listening, true);
  assert.deepEqual(win.getContentSize(), [380, 104]);
  await action('compact', false);
  const full = await action('start');
  assert.equal(full.mini, false);
  assert.equal(full.listening, true);
  assert.equal(full.session.id, session.id);
  assert.deepEqual(win.getBounds(), original);
});

test('Mini opens collapsed, expands in place for replies and remembers its own position', async () => {
  const { snapshot, action, send, complete, win } = fixture();
  const original = win.getBounds();
  assert.equal(snapshot().mini, false);
  const opened = await action('mini', true);
  assert.equal(opened.mini && opened.compact, true);
  assert.deepEqual(win.getBounds(), { x: 530, y: 120, width: 380, height: 104 });
  assert.deepEqual(win.getMinimumSize(), [320, 96]);

  const corner = { ...win.getBounds(), x: 1600, y: 880 };
  win.setBounds(corner);
  await send({ text: 'Question from Mini' });
  complete({ text: 'Reply in Mini' });
  const expanded = snapshot();
  assert.equal(expanded.mini && !expanded.compact, true);
  assert.deepEqual(win.getBounds(), { ...corner, y: 604, height: 396 });
  await action('compact', true);
  assert.deepEqual(win.getBounds(), corner);
  await action('mini', true);
  const restored = await action('mini', false);
  assert.deepEqual(win.getBounds(), original);
  assert.deepEqual(win.getMinimumSize(), [360, 180]);
  assert.equal(!restored.mini && !restored.compact, true);
  assert.equal(restored.session.id, opened.session.id);
  assert.equal(restored.session.messages.at(-1).text, 'Reply in Mini');
  await action('mini', true);
  assert.deepEqual(win.getBounds(), corner);
});

test('Mini keeps room for queued controls and restores the normal collapsed panel with any new controls', () => {
  const { run, win } = fixture();
  run('setCompact(true); setMini(true)');
  const corner = { ...win.getBounds(), y: 884 };
  win.setBounds(corner);
  run("active().attachments = [{id:'file'}]; problem = 'Notice'; fitPanelControls()");
  const height = 104 + 66 + 72;
  assert.deepEqual(win.getMinimumSize(), [320, 96 + 66 + 72]);
  assert.deepEqual(win.getBounds(), { ...corner, height, y: 1000 - height });
  assert.equal(run('compact'), true);
  run("problem = ''; active().attachments = []; fitPanelControls()");
  assert.deepEqual(win.getBounds(), corner);
  run("problem = 'Notice'; fitPanelControls(); setMini(false)");
  assert.equal(run('!mini && compact'), true);
  assert.deepEqual(win.getMinimumSize(), [360, 180 + 72]);
  assert.equal(win.getBounds().height, 180 + 72);
});

test('switching Mini during quick settings ignores temporary sizes and cancels pending restoration', async () => {
  const { run, win } = fixture();
  run('setCompact(true)');
  const original = win.getBounds();
  run("setQuickSettings('open'); setQuickSettings('close'); setMini(true)");
  await delay(15);
  assert.deepEqual(win.getContentSize(), [380, 104]);
  const corner = { ...win.getBounds(), y: 881 };
  win.setBounds(corner);
  run("setQuickSettings('open')");
  assert.deepEqual(win.getContentSize(), [380, 500]);
  run("setQuickSettings('close')");
  await delay(15);
  assert.deepEqual(win.getBounds(), corner);
  run("setQuickSettings('open'); setCompact(true)");
  assert.deepEqual(win.getBounds(), corner);
  run('setMini(false)');
  assert.deepEqual(win.getBounds(), original);
});

test('resizing Mini reveals a usable chat and moving it expanded changes its resting position', () => {
  const { run, win } = fixture();
  run('setMini(true)');
  win.setSize(400, 180);
  run('syncPanelLayout(win.getBounds().height)');
  assert.equal(run('compact'), true);
  win.setBounds({ x: 30, y: 50, width: 400, height: 300 });
  run('syncPanelLayout(win.getBounds().height)');
  assert.equal(run('compact'), false);
  run("active().attachments = [{id:'file'}]; problem = 'Notice'; fitPanelControls()");
  assert.ok(win.getBounds().height >= win.getMinimumSize()[1] + 128);
  assert.equal(run('compact'), false);
  run("active().attachments = []; problem = ''; setCompact(true)");
  assert.deepEqual(win.getBounds(), { x: 30, y: 50, width: 400, height: 104 });
});

test('returning to the normal panel fits its saved bounds to a changed display', () => {
  const { run, win, screen } = fixture();
  run('setMini(true)');
  screen.getDisplayMatching = () => ({ workArea: { x: -1100, y: 24, width: 1100, height: 540 } });
  run('setMini(false)');
  assert.deepEqual(win.getBounds(), { x: -820, y: 24, width: 820, height: 540 });
});

test('Wayland resizes Mini without requesting a window position', () => {
  const win = panelWindow();
  win.setBounds = () => assert.fail('Only the compositor may position Wayland windows');
  const layout = createPanelLayout({ wayland: true, getWindow: () => win, getControls: () => ({}), onChange() {} });
  const original = win.getBounds();
  layout.setMini(true);
  assert.deepEqual(win.getContentSize(), [380, 104]);
  layout.setCompact(false);
  assert.deepEqual(win.getContentSize(), [380, 396]);
  layout.setMini(false);
  assert.deepEqual(win.getBounds(), original);
});

test('dragging the widget keeps one width and separate compact and chat heights across launches', async () => {
  const first = fixture();
  first.run('setMini(true)');
  await first.action('resize-widget', { width: 460, height: 144 });
  assert.deepEqual(first.win.getContentSize(), [460, 144]);
  first.run('setCompact(false)');
  assert.deepEqual(first.win.getContentSize(), [460, 396]);
  await first.action('resize-widget', { width: 525, height: 525 });
  first.run('setCompact(true)');
  assert.deepEqual(first.win.getContentSize(), [525, 144]);
  first.run("active().attachments = [{id:'file'}]; fitPanelControls()");
  assert.deepEqual(first.win.getContentSize(), [525, 210]);
  first.run("active().attachments = []; fitPanelControls(); setCompact(false)");
  assert.deepEqual(first.win.getContentSize(), [525, 525]);
  first.win.setSize(520, 460);
  first.run('closeWindowResources()');

  const next = fixture();
  next.run('preferences.widgetPlacement = ' + JSON.stringify(first.run('preferences.widgetPlacement')) + '; openInitialWindow()');
  assert.deepEqual(next.win.getContentSize(), [520, 460]);
  next.run('setMini(false)');
  await next.action('start', { mini: true });
  assert.deepEqual(next.win.getContentSize(), [520, 460]);
  next.run('setCompact(true)');
  assert.deepEqual(next.win.getContentSize(), [520, 144]);
  next.run('setMini(false); setMini(true); setCompact(false)');
  assert.deepEqual(next.win.getContentSize(), [520, 460]);
  await next.action('resize-widget', 'reset');
  assert.deepEqual(next.win.getContentSize(), [380, 396]);
  next.run('setCompact(true)');
  assert.deepEqual(next.win.getContentSize(), [380, 104]);
});

test('one continuous drag only sets the final view height, including across the chat threshold', async () => {
  const { win, action, run } = fixture();
  run('setMini(true)');
  const drag = (id, height) => action('resize-widget', { drag: id, width: 420, height });
  for (const height of [144, 212, 240, 405]) await drag(1, height);
  await action('compact', true);
  assert.deepEqual(win.getContentSize(), [420, 104]);
  await action('compact', false);
  assert.equal(run('widgetPosition().expanded'), true);
  for (const height of [310, 237, 199, 144]) await drag(2, height);
  run("setQuickSettings('open'); setQuickSettings('dismiss'); setCompact(false)");
  assert.deepEqual(win.getContentSize(), [420, 405]);
  run('setCompact(true)');
  assert.deepEqual(win.getContentSize(), [420, 144]);
});

test('widget resizing rejects invalid sizes, respects minimums and fits a smaller monitor', async () => {
  const { win, action, run, screen } = fixture();
  const original = win.getBounds();
  await action('resize-widget', { width: 600, height: 344 });
  assert.deepEqual(win.getBounds(), original);
  run("preferences.startInMiniMode = true; preferences.widgetPlacement = {x: 50, y: 45, width: -5, height: 'bad', expandedHeight: 8, expanded: true}; openInitialWindow()");
  await action('resize-widget', { width: null, height: 301 });
  assert.deepEqual(win.getContentSize(), [380, 104]);
  await action('resize-widget', { width: 190, height: 52 });
  assert.deepEqual(win.getContentSize(), [320, 96]);
  await action('resize-widget', { width: 780, height: 655 });
  run('setMini(false)');
  screen.getDisplayMatching = () => ({ workArea: { x: 0, y: 20, width: 700, height: 520 } });
  run('setMini(true)');
  assert.deepEqual(win.getBounds(), { x: 0, y: 20, width: 700, height: 520 });
  run('setCompact(true)');
  assert.deepEqual(win.getContentSize(), [700, 96]);
});

test('Windows caption reserves space in the compact panel without changing the saved width', () => {
  const win = Object.assign(panelWindow(), { isVisible: () => true });
  const layout = createPanelLayout({ captionHeight: 32, getWindow: () => win, getControls: () => ({}), onChange() {} });
  const dimensions = layout.initialSize();
  assert.equal(dimensions.minWidth, 360);
  assert.equal(dimensions.width, 690);
  assert.equal(dimensions.minHeight, 212);
  win.setSize(381, 600);
  win.setMinimumSize(360, 212);
  layout.setCompact(true);
  assert.deepEqual(win.getContentSize(), [381, 212]);
  layout.setCompact(false);
  assert.equal(win.getBounds().width, 381);
});
