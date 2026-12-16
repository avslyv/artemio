const test = require('node:test');
const assert = require('node:assert/strict');
const scenario = require('./helpers/app-scenario.cjs');

const settle = () => new Promise(resolve => setImmediate(resolve));

test('a unique matching transcript phrase restores the original word locally', async () => {
  const app = scenario();
  app.speak('Порядок релиза пока не определён.');
  let requests = 0;
  app.codex.generateText = async () => { requests++; };
  await app.send({ kind: 'notes' });
  app.complete({ text: 'Обсудили сервис. Порядок релиза пока не तयён. [[T1]]' });
  assert.equal(app.chat().notes, 'Обсудили сервис. Порядок релиза пока не определён. [[T1]]');
  assert.equal(requests, 0);
});

test('session notes repair a mixed-script word across deltas without rewriting the rest of the notes', async () => {
  const app = scenario();
  app.speak('Уточним порядок релиза позднее.', { id: 'release' });
  app.speak('Другой вопрос из расшифровки.', { id: 'other' });
  const requests = [];
  app.codex.generateText = async request => {
    requests.push(request);
    return '["определён"]';
  };
  await app.send({ kind: 'notes' });
  const start = '## Краткое резюме\nОтмену вынесли в отдельный метод; порядок релиза пока не ';
  app.codex.emit('delta', start + 'तय');
  app.complete({ text: 'ён. [[T1]]' });
  await settle();
  assert.equal(app.chat().notes, start + 'определён. [[T1]]');
  assert.deepEqual([...app.chat().notesTranscriptKeys], ['release', 'other']);
  assert.equal(app.chat().messages.length, 0);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, app.calls[0].model);
  assert.match(requests[0].text, /порядок релиза пока не/);
  assert.match(requests[0].text, /तयён/);
  assert.doesNotMatch(requests[0].text, /Другой вопрос|Уточним/);
  assert.equal(app.snapshot().generatingNotes, false);
});

test('updating notes checks previous mistakes and applies multiple corrections in one pass', async () => {
  const app = scenario();
  app.chat().notes = 'Срок не तयён. [[T1]]';
  app.speak('Срок ещё обсуждается.', { id: 'one' });
  app.speak('Проверку завершили.', { id: 'two' });
  let calls = 0;
  app.codex.generateText = async () => { calls++; return '["определён","завершена"]'; };
  const request = await app.send({ kind: 'notes' });
  assert.match(request.text, /Update the saved session notes/);
  app.codex.emit('message', { text: 'Срок не तयён. [[T1]]\nПроверка завер完ена. [[T2]]' });
  app.complete();
  await settle();
  assert.equal(app.chat().notes, 'Срок не определён. [[T1]]\nПроверка завершена. [[T2]]');
  assert.equal(calls, 1);
});

test('a local correction shifts later word offsets without sending unrelated lines for repair', async () => {
  const app = scenario();
  app.speak('Порядок релиза пока не утверждён.');
  let context;
  app.codex.generateText = async request => {
    context = JSON.parse(request.text);
    return '["принято"]';
  };
  await app.send({ kind: 'notes' });
  app.complete({ text: 'Порядок релиза пока не तयён. [[T1]]\nРешение не приめто.' });
  await settle();
  assert.deepEqual(context, [{ before: 'Решение не ', word: 'приめто', after: '.' }]);
  assert.equal(app.chat().notes, 'Порядок релиза пока не утверждён. [[T1]]\nРешение не принято.');
});

test('ordinary multilingual text, product names, code and URLs do not trigger another request', async () => {
  const app = scenario();
  let calls = 0;
  app.codex.generateText = async () => { calls++; };
  const text = 'Artёmio и REST API, Node.js, CI/CD, IT-отдел, JavaScript. Решено ✅ तय है.\n' +
    'Пример `тест测试` и [ссылка](https://example.org/тест测试). [[T1]]';
  app.speak('Обсудили API.');
  await app.send({ kind: 'notes' });
  app.complete({ text });
  assert.equal(app.chat().notes, text);
  assert.equal(calls, 0);
});

test('a failed spelling check preserves saved notes, timing and pending transcript coverage', async () => {
  for (const result of ['["तयён"]', '["ён"]', '["совсем"]', '["подтверждён [[T2]]"]', '[]', 'invalid', null]) {
    const app = scenario();
    app.run("preferences.uiLocale='ru'; preferences.autoNotes=true");
    app.speak('Обсудили релиз.', { id: 'original' });
    const saved = { notes: 'Релиз. [[T1]]', notesAt: 1, notesTiming: { totalMs: 42 }, notesTranscriptKeys: ['original'] };
    Object.assign(app.chat(), saved);
    app.speak('Порядок уточним.', { id: 'pending' });
    app.codex.generateText = async () => {
      if (result === null) throw new Error('unavailable');
      return result;
    };
    await app.action('end-session');
    app.complete({ text: 'Порядок пока не तयён. [[T2]]' });
    await settle();
    for (const key of Object.keys(saved)) assert.deepEqual(app.chat()[key], saved[key]);
    assert.match(app.snapshot().problem, /заметк/i);
    assert.equal(app.snapshot().busy, false);
    await app.action('end-session');
    assert.match(app.calls[1].text, /Порядок уточним/);
    app.complete({ text: 'Порядок уточнят. [[T2]]' });
  }
});

test('a severely garbled draft is rejected without sending an unbounded repair request', async () => {
  const app = scenario();
  let requests = 0;
  app.codex.generateText = async () => { requests++; };
  app.speak('Срок уточним.');
  await app.send({ kind: 'notes' });
  app.complete({ text: 'Срок не तयён. '.repeat(100) });
  await settle();
  assert.equal(requests, 0);
  assert.equal(app.chat().notes, '');
  assert.match(app.snapshot().problem, /mixed-script/);
});

test('ambiguous words respect preview cancellation and never send the correction request', async () => {
  const app = scenario();
  app.speak('Порядок релиза пока не обсуждён.');
  app.speak('Порядок релиза пока не определён.');
  app.run('preferences.previewRequests=true');
  const first = app.send({ kind: 'notes' });
  await settle();
  const approve = send => app.action('resolve-request-preview', { id: app.run('requestPreview.id'), send });
  await approve(true);
  await first;
  let requests = 0;
  app.codex.generateText = async () => { requests++; };
  app.complete({ text: 'Порядок релиза пока не तयён.' });
  assert.match(app.run('requestPreview.text'), /तयён/);
  assert.equal(app.snapshot().generatingNotes, true);
  await approve(false);
  await settle();
  assert.equal(requests, 0);
  assert.equal(app.chat().notes, '');
  assert.equal(app.snapshot().busy, false);
  assert.equal(app.snapshot().problem, '');
});

test('stopping a pending correction discards a late result and leaves the chat ready', async () => {
  const app = scenario();
  app.speak('Обсудили релиз.');
  const result = Promise.withResolvers();
  let signal;
  app.codex.generateText = request => { signal = request.signal; return result.promise; };
  await app.send({ kind: 'notes' });
  app.complete({ text: 'Порядок не तयён.' });
  assert.equal(app.snapshot().generatingNotes, true);
  assert.equal(app.snapshot().busy, true);
  await app.action('stop');
  assert.equal(signal.aborted, true);
  result.resolve('["определён"]');
  await settle();
  assert.equal(app.chat().notes, '');
  assert.equal(app.snapshot().generatingNotes, false);
  assert.equal(app.snapshot().busy, false);
  assert.equal(app.snapshot().problem, '');
  await app.send('Explain the example');
  app.complete({ text: 'तयён' });
  assert.equal(app.chat().messages.at(-1).text, 'तयён');
});
