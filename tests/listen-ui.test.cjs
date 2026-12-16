const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { NodeFilter } = require('linkedom');

const scenario = require('./helpers/app-scenario.cjs');
const createPanelDOM = require('./helpers/panel-dom.cjs');

function panelDOM() {
  const page = createPanelDOM();
  page.window.artemio = {
    snapshot: async () => ({}),
    onLevel() {},
    onState() {},
  };
  return page;
}

function panelContext(window, overrides = {}) {
  return vm.createContext({
    window, document: window.document, console, setTimeout, clearTimeout,
    ArtemioI18n: require('../src/shared/i18n.js'),
    ArtemioAnswerVoice: require('../src/shared/answer-voice.js'),
    ...overrides,
  });
}

function mockExplanationDialog(document) {
  const dialog = document.getElementById('transcript-explanation');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  return dialog;
}

function loadPanelScripts(context) {
  context.NodeFilter = NodeFilter;
  for (const script of ['../shared/controls.js', '../shared/file-icon-theme.js', '../shared/file-icons.js', 'chat-search.js', 'image-preview.js', 'quick-settings.js', 'audio-check-view.js', 'chat-viewport.js', 'code-block-controls.js', 'chat-messages.js', 'recording-view.js', 'assistant-wave.js', 'live.js', 'project-folders.js', 'note-sources.js', 'panel.js']) {
    const filename = require.resolve('../src/renderer/panel/' + script);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
}

test('chat typesets LaTeX in saved and streaming answers without changing code or prices', () => {
  const { window, document } = panelDOM();
  Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat' });
  const marked = new (require('marked').Marked)();
  const context = panelContext(window, { marked,
    DOMPurify: { sanitize: html => html } });
  window.marked = marked;
  vm.runInContext(fs.readFileSync(require.resolve('katex/dist/katex.js'), 'utf8'), context);
  window.katex = context.katex;
  vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/panel/chat-math.js'), 'utf8'), context);
  loadPanelScripts(context);

  const answer = { role: 'assistant', state: 'complete', text: String.raw`1. Разложим \(M\). Поскольку \(\pi_1(M)\) тривиальна.
2. Рассмотрим \(\mathbb Z^2\) и $S^3$.` };
  const prefix = 'Prices range from $5 to $10. Literal example: `\\(x\\)`.\n\n```latex\n$$x$$\n```\n\n';
  const source = String.raw`\begin{aligned}
  F(x) &= \int_0^x \frac{\sqrt{1+t^2}}{1+t^4}\,dt \\
  A &= \begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}
\end{aligned}`;
  const streaming = { role: 'assistant', state: 'working', text: `${prefix}\\[\n${source}` };
  context.fixture = { session: { id: 'math-chat', messages: [answer, streaming], notes: '$$a^2+b^2=c^2$$' } };
  vm.runInContext('chatMessages.render(fixture); renderNotes(fixture)', context);
  const [saved, latest] = document.querySelectorAll('.message.assistant');
  assert.deepEqual(Array.from(saved.querySelectorAll('li .katex annotation'), node => node.textContent),
    ['M', String.raw`\pi_1(M)`, String.raw`\mathbb Z^2`, 'S^3']);
  assert.equal(latest.querySelector('.katex'), null);
  assert.match(latest.textContent, /Prices range from \$5 to \$10\./);
  assert.equal(latest.querySelector('code').textContent, String.raw`\(x\)`);
  assert.equal(latest.querySelector('pre code').textContent.trim(), '$$x$$');
  assert.ok(document.querySelector('#notes-content .katex-display'));

  streaming.text += '\n\\]';
  vm.runInContext('chatMessages.render(fixture)', context);
  const display = latest.querySelector('.katex-display');
  assert.equal(display.querySelector('annotation').textContent, source);
  assert.ok(display.querySelector('mfrac'));
  assert.ok(display.querySelector('msqrt'));
  assert.ok(display.querySelector('mtable mtable'));

  streaming.text += '\n\n' + String.raw`Unfinished \(x, valid \(y\), invalid \(\nosuchcommand{z}\), then $z$.`;
  streaming.state = 'complete';
  vm.runInContext('chatMessages.render(fixture)', context);
  assert.deepEqual(Array.from(latest.querySelectorAll('p .katex annotation'), node => node.textContent), ['y', 'z']);
  assert.ok(latest.textContent.includes(String.raw`\(\nosuchcommand{z}\)`));
});

test('Send localizes speech sent with a queued screenshot and switches existing bubbles between languages', async () => {
  const { window, document } = panelDOM();
  const main = scenario();
  Object.assign(window.artemio, {
    action: async (name, value) => ({ ok: true, value: await main.action(name, value) }),
  });
  const context = panelContext(window);
  loadPanelScripts(context);
  const render = () => {
    context.fixture = main.snapshot();
    vm.runInContext('render(fixture)', context);
  };
  main.run("preferences.uiLocale = 'ru'; preferences.showRequestDetails = false; listening = true");
  const speech = [
    { source: 'Me', text: 'Что видно на снимке?' },
    { source: 'Computer', speaker: 2, text: 'Это второй экран.' },
  ];
  main.audio.flush = async () => {
    const entry = speech.shift();
    if (entry) main.audio.emit('transcript', {
      ...entry, sessionId: main.run('activeId'), at: 1,
    });
  };
  const send = () => document.getElementById('ask-form').onsubmit({ preventDefault() {} });
  render();
  await document.getElementById('screen').onclick();
  assert.equal(main.calls.length, 0);
  render();
  await send();
  assert.equal(main.calls[0].images.length, 1);
  assert.match(main.calls[0].text, /Me: Что видно на снимке\?/);

  render();
  const message = document.querySelector('.message.user');
  assert.ok(message.querySelector('.image-thumbnail'));
  assert.equal(message.querySelector('.text').textContent, 'Я: Что видно на снимке?');

  main.codex.emit('completed', { status: 'completed' });
  render();
  await document.getElementById('screen').onclick();
  document.getElementById('question').value = 'Me: Объясни диаграмму';
  await send();
  render();
  const followup = Array.from(document.querySelectorAll('.message.user')).at(-1);
  assert.ok(followup.querySelector('.image-thumbnail'));
  assert.equal(followup.querySelector('.text').textContent, 'Me: Объясни диаграмму\n\nГоворящий 2 (Компьютер): Это второй экран.');

  await main.run("action('ui-locale', 'en')");
  render();
  assert.equal(message.querySelector('.text').textContent, 'Me: Что видно на снимке?');
  assert.equal(followup.querySelector('.text').textContent, 'Me: Объясни диаграмму\n\nSpeaker 2 (Computer): Это второй экран.');
});

function panelFixture({ compact = true, layout } = {}) {
  const { window, document } = panelDOM();
  const actions = [];
  const drafts = [];
  const frames = [];
  let send;
  const byId = id => document.getElementById(id);
  const find = selector => document.querySelector(selector);
  function applyCompactMode(enabled) {
    document.body.classList.toggle('compact', enabled);
  }
  applyCompactMode(compact);
  Object.assign(window.artemio, {
    onCommand(handler) { send = handler; },
    async action(name, value) {
      actions.push({ name, value });
      if (name === 'compact') applyCompactMode(value);
      return { ok: true };
    },
    saveDraft(text) { drafts.push(text); },
  });
  const globals = {
    setInterval, clearInterval,
    DOMPurify: { sanitize: text => text }, marked: { parse: text => text },
  };
  if (layout) {
    globals.requestAnimationFrame = callback => frames.push(callback);
    layout(window, byId('content'));
  }
  const context = panelContext(window, globals);
  loadPanelScripts(context);
  const run = script => vm.runInContext(script, context);
  context.initial = { compact, busy: false, requesting: false, listening: false, audioBusy: false };
  run('state = initial');
  const field = byId('question');
  async function submit(action, text) {
    field.value = text;
    const start = actions.length;
    send(action);
    await new Promise(resolve => setImmediate(resolve));
    const requests = actions.slice(start).filter(event => event.name === 'ask');
    assert.equal(requests.length, 1);
    assert.equal(field.value, '');
    const { value } = requests[0];
    assert.deepEqual([value.kind, value.text], [action, text]);
  }
  function paint() {
    while (frames.length) frames.shift()();
  }
  return { actions, drafts, window, document, byId, find, run, field, context, submit, paint };
}

test('The panel forwards provider selection even when the current backend is offline', async () => {
  const { byId, actions, context, run } = panelFixture();
  const app = scenario();
  context.view = {
    ...app.snapshot(),
    connected: false, models: [], selectedProvider: 'claude', selectedModel: '', status: 'Claude Code disconnected',
  };
  run('render(view)');
  const button = byId('provider-toggle');
  assert.equal(byId('provider-label').textContent, 'Claude Code');
  assert.equal(button.disabled, false);
  assert.equal(byId('model-toggle').disabled, true);
  await button.onclick();
  assert.deepEqual(actions.map(action => action.name), ['choose-provider']);
  assert.equal(byId('settings'), null);
});

test('Starting audio leaves the current panel view in place', async () => {
  const { byId, actions, document } = panelFixture();
  const classes = document.body.classList;
  assert.ok(classes.contains('compact'));
  await byId('listen').onclick();
  assert.deepEqual(actions.map(action => action.name), ['listen']);
  assert.ok(classes.contains('compact'));
  assert.equal(byId('transcript').hidden, true);
});

test('Start session keeps the selected tab while recording starts', async () => {
  const { window, document } = panelDOM();
  const main = scenario();
  const sender = main.run('win.webContents');
  main.audio.usesCodex = () => false;
  main.audio.engineLabel = () => 'GigaAM v4';
  main.audio.start = async () => main.audio.emit('listening', true);
  main.run('win.height = 500; syncPanelLayout(win.height)');
  let navigate;
  sender.send = (name, value) => { if (name === 'navigate') navigate(value); };
  Object.assign(window.artemio, {
    action: (name, value) => main.ipc.get('action')({ sender }, name, value),
    onNavigate(callback) { navigate = callback; },
    snapshot: async () => main.ipc.get('snapshot')(),
  });
  const context = panelContext(window);
  loadPanelScripts(context);

  const chat = document.querySelector('[data-view="chat"]');
  const session = document.querySelector('[data-view="transcript"]');
  chat.onclick();
  const result = await document.getElementById('session-toggle').onclick();
  assert.equal(result.ok, true, result.error);
  assert.equal(result.value.listening, true);
  assert.equal(result.value.sessionRunning, true);
  assert.equal(chat.getAttribute('aria-pressed'), 'true');
  assert.equal(document.getElementById('chat').hidden, false);

  session.onclick();
  assert.equal(session.getAttribute('aria-pressed'), 'true');
  assert.equal(document.getElementById('transcript').hidden, false);
});

test('pre-session audio check shows live signals, restarts, and stops when closed', async () => {
  const { window, document } = panelDOM();
  window.innerHeight = 500;
  const actions = [];
  const checks = new Map();
  let onAudioCheck;
  Object.assign(window.artemio, {
    action: async (name, id) => {
      actions.push(name);
      if (name === 'quick-settings') return { ok: true, value: 500 };
      if (name !== 'check-audio') return { ok: true };
      const check = Promise.withResolvers();
      checks.set(id, check);
      return check.promise;
    },
    onAudioCheck(callback) { onAudioCheck = callback; },
  });
  const dialog = document.getElementById('audio-check-dialog');
  dialog.showModal = () => { dialog.open = true; };
  const fixture = scenario().snapshot();
  fixture.compact = false;
  const context = panelContext(window, { fixture });
  loadPanelScripts(context);
  vm.runInContext('render(fixture)', context);

  const settings = document.getElementById('quick-settings');
  const button = document.getElementById('audio-check-open');
  assert.equal(settings.hidden, true);
  assert.equal(button.parentElement, settings);
  assert.equal(button.nextElementSibling, document.getElementById('quick-mic').parentElement);
  await document.getElementById('quick-toggle').onclick();
  assert.equal(settings.hidden, false);
  assert.equal(button.disabled, false);
  const inputs = document.getElementById('input-status');
  const micStatus = document.getElementById('mic-ready');
  const pcStatus = document.getElementById('pc-ready');
  fixture.permissions = {microphone:'denied'};
  vm.runInContext('render(fixture)', context);
  assert.match(micStatus.textContent, /No access/);
  assert.match(pcStatus.textContent, /Not tested/);
  fixture.permissions.microphone = 'granted';
  vm.runInContext('render(fixture)', context);
  inputs.click();
  assert.equal(dialog.open, true);
  const [first] = checks.keys();
  onAudioCheck({ id: first, source: 'Me', phase: 'checking', level: 0.6, heard: true });
  onAudioCheck({ id: first, source: 'Computer', phase: 'checking', level: 0, heard: false });
  const mic = document.getElementById('audio-check-mic');
  const computer = document.getElementById('audio-check-computer');
  assert.equal(mic.querySelector('meter').value, 0.6);
  assert.equal(mic.querySelector('[role="status"]').textContent, 'Signal detected');
  assert.equal(computer.querySelector('[role="status"]').textContent, 'No signal detected');
  onAudioCheck({ id: first, source: 'Me', phase: 'checking', level: 0, heard: false });
  assert.equal(mic.querySelector('meter').value, 0);
  assert.equal(micStatus.dataset.ready, 'true');
  assert.match(pcStatus.textContent, /No signal/);
  assert.equal(mic.querySelector('[role="status"]').textContent, 'No signal detected');

  const repeat = document.getElementById('audio-check-repeat');
  assert.equal(repeat.disabled, false);
  const restarted = repeat.onclick();
  checks.get(first).resolve({ ok: true, value: false });
  onAudioCheck({ id: first, source: 'Me', phase: 'checking', level: 0.6, heard: true });
  assert.equal(mic.querySelector('[role="status"]').textContent, 'Opening input…');
  const second = [...checks.keys()].at(-1);
  assert.notEqual(first, second);
  onAudioCheck({ id: second, source: 'Computer', phase: 'checking', level: 0.6, heard: true });
  assert.equal(computer.querySelector('[role="status"]').textContent, 'Signal detected');
  dialog.open = false;
  dialog.onclose();
  checks.get(second).resolve({ ok: true, value: false });
  await restarted;
  assert.equal(pcStatus.dataset.ready, 'true');
  fixture.microphone = 'USB';
  vm.runInContext('render(fixture)', context);
  assert.match(micStatus.textContent, /Not tested/);
  assert.equal(pcStatus.dataset.ready, 'true');
  fixture.audioPid = '99';
  vm.runInContext('render(fixture)', context);
  assert.match(pcStatus.textContent, /Not tested/);
  assert.deepEqual(actions, ['quick-settings', 'live-voices', 'sources', 'check-audio', 'check-audio', 'stop-audio-check']);
  assert.equal(settings.hidden, false);
});

test('collapsing the widget closes quick settings and allows reopening them', async () => {
  const { window, document } = panelDOM();
  const main = scenario();
  window.innerHeight = 500;
  let onState;
  const renderSnapshot = () => onState(main.snapshot());
  Object.assign(window.artemio, {
    async action(name, value) {
      if (name === 'compact' || name === 'quick-settings') {
        const result = await main.action(name, value);
        renderSnapshot();
        return { ok: true, value: result };
      }
      return { ok: true };
    },
    onState(callback) { onState = callback; },
  });
  const context = panelContext(window);
  loadPanelScripts(context);
  renderSnapshot();

  const compactToggle = document.getElementById('compact-toggle');
  const toggle = document.getElementById('quick-toggle');
  const settings = document.getElementById('quick-settings');
  assert.equal(compactToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(document.getElementById('panel-conversation').hasAttribute('inert'), false);
  assert.equal(document.getElementById('welcome').hidden, false);
  await compactToggle.onclick();
  assert.equal(compactToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(compactToggle.getAttribute('aria-label'), 'Expand chat');
  await toggle.onclick();
  assert.equal(document.body.classList.contains('compact'), false);
  assert.equal(settings.hidden, false);
  assert.equal(compactToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(compactToggle.getAttribute('aria-label'), 'Collapse chat');

  await compactToggle.onclick();
  assert.equal(document.body.classList.contains('compact'), true);
  assert.equal(settings.hidden, true, 'the collapse button must close quick settings');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');

  await toggle.onclick();
  assert.equal(settings.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');

  main.run('win.height = 210; syncPanelLayout(win.height)');
  renderSnapshot();
  assert.equal(settings.hidden, true, 'resizing into compact mode must also close quick settings');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(main.run('win.height'), 210);

  await compactToggle.onclick();
  assert.equal(document.body.classList.contains('compact'), false);
  assert.equal(settings.hidden, true);
  assert.equal(compactToggle.getAttribute('aria-expanded'), 'true');
});

test('quick settings open the keyboard shortcuts editor directly', async () => {
  const { window, document } = panelDOM();
  window.innerHeight = 500;
  const actions = [];
  Object.assign(window.artemio, {
    async action(name, value) {
      actions.push({ name, value });
      return { ok: true, value: name === 'quick-settings' ? 500 : undefined };
    },
  });
  const fixture = scenario().snapshot();
  fixture.preferences.uiLocale = 'ru';
  fixture.compact = false;
  const context = panelContext(window, { fixture });
  loadPanelScripts(context);
  vm.runInContext('render(fixture)', context);

  const toggle = document.getElementById('quick-toggle');
  await toggle.onclick();
  const button = document.querySelector('#quick-settings #quick-shortcuts');
  assert.equal(button.textContent.trim(), 'Сочетания клавиш');
  await button.onclick();

  assert.deepEqual(actions.at(-1), { name: 'open-dashboard', value: 'shortcuts' });
  assert.equal(document.getElementById('quick-settings').hidden, true);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('the compact panel displays localized Parakeet progress and a retry on failure', async () => {
  const { window, document } = panelDOM();
  const actions = [];
  Object.assign(window.artemio, { action: async name => { actions.push(name); return { ok: true }; } });
  const fixture = scenario().snapshot();
  fixture.preferences.uiLocale = 'ru';
  fixture.compact = true;
  const context = panelContext(window, { fixture });
  loadPanelScripts(context);
  const notice = document.getElementById('model-download');
  vm.runInContext('render(fixture)', context);
  assert.equal(notice.hidden, true);
  vm.runInContext("render({ ...fixture, speechModelDownload: { phase: 'downloading', downloaded: 335000000, total: 670000000 } })", context);
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /50% · 335 из 670 МБ/);
  assert.equal(notice.querySelector('progress').value, 50);
  assert.match(notice.querySelector('strong').textContent, /Скачиваем Parakeet/);
  assert.match(notice.querySelector('.model-download-info').textContent, /без интернета/);
  vm.runInContext("render({ ...fixture, speechModelDownload: { phase: 'failed', model: 'Whisper large-v3-turbo' } })", context);
  assert.match(notice.textContent, /Не удалось скачать Whisper large-v3-turbo/);
  await notice.querySelector('button').onclick();
  assert.equal(actions.at(-1), 'download-speech-model');
  assert.equal(notice.querySelector('progress').hidden, true);
  vm.runInContext('render(fixture)', context);
  assert.equal(notice.hidden, true);
});

test('creating and updating session notes leaves the Chat tab and its retry action untouched', async () => {
  const { window, document } = panelDOM();
  const main = scenario();
  main.run(`preferences.uiLocale = 'ru'; win.height = 500; syncPanelLayout(win.height);
    active().transcript = [{ id: 'decision', at: 1, source: 'Computer', text: 'Выпуск в пятницу.' }];`);
  const sender = main.run('win.webContents');
  let navigate;
  let render;
  sender.send = (name, value) => {
    if (name === 'navigate') navigate(value);
  };
  Object.assign(window.artemio, {
    action: async (name, value) => {
      const result = await main.ipc.get('action')({ sender }, name, value);
      if (result.ok && result.value?.session) render(result.value);
      return result;
    },
    onNavigate(callback) { navigate = callback; },
    onState(callback) { render = callback; },
    snapshot: async () => main.ipc.get('snapshot')(),
  });
  const context = panelContext(window, { marked: require('marked'), DOMPurify: { sanitize: html => html } });
  loadPanelScripts(context);
  const complete = text => {
    main.codex.emit('delta', text);
    main.codex.emit('completed', { status: 'completed' });
    render(main.ipc.get('snapshot')());
  };
  const chat = document.querySelector('[data-view="chat"]');
  const session = document.querySelector('[data-view="transcript"]');
  const messages = document.getElementById('messages');
  const generate = document.getElementById('generate-notes');
  const notes = document.getElementById('notes-content');
  render(main.ipc.get('snapshot')());
  session.onclick();
  assert.equal(generate.textContent, 'Составить заметки');
  await generate.onclick();
  assert.equal(generate.textContent, 'Заметки составляются…');
  assert.equal(generate.getAttribute('aria-busy'), 'true');
  assert.equal(generate.disabled, true);
  assert.equal(document.getElementById('answer-progress').textContent, generate.textContent);
  assert.equal(session.getAttribute('aria-pressed'), 'true');
  assert.equal(messages.children.length, 0);
  complete('## Краткое резюме\n\nРешение принято.');
  assert.equal(notes.querySelector('h2').textContent, 'Краткое резюме');
  assert.equal(generate.textContent, 'Обновить заметки');
  assert.equal(generate.getAttribute('aria-busy'), 'false');
  assert.equal(generate.disabled, false);
  chat.onclick();
  assert.equal(messages.children.length, 0);

  document.getElementById('question').value = 'Какие есть риски?';
  await document.getElementById('ask-form').onsubmit({ preventDefault() {} });
  assert.equal(generate.textContent, 'Обновить заметки');
  assert.equal(generate.getAttribute('aria-busy'), 'false');
  complete('Риски обсудим завтра.');
  const previous = messages.innerHTML;
  session.onclick();
  await generate.onclick();
  assert.equal(session.getAttribute('aria-pressed'), 'true');
  main.codex.emit('delta', '## Краткое резюме\n\n');
  render(main.ipc.get('snapshot')());
  assert.equal(generate.textContent, 'Заметки составляются…');
  assert.equal(generate.getAttribute('aria-busy'), 'true');
  assert.match(notes.textContent, /Решение принято/);
  assert.equal(messages.innerHTML, previous);
  complete('Выпуск запланирован на пятницу.');
  assert.equal(generate.textContent, 'Обновить заметки');
  assert.match(notes.textContent, /Выпуск запланирован на пятницу/);
  chat.onclick();
  assert.equal(messages.innerHTML, previous);
  const retry = messages.querySelector('[data-retry="1"]');
  assert.equal(retry.textContent, 'Повторить запрос');
  await messages.onclick({ target: retry });
  assert.equal(main.calls.length, 4);
  assert.equal(main.calls[3].text, main.calls[1].text);
  complete('Риски уже обсудили.');
  assert.equal(chat.getAttribute('aria-pressed'), 'true');
  assert.match(messages.lastElementChild.textContent, /Риски уже обсудили/);
  assert.match(notes.textContent, /Выпуск запланирован на пятницу/);
});

test('transcript navigation and explanations stay in the Session view', async t => {
  const { window, document } = panelDOM();
  const main = scenario();
  main.run(`preferences.uiLocale = 'ru'; compact = false; active().notes = 'Решение принято.';
    active().transcript = [
      {id:'letter-one', at:1, source:'Me', text:'Т'},
      {id:'letter-two', at:41, source:'Me', text:'О.'},
      {id:'opening', at:50, duration:6, source:'Computer', speaker:2, text:'Как это'},
      {id:'selected-entry', at:57, source:'Computer', speaker:2, text:'работает?'},
      {id:'other-speaker', at:58, source:'Computer', speaker:3, text:'Другой участник.'},
    ]; active().threadId = 'chat-thread'; connected = false;`);
  const scrolled = [];
  let navigate;
  window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this); };
  Object.assign(window.artemio, {
    action: async (name, value) => ({ ok: true, value: JSON.parse(JSON.stringify(await main.action(name, value))) }),
    onNavigate(handler) { navigate = handler; },
  });
  const marked = new (require('marked').Marked)();
  const context = panelContext(window, { marked,
    DOMPurify: { sanitize: text => text } });
  loadPanelScripts(context);
  const render = () => {
    context.fixture = main.snapshot();
    vm.runInContext('render(fixture)', context);
  };
  render();
  const session = document.querySelector('[data-view="transcript"]');
  session.onclick();
  assert.equal(session.textContent, 'Сеанс');
  assert.match(document.getElementById('notes-content').textContent, /Решение принято/);
  const transcript = document.getElementById('transcript-lines');
  const texts = () => [...transcript.querySelectorAll('.transcript-text')];
  const utterance = () => texts().find(line => line.textContent.includes('Как это'));
  const assertSessionView = () => {
    assert.equal(document.getElementById('transcript').hidden, false);
    assert.equal(document.getElementById('chat').hidden, true);
  };
  const assertEmptyChat = () => {
    assert.equal(main.run('active().messages.length'), 0);
    assert.equal(document.getElementById('messages').children.length, 0);
  };

  await t.test('clicking transcript text leaves the scroll position and selection alone', async () => {
    assert.deepEqual(texts().map(line => line.textContent), ['Т О.', 'Как это работает?', 'Другой участник.']);
    const before = scrolled.length;
    await transcript.onclick({ target: utterance() });
    assertSessionView();
    assertEmptyChat();
    assert.equal(main.calls.length, 0);
    assert.equal(scrolled.length, before);
    assert.equal(transcript.querySelector('[aria-current]'), null);
    assert.equal(utterance().matches('button, [role="button"], [tabindex], [title]'), false);
  });

  await t.test('explicit navigation still scrolls to the matching group and marks it even offline', async () => {
    await navigate({ transcriptEntry: 'opening' });
    assert.equal(scrolled.at(-1), utterance());
    assert.equal(utterance().getAttribute('aria-current'), 'true');
    await navigate({ transcriptEntry: 'other-speaker' });
    assert.equal(scrolled.at(-1), texts().at(-1));
    assert.equal(texts().at(-1).getAttribute('aria-current'), 'true');
    assert.equal(utterance().hasAttribute('aria-current'), false);
  });

  const dialog = mockExplanationDialog(document);
  const close = document.getElementById('close-explanation');
  const regenerate = document.getElementById('regenerate-explanation');
  const explanation = dialog.querySelector('.markdown');
  const explainButton = () => utterance().closest('article').querySelector('[data-transcript-explain]');
  const open = () => transcript.onclick({ target: explainButton() });
  await t.test('the full explanation streams in a dialog and can be reopened while busy', async () => {
    main.run('connected = true');
    render();
    session.onclick();
    assert.equal(explainButton().getAttribute('aria-label'), 'Пояснить реплику');
    assert.equal(explainButton().getAttribute('aria-controls'), dialog.id);
    await open();
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelector('h2').textContent, 'Пояснение реплики');
    assert.equal(dialog.querySelector('blockquote').textContent, 'Как это работает?');
    assert.equal(explanation.textContent, 'Готовим пояснение…');
    assert.equal(explanation.querySelector('.explanation-dots').textContent, '…');
    assert.equal(regenerate.textContent.trim(), 'Перегенерировать');
    assert.equal(regenerate.disabled, true);
    assert.equal(main.calls.length, 1);
    assert.match(main.calls[0].text, /Explain what the final transcript entry means/);
    assert.match(main.calls[0].text, /Speaker 2 \(Computer\): Как это работает\?/);
    assert.doesNotMatch(main.calls[0].text, /Другой участник/);
    main.codex.emit('thread', 'explanation-thread');
    render();
    assertSessionView();
    assertEmptyChat();
    assert.equal(main.run('active().threadId'), 'chat-thread');

    main.codex.emit('delta', 'Пока говорите **«нейронная сеть»**, *архитектуру* уточните позже. ');
    render();
    assert.equal(utterance().closest('article').querySelector('.transcript-reply').hidden, true);
    assert.equal(explanation.querySelector('.explanation-dots'), null);
    assert.equal(explanation.querySelector('strong').textContent, '«нейронная сеть»');
    assert.equal(explanation.querySelector('em').textContent, 'архитектуру');
    close.onclick();
    assert.equal(dialog.open, false);
    await open();
    assert.equal(dialog.open, true);
    assert.equal(main.calls.length, 1);
    assert.equal(regenerate.disabled, true);

    main.codex.emit('delta', 'Подробности. '.repeat(30) + 'Последняя строка.');
    main.codex.emit('completed', { status: 'completed' });
    render();
    assert.match(explanation.textContent, /Последняя строка/);
    assert.doesNotMatch(transcript.textContent, /Последняя строка/);
    assert.equal(regenerate.disabled, false);
    assertSessionView();
    assertEmptyChat();
  });

  await t.test('cached explanations survive transcript updates and open offline without a request', async () => {
    close.onclick();
    main.run("connected = false; active().transcript.push({ id: 'later', at: 90, source: 'Me', text: 'Новая реплика.' })");
    render();
    assert.equal(dialog.open, false);
    assert.equal(transcript.querySelector('[aria-current="true"]').textContent, 'Другой участник.');
    assert.equal(explainButton().disabled, false);
    assert.equal(texts().at(-1).closest('article').querySelector('[data-transcript-explain]').disabled, true);
    await open();
    assert.equal(dialog.open, true);
    assert.match(explanation.textContent, /Последняя строка/);
    assert.equal(regenerate.disabled, true);
    assert.equal(main.calls.length, 1);
  });

  await t.test('only Regenerate requests a new explanation for the same utterance', async () => {
    main.run('connected = true');
    render();
    close.onclick();
    await open();
    assert.equal(main.calls.length, 1);
    assert.equal(regenerate.disabled, false);
    await regenerate.onclick();
    assert.equal(main.calls.length, 2);
    assert.equal(main.calls[1].text, main.calls[0].text);
    assert.equal(regenerate.disabled, true);
    main.codex.emit('delta', 'Новое пояснение.');
    main.codex.emit('completed', { status: 'completed' });
    render();
    close.onclick();
    await open();
    assert.equal(main.calls.length, 2);
    assert.equal(explanation.textContent.trim(), 'Новое пояснение.');
    assert.equal(main.run('active().transcriptReplies.length'), 1);
    assertSessionView();
    assertEmptyChat();
    document.querySelector('[data-view="chat"]').onclick();
    assert.equal(dialog.open, false);
  });
});

test('explaining an utterance keeps its original answer in the transcript', async () => {
  const { context, run, find, byId, window, document } = panelFixture({ compact: false });
  const main = scenario();
  main.run(`active().transcript = [{ id: 'one', at: 1, source: 'Computer', text: 'Как назвать модель?' }];
    active().messages = [{ role: 'assistant', transcriptEntry: 'one', text: 'Обычный ответ', state: 'complete' }];`);
  window.artemio.action = async (name, value) => ({ ok: true, value: await main.action(name, value) });
  const render = () => {
    context.fixture = main.snapshot();
    run('render(fixture)');
  };
  render();
  find('[data-view="transcript"]').onclick();
  const dialog = mockExplanationDialog(document);
  const answer = () => find('.transcript-reply .markdown').textContent.trim();
  assert.equal(answer(), 'Обычный ответ');
  await byId('transcript-lines').onclick({ target: find('[data-transcript-explain]') });
  main.codex.emit('delta', 'Пояснение');
  render();
  assert.equal(answer(), 'Обычный ответ');
  assert.equal(dialog.querySelector('.markdown').textContent, 'Пояснение');
  main.codex.emit('completed', { status: 'completed' });
  render();
  await byId('regenerate-explanation').onclick();
  main.codex.emit('delta', 'Новое пояснение');
  main.codex.emit('completed', { status: 'completed' });
  render();
  assert.equal(dialog.querySelector('.markdown').textContent, 'Новое пояснение');
  assert.equal(answer(), 'Обычный ответ');
});

test('pending explanations and failures stay with their utterance and session', async () => {
  const { context, run, find, byId, document, window } = panelFixture({ compact: false });
  const dialog = mockExplanationDialog(document);
  const pending = Promise.withResolvers();
  let requests = 0;
  window.artemio.action = () => { requests++; return pending.promise; };
  context.view = scenario().snapshot();
  context.view.session.transcriptGroups = ['one', 'two'].map(key => ({ keys: [key], at: 1, source: 'Me', text: key }));
  context.view.session.transcriptReplies = [{ transcriptEntry: 'two', state: 'completed', text: 'Saved' }];
  run('render(view)');
  find('[data-view="transcript"]').onclick();
  const open = index => byId('transcript-lines').onclick({ target: document.querySelectorAll('[data-transcript-explain]')[index] });
  const first = open(0);
  assert.equal(dialog.open, true);
  assert.equal(byId('regenerate-explanation').disabled, true);
  dialog.close();
  await open(0);
  assert.equal(requests, 1);
  dialog.close();
  await open(1);
  pending.resolve({ ok: false, error: 'Request failed' });
  await first;
  assert.equal(dialog.querySelector('.markdown').textContent, 'Saved');
  assert.equal(byId('explanation-error').hidden, true);
  assert.equal(requests, 1);
  dialog.close();
  await open(0);
  assert.equal(byId('explanation-error').hidden, false);
  assert.equal(byId('explanation-error').textContent, 'Request failed');
  assert.equal(byId('regenerate-explanation').disabled, false);
  run('render({ ...view, session: { ...view.session, id: "another" } })');
  assert.equal(dialog.open, false);
});

test('transcript previews shorten rendered text without breaking Markdown across the cutoff', () => {
  const { context, run, find, byId } = panelFixture({ compact: false });
  context.marked = new (require('marked').Marked)();
  const reply = { role: 'assistant', transcriptEntry: 'one', state: 'working' };
  context.initial.session = {
    id: 'preview', messages: [reply], transcriptReplies: [],
    transcriptGroups: [{ keys: ['one'], at: 1, source: 'Me', text: 'Как назвать модель?' }],
  };
  const render = () => run('renderTranscript(state)');
  reply.text = 'Слово '.repeat(43) + '**главное *пока* ' + 'уточняем '.repeat(8);
  render();
  // The closing delimiter arrives after the original 280-character prefix.
  reply.text += 'позже**.\n\n- Код `a ** b`';
  render();
  const body = find('.transcript-reply .markdown');
  const toggle = find('[data-transcript-answer]');
  assert.equal(toggle.hidden, false);
  assert.equal(body.querySelector('strong em')?.textContent, 'пока');
  assert.doesNotMatch(body.textContent, /\*|позже|Код/);
  assert.match(body.textContent, /…$/);
  byId('transcript-lines').onclick({ target: toggle });
  assert.match(body.querySelector('strong').textContent, /позже$/);
  assert.equal(body.querySelector('li code').textContent, 'a ** b');
  byId('transcript-lines').onclick({ target: toggle });
  assert.equal(body.querySelector('strong em').textContent, 'пока');
  assert.doesNotMatch(body.textContent, /\*|позже|Код/);

  reply.state = 'complete';
  reply.text = '[**Описание**](https://example.org/' + 'a'.repeat(280) + ')';
  render();
  assert.equal(body.querySelector('a strong').textContent, 'Описание');
  assert.equal(toggle.hidden, true);
});

test('Staging a screenshot leaves unsent composer text intact', async () => {
  const { field, byId, actions } = panelFixture();
  const draft = 'Explain this code';
  field.value = draft;
  await byId('screen').onclick();
  assert.equal(field.value, draft);
  assert.deepEqual(actions, [{ name: 'screen', value: undefined }]);
});

test('The privacy control reflects protection state and keeps the window visible', async () => {
  const { byId, actions, run } = panelFixture();
  const toggle = byId('privacy-toggle');
  for (const enabled of [false, true, false]) {
    run('renderPrivacyToggle(' + enabled + ')');
    assert.match(toggle.getAttribute('aria-label'), enabled ? /on/ : /off/);
    assert.equal(toggle.getAttribute('aria-pressed'), String(enabled));
    const icons = ['privacy-eye', 'privacy-incognito'].map(id => byId(id).hasAttribute('hidden'));
    assert.deepEqual(icons, [enabled, !enabled]);
  }
  await toggle.onclick();
  assert.deepEqual(actions.map(event => event.name), ['toggle-privacy']);
});

function chatViewport(question, long = false) {
  function layout(window, content) {
    Object.assign(content, { clientHeight: 400, scrollTop: 0, scrollHeight: 3000 });
    window.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this === content) return { top: 0 };
      const offset = long && this.classList.contains('assistant') ? this.previousElementSibling.offsetHeight : 0;
      return { top: 806 + offset - content.scrollTop };
    };
  }
  const panel = panelFixture({ compact: false, layout });
  const messages = [];
  panel.context.chat = { preferences: {}, session: { messages, id: long ? 'long' : 'one' } };
  const render = () => panel.run('chatMessages.render(chat)');
  function ask(text) {
    const reply = { role: 'assistant', text: '', state: 'working' };
    messages.push({ role: 'user', text }, reply);
    render();
    return reply;
  }
  return { ...panel, content: panel.byId('content'), ask, render, reply: ask(question) };
}

test('The question anchors a new turn and later answer updates respect manual scrolling', () => {
  const { content, reply, render, paint, byId, find, ask, window, run } = chatViewport('Question');
  const jump = byId('jump-latest');
  paint();
  assert.equal(content.scrollTop, 800);
  assert.equal(find('.message.assistant .markdown').textContent, '');
  assert.equal(find('[data-copy]'), null);
  const first = find('.message.user');

  Object.assign(content, { scrollHeight: 3500, scrollTop: 120 });
  reply.text = 'The answer keeps growing while I read the first paragraph.';
  render();
  paint();
  assert.equal(find('.message.user'), first);
  assert.equal(find('[data-copy]'), null);
  assert.equal(content.scrollTop, 120);
  assert.equal(jump.hidden, false);
  reply.state = 'complete';
  render();
  assert.ok(find('[aria-label="Copy response"]'));
  assert.ok(find('.response-more [data-retry]'));
  assert.equal(content.scrollTop, 120);

  ask('Next question');
  paint();
  assert.equal(content.scrollTop, 800);
  assert.equal(find('.message.assistant').style.minHeight, '');
  const bottom = content.scrollTop + content.clientHeight;
  Object.assign(content, { scrollHeight: bottom });
  content.dispatchEvent(new window.Event('scroll'));
  assert.equal(jump.hidden, true);
  run("showView('transcript')");
  assert.equal(jump.hidden, true);
});

test('An oversized prompt leaves its ending and the start of the response visible', () => {
  const { content, run, find } = chatViewport('Me: a long transcript', true);
  const height = 900;
  Object.defineProperty(find('.message.user'), 'offsetHeight', { value: height });
  content.scrollTop = 0;
  run('chatViewport.followLatestMessage()');
  assert.equal(content.scrollTop, 800 + height - 100);
  assert.equal(find('.message.assistant').style.minHeight, '282px');
});

test('sent images open the selected thumbnail and remain available during streaming',async()=>{
 const {window,document}=panelDOM();
 const actions=[];
 window.artemio.action = async (name, value) => {
   actions.push({ name, value });
   return { ok: true, value: 'data:image/png;base64,Ag==' };
 };
 const preview=document.getElementById('image-preview');
 preview.showModal=()=>preview.setAttribute('open','');
 preview.close=()=>preview.removeAttribute('open');
 const context = panelContext(window, { marked: { parse: text => text }, DOMPurify: { sanitize: html => html } });
 loadPanelScripts(context);
 vm.runInContext(`state={compact:false,session:{id:'screen',messages:[
   {role:'user',text:'First message',image:'data:image/png;base64,AA=='},
   {role:'assistant',text:'First answer'},
   {role:'user',text:'Solve this',images:[
     {source:'screen',id:'a',preview:'data:image/png;base64,AA=='},
     {name:'Diagram.png',id:'b',preview:'data:image/png;base64,AQ=='}
   ]},
   {role:'assistant',text:'',state:'working'}
 ]},preferences:{}};chatMessages.render(state)`,context);
 const messages=document.getElementById('messages');
 const legacy=messages.querySelector('[data-preview-message="0"]');
 await messages.onclick({target:legacy.querySelector('img')});
 assert.equal(document.getElementById('preview-image').src,'data:image/png;base64,AA==');
 document.getElementById('close-image').onclick();
 const trigger=messages.querySelector('[data-preview-message="2"][data-image-index="1"]');
 assert.equal(trigger.textContent,'Diagram.png');
 assert.equal(trigger.querySelector('img').src,'data:image/png;base64,AQ==');
 await messages.onclick({target:trigger.querySelector('img')});
 assert.deepEqual(actions,[{name:'image-preview',value:'b'}]);
 assert.equal(preview.hasAttribute('open'),true);
 assert.equal(document.getElementById('preview-title').textContent,'Diagram.png');
 assert.equal(document.getElementById('preview-image').src,'data:image/png;base64,Ag==');
 vm.runInContext("state.session.messages[3].text='The solution';chatMessages.render(state)",context);
 assert.equal(messages.querySelector('[data-preview-message="2"][data-image-index="1"]'),trigger);
 assert.equal(preview.hasAttribute('open'),true);
 vm.runInContext("state.session={id:'new',messages:[]};chatMessages.render(state)",context);
 assert.equal(messages.children.length,0);
 assert.equal(preview.hasAttribute('open'),false);
});

test('remembering a code language updates the chat and keeps the picker open', async () => {
  const { window, document } = panelDOM();
  const main = scenario();
  main.run("preferences.uiLocale = 'en'; active().messages.push({ role: 'assistant', text: 'Code example' })");
  const context = panelContext(window, { marked: { parse: () => '<pre><code class="language-cpp" data-artemio-code-index="0">return 42;</code></pre>' },
    DOMPurify: { sanitize: html => html } });
  const render = () => {
    context.fixture = main.snapshot();
    vm.runInContext('render({ ...fixture, compact: false })', context);
  };
  Object.assign(window.artemio, {
    async action(name, value) {
      const result = await main.ipc.get('action')(null, name, value);
      render();
      return result;
    },
  });
  const { codeLanguageChoices, codeLanguageId, codeLanguageName } = await import('../src/renderer/panel/code-highlighting.mjs');
  window.ArtemioCode = { choices: codeLanguageChoices, languageId: codeLanguageId, languageName: codeLanguageName };
  const dialog = document.getElementById('code-language-dialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const list = document.getElementById('code-language-list');
  Object.defineProperty(list, 'value', { value: '', writable: true });
  Object.defineProperty(document.getElementById('code-language-version'), 'value', { writable: true });
  loadPanelScripts(context);
  render();

  await document.getElementById('messages').onclick({ target: document.querySelector('.code-language-button') });
  assert.equal(dialog.open, true);
  list.selectedIndex = Array.from(list.options).findIndex(option => option.value === 'java');
  list.value = 'java';
  list.onchange();
  const remember = document.getElementById('remember-code-language');
  assert.equal(remember.disabled, false);
  await remember.onclick();
  assert.equal(document.getElementById('chat-code-language').textContent, 'In this chat: Java');
  assert.equal(dialog.open, true);
  assert.equal(list.value, 'java');
  assert.equal(remember.disabled, true);
  document.getElementById('cancel-code-language').onclick();
  assert.equal(dialog.open, false);
});

test('GPT Live picker shows account names, rolls back failed saves and keeps legacy choices local', async () => {
  const { window, document } = panelDOM();
  window.innerHeight = 500;
  const byId = id => document.getElementById(id);
  const select = byId('quick-live-voice');
  Object.defineProperty(select, 'value', { writable: true });
  const writes = [];
  let list, save = Promise.withResolvers();
  Object.assign(window.artemio, {
    async action(name, value) {
      if (name === 'quick-settings') return { ok: true, value: 500 };
      if (name === 'live-voices') return { ok: true, value: structuredClone(list) };
      if (name === 'sources') return { ok: true, value: { microphones: [] } };
      writes.push({ name, ...value });
      if (name === 'live-set-account-voice') return save.promise;
      return { ok: true };
    },
  });
  const fixture = scenario().snapshot();
  fixture.preferences.liveVoice = 'maple';
  fixture.preferences.uiLocale = 'ru';
  const context = panelContext(window, { fixture });
  loadPanelScripts(context);
  const render = () => vm.runInContext('render(fixture)', context);
  render();
  await byId('quick-toggle').onclick();
  assert.equal(select.disabled, true);
  assert.equal(byId('quick-live-retry').hidden, false);
  list = { id: 'menu', account: true, selected: 'orbit', options: [
    { voice: 'orbit', name: 'Spruce' }, { voice: 'glimmer', name: 'Sol' },
  ] };
  byId('quick-live-retry').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(select.disabled, false);
  assert.deepEqual([...select.options].map(item => item.textContent), ['Spruce', 'Sol']);
  assert.equal(select.value, 'orbit');
  assert.match(byId('quick-live-hint').textContent, /изменится и в ChatGPT/);
  assert.deepEqual(writes, []);
  select.value = 'glimmer';
  const saving = select.onchange();
  render();
  assert.equal(select.disabled, true);
  assert.equal(select.value, 'glimmer');
  save.resolve({ ok: true, value: false });
  await saving;
  assert.equal(select.value, 'orbit');
  assert.match(byId('quick-live-hint').textContent, /Не удалось/);
  save = Promise.withResolvers();
  save.resolve({ ok: true, value: true });
  select.value = 'glimmer';
  await select.onchange();
  render();
  assert.equal(select.value, 'glimmer');
  assert.deepEqual(writes, Array(2).fill({ name: 'live-set-account-voice', id: 'menu', voice: 'glimmer' }));
  fixture.live = { id: 'live', phase: 'connected' };
  render();
  assert.equal(select.disabled, true);
  assert.match(byId('quick-live-hint').textContent, /завершите разговор/);
  fixture.live = undefined;
  fixture.connectedCodexProfile = 'other';
  list = { options: [{ voice: 'maple', name: 'Maple' }] };
  render();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(select.value, 'maple');
  assert.equal(byId('quick-live-hint').hidden, true);
  select.value = '';
  await select.onchange();
  assert.deepEqual(writes.at(-1), { name: 'widget-preferences', liveVoice: '' });
});

test('quick voice settings and a message replay use the shared preferences', async () => {
 const { window, document } = panelDOM();
 window.innerHeight = 500;
 const actions = [];
 Object.assign(window.artemio, {
   async action(name, value) {
     actions.push(JSON.parse(JSON.stringify({ name, value })));
     if (name === 'quick-settings') return { ok: true, value: 500 };
     return { ok: true, value: name === 'sources' ? { microphones: [], voiceOutputs: [{ id: 'usb', name: 'USB audio' }] } : undefined };
   },
 });
 const context = panelContext(window, { marked: { parse: text => text }, DOMPurify: { sanitize: html => html } });
 loadPanelScripts(context);
 vm.runInContext(`state = { compact: false, preferences: {}, session: { id: 'chat', messages: [
   { role: 'user', text: 'Question' }, { role: 'assistant', text: 'Answer', state: 'completed' },
   { role: 'assistant', text: 'Still working', state: 'working' },
 ] } }; chatMessages.render(state)`, context);
 assert.equal(document.querySelector('[data-speak]'), null);
 await document.getElementById('quick-toggle').onclick();
 const toggle = document.getElementById('quick-voice-enabled');
 const output = document.getElementById('quick-voice-output');
 assert.equal(document.getElementById('quick-voice-settings').hidden, false);
 assert.deepEqual([...output.options].map(option => option.value), ['', 'usb']);
 Object.defineProperty(output, 'value', { value: 'usb', writable: true });
 await output.onchange();
 toggle.checked = true;
 await toggle.onchange();
 vm.runInContext("state.preferences = { speakAnswers: true, voiceOutput: 'usb' }; chatMessages.render(state)", context);
 const buttons = document.querySelectorAll('[data-speak]');
 assert.equal(buttons.length, 1);
 assert.equal(buttons[0].getAttribute('aria-label'), 'Replay answer');
 await document.getElementById('messages').onclick({ target: buttons[0].querySelector('path') });
 assert.deepEqual(actions, [
   { name: 'quick-settings', value: 'open' },
   { name: 'sources' }, { name: 'widget-preferences', value: { voiceOutput: 'usb' } },
   { name: 'widget-preferences', value: { speakAnswers: true } },
   { name: 'replay-answer', value: { sessionId: 'chat', index: 1 } },
 ]);
 vm.runInContext('state.preferences.speakAnswers = false; chatMessages.render(state)', context);
 assert.equal(document.querySelector('[data-speak]'), null);
});

test('The screen and transcript shortcut forwards the draft with its action kind', async () => {
  await panelFixture().submit('screen-transcript', 'Relate the highlighted chart to the last question');
});

test('attachment and file mention icons use the filename without interpreting it as markup', async () => {
  const { byId, run, context, actions } = panelFixture();
  const files = [
    ['asdl_go.PY', 'python'], ['main.go', 'go'], ['build-windows.cjs', 'javascript'],
    ['.gitignore', 'git'], ['requirements.lock', 'lock'], ['types.d.ts', 'typescript-def'],
    ['<plan> & "data".docm', 'word'], ['data.xlsx', 'table'], ['slides.otp', 'powerpoint'],
    ['unknown.__proto__', 'file'], ['no-extension', 'file'],
  ];
  context.initial.attachments = files.map(([name], index) => ({ id: String(index), kind: 'document', name }));
  run('renderAttachments(state.attachments)');
  const list = byId('attachment');
  for (const [index, [name, icon]] of files.entries()) {
    const label = list.children[index].querySelector('.attachment-document');
    assert.equal(label.title, name);
    assert.equal(label.textContent, name);
    assert.equal(label.firstElementChild.getAttribute('alt'), '');
    assert.ok(label.firstElementChild.src.endsWith('/' + icon + '.svg'), name);
  }
  assert.equal(list.querySelector('plan'), null);
  await list.onclick({ target: list.querySelector('[data-remove-image="0"]') });
  assert.deepEqual(actions.pop(), { name: 'remove-image', value: '0' });

  run("fileMention = { nearby: state.attachments, elsewhere: [] }; renderMentionOptions($('file-mention-options'))");
  assert.equal(byId('file-mention-6').querySelector('span').textContent, files[6][0]);
  assert.ok(byId('file-mention-6').querySelector('.file-icon').src.endsWith('/word.svg'));
});

test('Removing selected previews still allows a textless send of the remaining images', async () => {
  const { byId, find, document, run, actions, context } = panelFixture();
  const preview = byId('image-preview');
  preview.showModal = () => preview.setAttribute('open', '');
  preview.close = () => preview.removeAttribute('open');
  context.initial.attachments = [
    { preview: 'data:image/png;base64,AA==', source: 'screen', id: 'a' },
    { preview: 'data:image/png;base64,AQ==', name: 'Diagram.JPG', id: 'b' },
  ];
  run('renderAttachments(state.attachments)');
  assert.equal(document.querySelectorAll('.attachment-chip').length, 2);
  assert.equal(find('[data-preview-attachment="0"] .file-icon'), null);
  assert.ok(find('[data-preview-attachment="1"] .file-icon').src.endsWith('/image.svg'));
  const click = selector => byId('attachment').onclick({ target: find(selector) });
  await click('[data-preview-attachment="1"] img');
  assert.ok(preview.hasAttribute('open'));
  const [, diagram] = context.initial.attachments;
  assert.equal(byId('preview-title').textContent, diagram.name);
  assert.equal(byId('preview-image').src, diagram.preview);
  byId('close-image').onclick();
  assert.deepEqual(actions.splice(0).map(({ name, value }) => [name, value]), [
    ['compact', false], ['image-preview', 'b'], ['compact', true],
  ]);
  await click('[data-remove-image="a"]');
  assert.deepEqual(actions[0], { value: 'a', name: 'remove-image' });
  await byId('ask-form').onsubmit({ preventDefault() {} });
  assert.equal(actions.find(event => event.name === 'ask').value.kind, 'assist');
});

test('Composer input is saved as a draft', () => {
  const { drafts, field, window } = panelFixture();
  for (const draft of ['first', 'edited draft', '']) {
    field.value = draft;
    const event = new window.Event('input', { bubbles: true });
    field.dispatchEvent(event);
    assert.equal(drafts.at(-1), draft);
  }
});

test('Keyboard submission uses the composer for both text and attachments alone', async () => {
  const { submit } = panelFixture();
  await submit('assist', '');
  await submit('assist', 'Explain these images');
});
