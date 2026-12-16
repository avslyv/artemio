const { createActions } = require('../src/main/actions.cjs');
const { defaultModes, localizeMode, upgradeModes } = require('../src/conversation/mode-presets.cjs');
const workflow = require('./helpers/workflow-harness.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('Action dispatch keeps the last handler, ignores inherited keys and reports only a command name', async () => {
  const events = [];
  const state = { windowHealth: { record: (...args) => events.push(args) } };
  const registry = createActions({
    windows: { state },
    one: { actions: { new: () => assert.fail('superseded') } },
    two: { actions: { new: (data, name) => [name, data], arbitrary: () => 'ok' } },
  });
  const request = { input: 'private text' };
  assert.deepEqual(await registry.action('new', request), ['new', request]);
  assert.equal(await registry.action('arbitrary'), 'ok');
  for (const key of ['constructor', 'toString', '__proto__', null, ['new']]) {
    await assert.rejects(registry.action(key), /Unknown action/);
  }
  assert.deepEqual(events, [['action', { action: 'new' }]]);
});

test('A new conversation has isolated attachments, delivery state, transcript and chat history', () => {
  const h = workflow();
  const previous = h.run('newSession()');
  h.run('seedPreview()');
  const current = h.run('newSession()');
  for (const key of ['messages', 'attachments', 'transcript', 'sentTranscriptKeys']) {
    assert.notEqual(current[key], previous[key]);
    assert.equal(current[key].length, 0);
  }
  assert.equal(previous.messages.length, 2);
  assert.equal(previous.messages[1].state, 'completed');
  assert.notEqual(previous.id, current.id);
  assert.equal(h.run('active().id'), current.id);
});

test('Preset migration is idempotent and keeps custom text, ordering and per-chat file collections', () => {
  const modes = defaultModes();
  const edited = { ...modes[0], instructions: 'custom text', notesTemplate: 'edited notes' };
  const saved = [edited, { id: 'my-mode' }, modes.find(m => m.id === 'plain')];
  const initial = structuredClone(saved);
  const next = upgradeModes(saved);
  assert.deepEqual(saved, initial);
  assert.deepEqual(upgradeModes(next), next);
  assert.deepEqual(localizeMode(next[0], 'ru'), edited);
  assert.deepEqual(next.filter(row => saved.includes(row)), saved);
  const restored = upgradeModes(saved);
  for (const mode of next.filter(row => !saved.includes(row))) {
    assert.notEqual(mode.files, restored.find(row => row.id === mode.id).files);
  }
});

test('Localized partial profiles expose both optional editor fields without filling in missing text', () => {
  for (const id of ['interview', 'existing-custom']) {
    assert.deepEqual(localizeMode({ id }, 'ru'), { id, instructions: undefined, notesTemplate: undefined });
    assert.deepEqual(localizeMode({ id, notesTemplate: 'old' }, 'ru'), {
      id, instructions: undefined, notesTemplate: 'old',
    });
  }
});
