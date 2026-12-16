const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const vm = require('node:vm');

function fixture(platform, contentProtection) {
  const trays = [];
  const electron = {
    Menu: { buildFromTemplate: items => items, setApplicationMenu() {} },
    nativeImage: { createFromPath: () => ({ resize() { return this; } }) },
    Tray: class {
      constructor() { trays.push(this); }
      setToolTip(label) { this.label = label; }
      setContextMenu(items) { this.items = items; }
      destroy() { assert.ok(!this.destroyed); this.destroyed = true; }
    },
  };
  const filename = require.resolve('../src/main/window-menus.cjs');
  const load = createRequire(filename);
  const module = { exports: {} };
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module'], { filename })(
    name => name === 'electron' ? electron : load(name), module,
  );
  const preferences = { contentProtection, shortcuts: {} };
  const menus = module.exports.createWindowMenus({ root: '.', [platform]: true }, {
    answers: {}, providers: {}, recording: {}, sessions: {}, windows: {},
    settings: { state: { preferences } }, presentation: { ui: label => label },
  }, {});
  return { menus, preferences, trays };
}

test('macOS never creates a menu-bar icon at private startup and restores it once per exit from privacy', () => {
  const { menus, preferences, trays } = fixture('macOS', true);
  menus.initialize();
  menus.updateTray();
  assert.equal(trays.length, 0);

  for (const count of [1, 2]) {
    preferences.contentProtection = false;
    menus.updateTray();
    menus.updateTray();
    assert.equal(trays.length, count);
    assert.equal(trays.at(-1).label, 'Artёmio');
    assert.equal(trays.at(-1).items[0].label, 'Open Dashboard');
    preferences.contentProtection = true;
    menus.updateTray();
    menus.updateTray();
    assert.equal(trays.at(-1).destroyed, true);
  }
  menus.dispose();
  preferences.contentProtection = false;
  menus.updateTray();
  assert.equal(trays.length, 2);
});

test('privacy keeps the tray and its checked menu item on Windows and Linux', () => {
  for (const platform of ['windows', 'linux']) {
    const { menus, preferences, trays } = fixture(platform, false);
    menus.initialize();
    preferences.contentProtection = true;
    menus.updateTray();
    assert.equal(trays.length, 1);
    assert.ok(!trays[0].destroyed);
    assert.equal(trays[0].items.find(item => item.label === 'Privacy mode').checked, true);
    menus.dispose();
    assert.equal(trays[0].destroyed, true);
  }
});
