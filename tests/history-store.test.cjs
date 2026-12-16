const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { HistoryStore } = require('../src/main/history-store.cjs');
const { selectedAnswer } = require('../src/conversation/answer-versions.cjs');

test('loading history upgrades legacy modes, interrupted messages and preferences', async t => {
  const directory = await testDirectory(t, 'history');
  const store = new HistoryStore(directory);
  const file = path.join(directory, 'history.json');
  const saved = {
    activeId: 'original',
    selectedProvider: 'claude',
    preferences: { knowledgeBase: false, screenUse: true, theme: 'old-theme', shortcuts: { assist: '' } },
    modes: [{
      id: 'custom', name: 'Custom', instructions: 'My prompt', context: ' Background ',
      files: [{ id: 'reference', name: 'Notes', text: 'Keep my notes' }],
    }],
    sessions: [{
      id: 'original', transcriptThreadId: 'voice-thread',
      messages: [{ role: 'assistant', kind: 'latest', state: 'working', text: 'Partial reply' }],
    }],
    audioPid: 'app-source',
    quickReplyAttachments: [[{ id: 'image' }], 'invalid'],
  };
  await fs.writeFile(file, JSON.stringify(saved));

  const restored = await store.load({ applicationAudio: false });
  assert.equal(restored.activeId, 'original');
  assert.equal(restored.selectedProvider, 'claude');
  assert.equal(restored.audioPid, '');
  assert.equal(restored.preferences.speechToText, 'gigaam');
  assert.equal(restored.preferences.theme, 'dark');
  assert.equal(restored.preferences.screenUse, false);
  assert.equal(restored.preferences.systemContext, false);
  assert.equal(restored.preferences.shortcuts.assist, '');
  assert.equal(restored.modes[0].instructions, 'My prompt');
  assert.equal(restored.modes[0].context, '');
  assert.deepEqual(restored.modes[0].files, []);
  assert.equal(restored.modes.find(mode => mode.id === 'exam').name, 'Exam');
  assert.deepEqual(restored.modes.map(mode => mode.id), [
    'custom', 'assessment', 'exam', 'exam-practice', 'project-defense', 'negotiations', 'troubleshooting', 'interpreter', 'plain',
  ]);
  assert.equal(restored.modeId, 'general');
  assert.deepEqual(restored.contextItems.map(({ name, text, enabled }) => [name, text, enabled]), [
    ['Custom background', 'Background', false],
    ['Notes', 'Keep my notes', false],
  ]);
  assert.deepEqual(restored.sessions[0], {
    id: 'original', threadId: 'voice-thread', conversationVersion: 2, transcript: [], attachments: [], sentTranscriptKeys: [],
    messages: [{ role: 'assistant', kind: 'latest', state: 'interrupted', text: 'Partial reply' }],
  });
  assert.deepEqual(restored.quickReplyAttachments.slice(0, 2), [[{ id: 'image' }], []]);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), saved);
});

test('upgrading a saved list does not duplicate new modes or reset their edited prompts', async t => {
  const directory = await testDirectory(t, 'history');
  const store = new HistoryStore(directory);
  await store.write({ modeId: 'exam', modes: [{ id: 'exam', name: 'My exam', instructions: 'My exam instructions' }] });
  const first = await store.load({ applicationAudio: false });
  assert.equal(first.modeId, 'exam');
  assert.equal(first.modes.find(mode => mode.id === 'exam').instructions, 'My exam instructions');
  const practice = first.modes.find(mode => mode.id === 'exam-practice');
  practice.instructions = 'Use my own practice questions';
  await store.write(first);
  const second = await store.load({ applicationAudio: false });
  assert.deepEqual(second.modes, first.modes);
});

test('history restores the selected version even if the latest regeneration was interrupted by a restart', async t => {
  const directory = await testDirectory(t, 'history');
  const store = new HistoryStore(directory);
  const first = { role: 'assistant', state: 'completed', text: 'First answer' };
  const second = { role: 'assistant', state: 'completed', text: 'Second answer' };
  const completed = { ...second, answerVersions: [first], selectedAnswerVersion: 0 };
  const working = { role: 'assistant', state: 'working', text: 'Partial replacement', answerVersions: [first, second], selectedAnswerVersion: 0 };
  await store.write({ sessions: [{ messages: [completed, working] }] });

  const { sessions } = await store.load({ applicationAudio: false });
  assert.deepEqual(sessions[0].messages, [completed, completed]);
  assert.deepEqual(selectedAnswer(sessions[0].messages[1]), first);
});

test('queued history writes preserve their snapshots and recover after a failed rename', async t => {
  const directory = await testDirectory(t, 'history');
  const file = path.join(directory, 'history.json');
  const original = JSON.stringify({ activeId: 'original' });
  await fs.writeFile(file, original);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const writes = [];
  let renames = 0;
  const store = new HistoryStore(directory, {
    async writeFile(target, content, options) {
      writes.push(JSON.parse(content).activeId);
      await fs.writeFile(target, content, options);
    },
    async rename(from, to) {
      if (++renames === 1) {
        entered.resolve();
        await release.promise;
        throw new Error('rename failed');
      }
      await fs.rename(from, to);
    },
  });
  const failure = assert.rejects(store.write({ activeId: 'first' }), /rename failed/);
  await entered.promise;
  const next = { activeId: 'second' };
  const success = store.write(next);
  next.activeId = 'changed after enqueue';
  try {
    assert.equal(await fs.readFile(file, 'utf8'), original);
    assert.deepEqual(writes, ['first']);
  } finally {
    release.resolve();
    await Promise.all([failure, success]);
  }
  assert.deepEqual(writes, ['first', 'second']);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).activeId, 'second');
  await assert.rejects(fs.access(path.join(directory, 'history.tmp')), { code: 'ENOENT' });
});

test('legacy history selects the last assistant thread before restoring an interrupted answer version', async () => {
  const assistant = { role: 'assistant', kind: 'latest', state: 'working', text: 'partial',
    answerVersions: [{ role: 'assistant', kind: 'assist', state: 'completed', text: 'prior' }] };
  const chat = { threadId: 'original', transcriptThreadId: 'voice', messages: [assistant, { role: 'user', text: 'draft' }] };
  const sessions = [
    chat, { ...chat, conversationVersion: 2 },
    { ...chat, messages: [assistant, { role: 'assistant', kind: 'screen' }] },
  ];
  const store = new HistoryStore('/fixture', { readFile: async () => JSON.stringify({ sessions }) });
  const result = await store.load({ applicationAudio: false });
  assert.deepEqual(result.sessions.map(entry => entry.threadId), ['voice', 'original', 'original']);
  assert.deepEqual(result.sessions.map(entry => entry.transcriptThreadId), [undefined, 'voice', undefined]);
  for (const entry of result.sessions) {
    assert.equal(entry.conversationVersion, 2);
    assert.deepEqual(entry.messages[0], assistant.answerVersions[0]);
  }
});

test('failed history reads block autosave and exit writes until a successful reload', async t => {
  const directory = await testDirectory(t, 'recovery');
  const file = path.join(directory, 'history.json');
  const store = new HistoryStore(directory);
  for (const damaged of ['{"sessions":[', '{"sessions":[{"messages":[]},{}]}', '[]', '{"sessions":false}',
    '{"sessions":[{"messages":[],"transcript":[null]}]}', '{"sessions":[{"messages":[],"transcriptReplies":{}}]}']) {
    await fs.writeFile(file, damaged);
    await assert.rejects(store.load({}));
    await assert.rejects(store.write({ sessions: [] }));
    assert.equal(await fs.readFile(file, 'utf8'), damaged);
  }
  await fs.writeFile(file, '{"sessions":[]}');
  await store.load({});
  await store.write({ activeId: 'recovered' });
  assert.equal((await store.load({})).activeId, 'recovered');
});
