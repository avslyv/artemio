const test = require('node:test');
const assert = require('node:assert/strict');
const scenario = require('./helpers/app-scenario.cjs');
const { prompt } = require('../src/prompts/registry.cjs');
const { restorePreferences } = require('../src/main/preferences.cjs');
const { briefEffort } = require('../src/main/provider-models.cjs');

const hint = prompt('system/brief-reply');
const setPace = (app, replyPace) => app.action('widget-preferences', { replyPace });

function withMenu(options) {
  let menu;
  const app = scenario({ ...options, menu: {
    buildFromTemplate(items) { menu = items; return { popup() {} }; },
  } });
  app.run("selectedEffort = 'high'");
  app.openMenu = async () => {
    await app.action('choose-reply-pace');
    return menu;
  };
  return app;
}

test('the lightning menu persists only a valid choice and leaves the provider tier alone', async () => {
  const app = withMenu();
  assert.equal(restorePreferences({ replyPace: 'fast' }).replyPace, 'off');
  assert.equal(restorePreferences({ replyPace: 'auto' }).replyPace, 'auto');
  const choices = (await app.openMenu()).filter(item => item.type === 'radio');
  assert.deepEqual(Array.from(choices, item => item.checked), [true, false, false]);
  await choices[1].click();
  await setPace(app, 'fast');
  assert.equal(app.run('snapshot().preferences.replyPace'), 'auto');
  assert.equal(app.run('selectedServiceTier'), 'default');
  assert.equal((await app.openMenu()).find(item => item.checked).label, choices[1].label);
});

test('brief replies change only outgoing instructions and effort, including across retries', async () => {
  const app = scenario();
  app.run("selectedEffort='xhigh'; selectedServiceTier='fast'; preferences.smart=true");
  await setPace(app, 'always');
  const request = await app.send('Что ответить?');
  assert.equal(request.text, 'Что ответить?');
  assert.ok(request.instructions.endsWith(hint));
  assert.equal(request.effort, 'low');
  assert.equal(request.smart, true);
  assert.equal(request.serviceTier, 'fast');
  assert.equal(app.run('snapshot().briefReplyActive'), true);
  assert.equal(app.run('selectedEffort'), 'xhigh');
  assert.ok(!JSON.stringify(app.run('snapshot()')).includes(hint));
  app.complete({ text: 'Предложите пятницу.' });
  assert.equal(app.run('snapshot().briefReplyActive'), false);
  await setPace(app, 'off');
  await app.action('retry');
  const retry = app.calls.at(-1);
  assert.equal(retry.text, request.text);
  assert.equal(retry.effort, 'xhigh');
  assert.ok(!retry.instructions.includes(hint));
  assert.equal(app.chat().messages.length, 2);
  app.complete({ text: 'OK' });
});

test('brief effort respects advertised choices, inherited chat settings and low selections', async () => {
  const levels = (...values) => values.map(reasoningEffort => ({ reasoningEffort }));
  assert.equal(briefEffort(levels('high', 'low', 'minimal'), 'high'), 'minimal');
  assert.equal(briefEffort(levels('high', 'low'), 'none'), 'none');
  assert.equal(briefEffort(levels('default', 'high'), 'default'), 'default');
  assert.equal(briefEffort([], 'high'), 'high');
  const app = scenario();
  app.run("active().codexTarget={id:'linked', model:'fixture'}");
  await setPace(app, 'always');
  const linked = await app.send('Hello');
  assert.equal(linked.effort, 'low');
  assert.equal(linked.model, undefined);
  assert.equal(linked.text, 'Hello');
  assert.ok(!linked.instructions.includes(hint));
  assert.equal(app.chat().codexModelSettings, undefined);
  app.complete({ text: 'OK' });
});

test('auto follows short exchanges, respects requests for depth, resets after a pause and isolates chats', async () => {
  const app = scenario();
  app.run("Date.now = () => clock; let clock = 100000; selectedEffort='high'");
  await setPace(app, 'auto');
  const check = async (text, effort) => {
    const request = await app.send(text);
    assert.equal(request.effort, effort, text);
    assert.equal(request.instructions.includes(hint), effort === 'low');
    app.complete({ text: 'Done' });
  };
  await check('Что выбрать?', 'high');
  app.run('clock += 6000');
  await check('А почему?', 'low');
  await check('Распиши подробно по шагам', 'high');
  await check('Explain in detail', 'high');
  await check('x'.repeat(250), 'high');
  app.run('clock += 30000');
  await check('Ещё вопрос', 'high');
  await app.action('new');
  await check('Another topic', 'high');
  app.run('clock += 30000');
  await check('Кратко, что сказать?', 'low');
});

test('auto measures time to the first visible text, not how long a stream lasts', async () => {
  for (const [first, expected] of [[100, 'high'], [12000, 'low']]) {
    let ms = 0;
    const app = scenario({ now: () => ms });
    app.run("Date.now = () => clock; let clock = 100000; selectedEffort='high'");
    await setPace(app, 'auto');
    await app.send('First question');
    ms = first;
    app.codex.emit('delta', 'First line');
    ms = 30000;
    app.complete({ text: ' and the rest' });
    app.run('clock += 25000');
    assert.equal((await app.send('Next?')).effort, expected);
    app.complete({ text: 'Done' });
  }
});

test('live dialogue uses recent speaker changes and ignores monologues, old speech and voice playback', async () => {
  for (const [fields, expected] of [
    [{ source: 'Me' }, 'low'], [{ speaker: 2 }, 'low'], [{}, 'high'],
    [{ source: 'Me', duringVoicePlayback: true }, 'high'], [{ source: 'Me', at: 1 }, 'high'],
  ]) {
    const app = scenario();
    app.run("Date.now = () => 100000; selectedEffort='high'");
    await setPace(app, 'auto');
    app.speak('Предлагаю пятницу.', { at: 93, ...fields });
    app.speak('В какое время?', { at: 97 });
    const request = await app.send({ kind: 'auto-reply' });
    assert.equal(request.effort, expected);
    app.complete({ text: 'В два часа.' });
  }
});

test('notes, summaries, mail and fact checks keep their normal instructions and effort', async () => {
  const app = scenario();
  app.run("selectedEffort='high'");
  await setPace(app, 'always');
  app.speak('The meeting is tomorrow.');
  for (const kind of ['notes', 'recap', 'email', 'factcheck']) {
    const request = await app.send({ kind });
    assert.equal(request.effort, 'high');
    assert.ok(!request.instructions.includes(hint));
    app.complete({ text: 'Done' });
  }
});

test('a one-time restart waits for interruption and reuses the same turn without taking new speech', async () => {
  const app = withMenu();
  let stops = 0;
  app.codex.interrupt = async () => { stops++; };
  app.speak('First question?', { id: 'one' });
  const initial = await app.send('Help');
  app.speak('Another question?', { id: 'two' });
  const restart = (await app.openMenu())[0];
  await restart.click();
  await restart.click();
  assert.equal(stops, 1);
  assert.equal(app.calls.length, 1);
  app.complete({ status: 'interrupted' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app.calls.length, 2);
  assert.equal(app.calls[1].text, initial.text);
  assert.equal(app.calls[1].effort, 'low');
  assert.ok(app.calls[1].instructions.includes(hint));
  assert.equal(app.chat().messages.length, 2);
  assert.deepEqual([...app.chat().sentTranscriptKeys], ['one']);
  app.complete({ text: 'OK' });
  assert.equal((await app.send('Next')).effort, 'high');
  app.complete({ text: 'OK' });
});

test('a stale menu cannot interrupt a streaming answer or the next turn', async () => {
  const app = withMenu();
  let stops = 0;
  app.codex.interrupt = async () => { stops++; };
  await app.send('One');
  const restart = (await app.openMenu())[0];
  app.codex.emit('delta', 'Hi');
  await restart.click();
  app.complete();
  await app.send('Two');
  await restart.click();
  app.complete({ text: 'OK' });
  assert.equal(stops, 0);
  assert.equal(app.calls.length, 2);
});

test('a normal stop or an answer that already finished wins a race against a brief retry', async () => {
  for (const status of ['completed', 'interrupted']) {
    const app = withMenu();
    app.codex.interrupt = async () => {};
    await app.send('Question');
    await (await app.openMenu())[0].click();
    assert.equal(app.run('snapshot().canRestartBriefly'), false);
    if (status === 'interrupted') await app.action('stop');
    app.complete({ status, text: status === 'completed' ? 'Ready' : '' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.calls.length, 1);
    assert.equal(app.chat().messages.at(-1).state, status);
  }
});

test('stopping a long wait makes the next short request brief, with no unsolicited retry', async () => {
  let ms = 0;
  const app = withMenu({ now: () => ms });
  await setPace(app, 'auto');
  await app.send('Initial question');
  ms = 120000;
  app.complete({ status: 'interrupted' });
  assert.equal(app.calls.length, 1);
  assert.equal((await app.send('А в итоге?')).effort, 'low');
  app.complete({ text: 'Done' });
});

test('blocking API clients retry after releasing the request and do not replay the hint in history', async () => {
  const app = withMenu();
  app.run("selectedProvider = 'openai'; models[0].supportedReasoningEfforts = []");
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  app.codex.interrupt = async () => {
    app.complete({ status: 'interrupted' });
    first.resolve({ interrupted: true });
  };
  app.codex.ask = async request => {
    app.calls.push(request);
    if (app.calls.length === 1) {
      started.resolve();
      return first.promise;
    }
    app.complete({ text: 'Done' });
  };
  const waiting = app.action('ask', { text: 'Question' });
  await started.promise;
  await (await app.openMenu())[0].click();
  assert.notEqual(await waiting, false);
  assert.equal(app.calls.length, 2);
  assert.ok(app.calls[1].instructions.includes(hint));
  assert.equal(app.chat().messages.length, 2);
  const next = await app.send('Next');
  assert.ok(!JSON.stringify(next).includes(hint));
  assert.equal(next.history.length, 2);
});
