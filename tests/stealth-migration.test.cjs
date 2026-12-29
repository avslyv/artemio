const test = require('node:test');
const assert = require('node:assert/strict');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');
const { defaultPreferences, restorePreferences } = require('../src/main/preferences.cjs');
const { portableSettings } = require('../src/main/transfer-format.cjs');

function privacy({ contentProtection, noFocusWhenPrivate }) {
  return { contentProtection, noFocusWhenPrivate };
}

test('new profiles start in the dashboard with mini and stealth mode off', () => {
  for (const prefs of [defaultPreferences(), restorePreferences()]) {
    assert.deepEqual(privacy(prefs), { contentProtection: false, noFocusWhenPrivate: false });
    assert.equal(prefs.startInStealthMode, false);
    assert.equal(prefs.startInMiniMode, false);
    assert.equal(prefs.startupView, 'dashboard');
    assert.equal('stealthVersion' in prefs, false);
  }
});

test('old startup choices migrate to a single destination on restore and import', () => {
  for (const [startNewChatOnLaunch, startupView] of [[true, 'new-chat'], [false, 'dashboard']]) {
    const restored = restorePreferences({ startNewChatOnLaunch });
    assert.equal(restored.startupView, startupView);
    assert.equal('startNewChatOnLaunch' in restored, false);
    assert.deepEqual(portableSettings({ startNewChatOnLaunch }), { startupView });
  }
  const both = { startNewChatOnLaunch: true, startupView: 'last-chat' };
  assert.equal(restorePreferences(both).startupView, 'last-chat');
  assert.deepEqual(portableSettings(both), { startupView: 'last-chat' });
  assert.equal(restorePreferences({ startupView: 'unknown' }).startupView, 'dashboard');
  assert.deepEqual(portableSettings({ startupView: 'unknown' }), {});
});

test('upgrading and restarting preserve both privacy choices independently', () => {
  for (const contentProtection of [false, true]) {
    for (const noFocusWhenPrivate of [false, true]) {
      const saved = { contentProtection, noFocusWhenPrivate };
      const restored = restorePreferences(saved);
      assert.deepEqual(privacy(restored), saved);
      assert.equal(restored.startInStealthMode, false);
      assert.deepEqual(privacy(restorePreferences({ ...saved, stealthVersion: 1 })), saved);
      assert.deepEqual(privacy(restorePreferences(restored)), saved);
    }
  }
});

test('the last widget state never opts a profile into always starting in mini mode', () => {
  const widgetPlacement = { x: 25, y: 30, open: true };
  const restored = restorePreferences({ widgetPlacement });
  assert.equal(restored.startInMiniMode, false);
  assert.equal(restored.widgetPlacement.open, true);
  assert.equal(restorePreferences({ widgetPlacement, startInMiniMode: false }).startInMiniMode, false);
  assert.equal(restorePreferences({ widgetPlacement: { ...widgetPlacement, open: false }, startInMiniMode: true }).startInMiniMode, true);
});

test('always starting in stealth re-enables privacy on launch and switching it off keeps the last state', async t => {
  const dataDir = await testDirectory(t, 'startup-privacy');
  async function launch() {
    const app = scenario({ dataDir });
    await app.run('restoreHistory({})');
    app.run('restoreActiveSession()');
    return app;
  }
  async function quit(app) {
    assert.equal(await app.run('flush()'), true);
    await app.run('closeHistory()');
  }
  const first = await launch();
  await first.action('preferences', { startInStealthMode: true, startInMiniMode: true });
  const off = { contentProtection: false, noFocusWhenPrivate: false };
  const on = { contentProtection: true, noFocusWhenPrivate: true };
  assert.deepEqual(privacy(first.run('preferences')), off);
  assert.equal(first.run('mini'), false);
  await quit(first);

  const second = await launch();
  assert.deepEqual(privacy(second.run('preferences')), on);
  await second.action('preferences', off);
  assert.deepEqual(privacy(second.run('preferences')), off);
  await quit(second);

  const third = await launch();
  assert.deepEqual(privacy(third.run('preferences')), on);
  await third.action('preferences', { startInStealthMode: false });
  assert.deepEqual(privacy(third.run('preferences')), on);
  await quit(third);

  const fourth = await launch();
  assert.equal(fourth.run('preferences.startInStealthMode'), false);
  assert.equal(fourth.run('preferences.startInMiniMode'), true);
  assert.deepEqual(privacy(fourth.run('preferences')), on);
  await fourth.action('toggle-privacy');
  await quit(fourth);

  const fifth = await launch();
  assert.deepEqual(privacy(fifth.run('preferences')), { contentProtection: false, noFocusWhenPrivate: true });
  await quit(fifth);
});

test('older profiles keep the old defaults for missing privacy options', () => {
  assert.deepEqual(privacy(restorePreferences({ theme: 'dark' })), { contentProtection: false, noFocusWhenPrivate: false });
  assert.deepEqual(privacy(restorePreferences({ contentProtection: true })), { contentProtection: true, noFocusWhenPrivate: false });
});

test('imports keep explicit privacy choices and leave omitted options untouched', () => {
  assert.deepEqual(portableSettings({ contentProtection: false }), { contentProtection: false });
  assert.deepEqual(portableSettings({ noFocusWhenPrivate: true }), { noFocusWhenPrivate: true });
  assert.deepEqual(portableSettings({ stealthVersion: 1, contentProtection: false }), { contentProtection: false });
  const options = { startInStealthMode: true, startInMiniMode: false, startupView: 'new-chat', contentProtection: false };
  assert.deepEqual(portableSettings(options), options);
  assert.deepEqual(portableSettings({ startInStealthMode: 'false', startInMiniMode: 1, startNewChatOnLaunch: 'true' }), {});
});
