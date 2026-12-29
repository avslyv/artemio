const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const scenario = require('./helpers/app-scenario.cjs');
const testDirectory = require('./helpers/test-directory.cjs');

async function fixture(t, platform = 'darwin') {
  const root = await fs.realpath(await testDirectory(t, 'quick-look'));
  const folder = path.join(root, 'folder');
  const file = path.join(folder, 'notes.txt');
  await fs.mkdir(folder);
  await fs.writeFile(file, 'Sample notes');
  const calls = [];
  class Dashboard extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
    isVisible() { return true; }
    isMinimized() { return false; }
    isDestroyed() { return false; }
    setContentProtection() {}
    setHiddenInMissionControl() {}
    previewFile(original) { calls.push(original); }
    closeFilePreview() { calls.push('close'); }
  }
  const app = scenario({ platform, BrowserWindow: Dashboard, dataDir: path.join(root, 'data'), fileSystem: fs });
  // Quick Look is a non-stealth affordance; privacy tests re-enable it explicitly.
  app.run('preferences.contentProtection = false');
  const dashboard = app.run('dashboard = createDashboard()');
  app.electron.dialog.showOpenDialog = async (_, { properties }) => ({ filePaths: [properties.includes('openDirectory') ? folder : file] });
  await app.action('add-context-files', 'global');
  t.after(() => app.run('closeMaterials()'));
  const context = { id: app.snapshot().contextItems[0].id, kind: 'context', profileId: 'global' };
  const preview = (item = context, sender = dashboard.webContents) => app.ipc.get('action')({ sender }, 'preview-material', item);
  return { app, calls, context, dashboard, file, preview };
}

test('Quick Look accepts a known context file only from the macOS dashboard', async t => {
  const { app, calls, context, dashboard, file, preview } = await fixture(t);
  assert.equal((await preview(context, app.run('win.webContents'))).ok, false);
  assert.equal((await preview({ ...context, id: file })).ok, false);
  assert.equal((await preview({ ...context, profileId: 'other' })).ok, false);
  assert.equal((await preview({ ...context, kind: 'knowledge' })).ok, false);
  await app.action('add-context-text', { text: 'Pasted', profileId: 'global' });
  assert.equal((await preview({ ...context, id: app.snapshot().contextItems[1].id })).ok, false);
  assert.deepEqual(calls, []);
  assert.equal((await preview({ ...context, path: '/ignored' })).ok, true);
  dashboard.emit('hide');
  assert.deepEqual(calls, [file, 'close']);
  await preview();
  await app.action('remove-context', context.id);
  assert.deepEqual(calls, [file, 'close', file, 'close']);
  const windows = await fixture(t, 'win32');
  assert.equal((await windows.preview()).ok, false);
  assert.deepEqual(windows.calls, []);
});

test('hiding the dashboard or enabling privacy cancels Quick Look even during a file check', async t => {
  const { app, dashboard, calls, preview, file } = await fixture(t);
  const pending = preview();
  dashboard.emit('minimize');
  await pending;
  assert.deepEqual(calls, []);
  await preview();
  app.run('preferences.contentProtection = true; applyPrivacy()');
  assert.equal((await preview()).ok, false);
  assert.deepEqual(calls, [file, 'close']);
  app.run('preferences.contentProtection = false');
  await preview();
  dashboard.webContents.emit('render-process-gone');
  assert.deepEqual(calls, [file, 'close', file, 'close']);
});

test('Quick Look uses the scanned original and refuses stale or removed knowledge documents', async t => {
  const { app, calls, file, preview } = await fixture(t);
  await app.action('add-knowledge-folder', 'global');
  const [doc] = app.snapshot().knowledgeDocuments;
  assert.ok(!JSON.stringify(doc).includes(file));
  const item = { id: doc.id, kind: 'knowledge', profileId: 'global' };
  assert.equal((await preview(item)).ok, true);
  const moved = path.join(path.dirname(file), 'record.txt');
  await fs.rename(file, moved);
  await fs.writeFile(file, 'Replacement');
  assert.equal((await preview(item)).ok, false);
  await app.run('refreshKnowledge()');
  assert.equal((await preview(item)).ok, true);
  assert.deepEqual(calls, [file, moved]);
  await app.action('remove-knowledge-document', doc.id);
  assert.equal((await preview(item)).ok, false);
  assert.deepEqual(calls, [file, moved, 'close']);
});
