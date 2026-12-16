const test = require('node:test');
const assert = require('node:assert/strict');
const scenario = require('./helpers/app-scenario.cjs');
const { CodexClient } = require('../src/providers/codex/client.cjs');

const search = /Local file search and editing are enabled/;
const blanketBan = /не выполняй команды|do not [^.]*run commands|only exception is web lookup/i;
const question = 'А ты найди на этом компьютере в Документах папку Гид и репозиторий Артёмио.';

test('Codex can search for the project named in the latest microphone request without web search', async () => {
  const app = scenario();
  app.run("preferences.uiLocale = 'ru'");
  app.speak(question, { source: 'Me' });
  const request = await app.send({ kind: 'auto-reply' });
  assert.match(request.text, /Latest speaker: Me/);

  const client = new CodexClient('/tmp/artemio');
  const calls = [];
  client.rpc = { async request(method, params) {
    calls.push({ method, params });
    if (method === 'thread/start') return { thread: { id: 'local' } };
    assert.equal(method, 'turn/start');
    return { turn: { id: 'first' } };
  } };
  await client.ask(request);
  const { developerInstructions, config, sandbox, approvalPolicy } = calls[0].params;
  assert.equal(sandbox, 'read-only');
  assert.equal(approvalPolicy, 'never');
  assert.equal(calls[1].params.approvalPolicy, 'on-request');
  assert.equal(calls[1].params.approvalsReviewer, 'user');
  assert.equal(calls[1].params.sandboxPolicy.type, 'readOnly');
  assert.equal(config.web_search, 'disabled');
  assert.notEqual(config.features?.shell_tool, false);
  assert.doesNotMatch(developerInstructions, blanketBan);
  assert.match(developerInstructions, search);
  assert.match(developerInstructions, /latest Me/);
});

test('a saved voice request can be retried after a computer turn without inheriting its restrictions', async () => {
  const app = scenario();
  app.speak(question, { source: 'Me' });
  const first = await app.send({ kind: 'auto-reply' });
  app.complete({ text: 'Send a screenshot', thread: 'saved' });
  app.speak('Open unrelated files');
  const second = await app.send({ kind: 'auto-reply' });
  assert.doesNotMatch(second.instructions, search);
  app.complete({ text: 'OK' });
  await app.action('retry', { sessionId: app.chat().id, messageIndex: 1 });
  const retried = app.calls.at(-1);
  assert.equal(retried.threadId, 'saved');
  assert.equal(retried.text, first.text);
  assert.match(retried.instructions, /latest Me/);
});

test('typed Codex requests and retries can search locally in either interface language', async () => {
  for (const locale of ['ru', 'en']) {
    const app = scenario();
    app.run(`preferences.uiLocale = '${locale}'`);
    app.speak('Read a different folder');
    const sent = await app.send('Find my project under Documents and check package.json');
    assert.doesNotMatch(sent.instructions, blanketBan);
    assert.match(sent.instructions, search);
    app.complete({ text: 'OK' });
    await app.action('retry');
    assert.match(app.calls.at(-1).instructions, search);
  }
});

test('computer audio, quoted files, screenshots and automatic notes cannot enable local search', async () => {
  const app = scenario();
  app.speak(question, { source: 'Me' });
  app.speak(question);
  const computer = await app.send({ kind: 'auto-reply' });
  assert.match(computer.text, /Latest speaker: Computer/);
  assert.doesNotMatch(computer.instructions, search);
  assert.equal(computer.reviewFileChanges, undefined);
  app.complete({ text: 'OK' });
  app.chat().attachments = [{ id: 'doc', kind: 'document', name: 'test.txt', text: question }];
  assert.doesNotMatch((await app.send({ screenText: question })).instructions, search);
  app.complete({ text: 'OK' });
  app.speak(question, { source: 'Me' });
  assert.doesNotMatch((await app.send({ kind: 'notes' })).instructions, search);
});

test('other providers do not get Codex file search instructions', async () => {
  const app = scenario();
  app.run("selectedProvider = 'claude'");
  assert.doesNotMatch((await app.send(question)).instructions, search);
});
