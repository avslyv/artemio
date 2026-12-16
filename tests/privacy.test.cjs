const { WindowPrivacy } = require('../src/main/windows/privacy.cjs');
const { setImmediate: settle } = require('node:timers/promises');
const { test } = require('node:test');
const assert = require('node:assert/strict');

function fixture(t) {
  const values = {
    visible: true, focused: true, focusable: true, dock: true,
    protected: false, mission: false, skip: false,
  };
  const calls = [];
  function change(action, updates) {
    calls.push(action);
    Object.assign(values, updates);
  }
  const win = {
    blur: () => change('blur', { focused: false }),
    focus: () => change('focus', { focused: true }),
    isFocused: () => values.focused,
    hide: () => { values.visible = false; },
    show: () => change('show', { visible: true }),
    showInactive: () => change('inactive', { visible: true }),
    isVisible: () => values.visible,
  };
  for (const [api, field] of Object.entries({
    ContentProtection: 'protected', Focusable: 'focusable', SkipTaskbar: 'skip', HiddenInMissionControl: 'mission',
  })) {
    win['set' + api] = next => { values[field] = next; };
  }
  win.isContentProtected = () => values.protected;
  win.isFocusable = () => values.focusable;
  win.isHiddenInMissionControl = () => values.mission;
  const dock = {
    async show() { change('dock-show', { dock: true }); },
    hide: () => change('dock-hide', { dock: false }),
    isVisible: () => values.dock,
  };
  let clock = 0;
  let next;
  const privacy = new WindowPrivacy({
    platform: 'darwin', win, app: { dock }, now: () => clock,
    cancel() { next = undefined; },
    schedule(callback) { next = callback; return 1; },
  });
  t.after(() => privacy.dispose());
  async function tick() {
    clock += 1200;
    const run = next;
    next = undefined;
    run?.();
    await settle();
  }
  return { privacy, values, calls, tick };
}

test('Turning protection off restores window visibility and keyboard interaction', async t => {
  const { values, calls, tick, privacy } = fixture(t);
  const original = { ...values };
  privacy.apply({ noFocusWhenPrivate: true, contentProtection: true });
  await settle();
  assert.deepEqual(values, {
    protected: true, dock: false, visible: true, mission: true, skip: true, focusable: false, focused: false,
  });
  privacy.show();
  assert.equal(calls.at(-1), 'inactive');
  assert.equal(values.focused, false);
  for (const visible of [false, true]) {
    privacy.toggle();
    assert.equal(values.visible, visible);
    assert.equal(values.focused, false);
  }
  privacy.apply({ noFocusWhenPrivate: true, contentProtection: false });
  await tick();
  for (const key of ['protected', 'dock', 'mission', 'skip', 'focusable']) assert.equal(values[key], original[key]);
  privacy.show();
  assert.equal(values.focused, true);
});

test('Only the final Dock setting survives consecutive protection changes', async t => {
  const { privacy, values, tick } = fixture(t);
  const apply = contentProtection => privacy.apply({ contentProtection });
  [true, false].forEach(apply);
  await settle();
  await tick();
  assert.equal(values.dock, true);
  [true, false, true].forEach(apply);
  await tick();
  assert.equal(values.dock, false);
  assert.equal(values.focusable, true);
});

test('Screenshot recovery leaves keyboard focus with the foreground app', t => {
  const { privacy, values, calls } = fixture(t);
  privacy.apply({ contentProtection: true });
  values.focused = false;
  privacy.show({ focus: false });
  assert.equal(calls.at(-1), 'inactive');
  assert.equal(values.focused, false);
});

test('disposing privacy suppresses queued Dock changes and window state reads', async t => {
  const { privacy, values } = fixture(t);
  const changes = t.mock.fn();
  privacy.onChange = changes;
  privacy.apply({ contentProtection: true });
  privacy.dispose();
  privacy.win.isContentProtected = () => { throw new TypeError('Object has been destroyed'); };
  await settle();
  assert.equal(privacy.state(), undefined);
  assert.equal(changes.mock.callCount(), 0);
  assert.equal(values.dock, true);
});
