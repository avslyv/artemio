const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { APP_NAME } = require('../src/shared/branding.cjs');
const { importLegacyHistory } = require('../src/main/history-migration.cjs');

test('history import requires an explicit source and leaves isolated profiles alone', () => {
  const harness = require('./helpers/workflow-harness.cjs');
  const source = path.resolve('import-source');
  const requested = { ARTEMIO_IMPORT_FROM: source };
  const lookup = env => harness({ env }).run('importFrom');
  assert.equal(lookup({}), undefined);
  assert.equal(lookup(requested), source);
  assert.equal(lookup({ ...requested, ARTEMIO_DATA_DIR: path.resolve('dev') }), undefined);
});

test('Artёmio imports history and rewrites stored image paths only once', async t => {
  const temp = await testDirectory(t, 'migration');
  const old = path.join(temp, 'Previous profile');
  const target = path.join(temp, APP_NAME);
  const originalImage = path.join(old, 'images', 'a.png');
  const unrelated = path.join(old, 'images-extra', 'a.png');
  await fs.mkdir(path.dirname(originalImage), { recursive: true });
  await fs.writeFile(originalImage, 'image fixture');
  const history = {
    preferences: { uiLocale: 'ru' },
    quickReplyAttachments: [[{ path: originalImage }, { path: unrelated }]],
    sessions: [{
      draft: originalImage,
      codexProject: { folder: old, voice: true, identity: '1:2:3' },
      attachments: [{ path: originalImage }],
      messages: [{ images: [{ path: originalImage }, { path: unrelated }] }],
      lastPreparedRequest: { transcribedImages: [{ path: originalImage }] },
    }],
  };
  await fs.writeFile(path.join(old, 'history.json'), JSON.stringify(history));
  await importLegacyHistory(old, target);
  const read = async () => JSON.parse(await fs.readFile(path.join(target, 'history.json'), 'utf8'));
  const imported = await read();
  const updatedPath = path.join(target, 'images', 'a.png');
  assert.equal(imported.preferences.uiLocale, 'ru');
  assert.deepEqual(imported.quickReplyAttachments[0].map(image => image.path), [updatedPath, unrelated]);
  assert.equal(imported.sessions[0].draft, originalImage);
  assert.equal(imported.sessions[0].codexProject, undefined);
  assert.equal(imported.sessions[0].attachments[0].path, updatedPath);
  assert.deepEqual(imported.sessions[0].messages[0].images.map(image => image.path), [updatedPath, unrelated]);
  assert.equal(imported.sessions[0].lastPreparedRequest.transcribedImages[0].path, updatedPath);
  assert.equal(await fs.readFile(updatedPath, 'utf8'), 'image fixture');
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(old, 'history.json'), 'utf8')), history);
  await fs.writeFile(path.join(old, 'history.json'), JSON.stringify({ sessions: [] }));
  await importLegacyHistory(old, target);
  assert.deepEqual(await read(), imported);
});
