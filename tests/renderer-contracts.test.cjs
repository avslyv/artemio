const { parseHTML } = require('linkedom');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const harness = require('./helpers/workflow-harness.cjs');
const { fileIconTheme } = require('../scripts/generate-file-icons.cjs');

test('the offline file icon catalog matches the installed theme and has all its SVGs', () => {
  const source = fs.readFileSync(require.resolve('../src/renderer/shared/file-icon-theme.js'), 'utf8');
  assert.equal(source, fileIconTheme(), 'Run node scripts/generate-file-icons.cjs after changing the icon theme');
  const window = {};
  vm.runInNewContext(source, { window });
  const folder = path.dirname(require.resolve('material-icon-theme/icons/file.svg'));
  for (const [icon, , , light] of window.ArtemioFileIconTheme) {
    assert.ok(fs.existsSync(path.join(folder, icon + '.svg')), icon);
    if (light) assert.ok(fs.existsSync(path.join(folder, light + '.svg')), light);
  }
});

function openView(name, respond = () => ({ ok: true })) {
  const folder = path.resolve(__dirname, '../src/renderer', name);
  const { window, document } = parseHTML(fs.readFileSync(path.join(folder, 'index.html'), 'utf8'));
  const commands = [], drafts = [];
  let receive, meter;
  const snapshot = JSON.parse(harness().run('JSON.stringify(snapshot())'));
  window.artemio = {
    snapshot: async () => ({}),
    onShortcutModifiers() {},
    onState: fn => { receive = fn; },
    onLevel: fn => { meter = fn; },
    saveDraft: text => drafts.push(text),
    async action(command, payload) {
      commands.push(JSON.parse(JSON.stringify([command, payload])));
      return respond(command, payload);
    },
  };
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, marked: { parse: value => value },
    DOMPurify: { sanitize: value => value }, ArtemioI18n: require('../src/shared/i18n.js'),
    ArtemioAnswerVoice: require('../src/shared/answer-voice.js'),
  });
  // Resolve the scripts in document order, with the same shared modules as the app.
  for (const script of document.querySelectorAll('script[src]')) {
    const file = script.getAttribute('src');
    if (file.startsWith('../../') || /^(diagram|code-highlight|chat-math)/.test(file)) continue;
    const filename = path.resolve(folder, file);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), ctx, { filename });
  }
  receive(snapshot);
  return { window, document, commands, drafts, snapshot, receive, meter, get: id => document.getElementById(id) };
}

test('provider buttons show each answer’s display time separately from the time Artёmio received it', async () => {
  const { get, document, snapshot, receive, commands } = openView('panel');
  snapshot.preferences.uiLocale = 'ru';
  snapshot.session.messages = [
    { role: 'assistant', state: 'completed', provider: 'codex', model: 'gpt-5.4', text: 'Answer',
      responseTiming: { firstMs: 2380, totalMs: 3670, speechFirstMs: 3880, speechTotalMs: 5170,
        firstPaintMs: 2404, fullPaintMs: 3687, reviewMs: 5000 } },
    { role: 'assistant', state: 'completed', provider: 'claude', model: 'test <model>', text: 'Reply',
      responseTiming: { firstMs: 180, totalMs: 520, firstPaintMs: 230, fullPaintMs: 579 } },
    { role: 'assistant', state: 'completed', provider: 'codex', text: 'Old reply' },
  ];
  receive(snapshot);
  const buttons = document.querySelectorAll('button.response-provider');
  assert.deepEqual(Array.from(buttons, button => button.textContent.trim()), ['Codex', 'Claude Code']);
  assert.doesNotMatch(get('messages').textContent, /на экране|3,904/);
  const popup = button => get(button.getAttribute('popovertarget'));
  const speech = popup(buttons[0]);
  assert.equal(speech.getAttribute('popover'), 'auto');
  await get('messages').onclick({ target: buttons[0].querySelector('svg') });
  assert.match(speech.textContent, /с конца последней реплики/);
  assert.deepEqual(Array.from(speech.querySelectorAll('dt, dd'), node => node.textContent),
    ['Первые слова на экране', '3,904 с', 'Весь ответ на экране', '5,187 с']);
  assert.match(speech.textContent, /ещё через 1,283 с/);
  assert.match(speech.textContent, /подтверждения \(5 с\) не учитывается/);
  assert.deepEqual(Array.from(speech.querySelectorAll('details td'), node => node.textContent),
    ['3,88 с', '5,17 с', '2,38 с', '3,67 с']);
  const manual = popup(buttons[1]);
  assert.equal(manual.textContent, '');
  await get('messages').onclick({ target: buttons[1] });
  assert.match(manual.textContent, /с момента отправки запроса/);
  assert.match(manual.textContent, /test <model>/);
  assert.equal(manual.querySelector('model'), null);
  assert.deepEqual(Array.from(manual.querySelectorAll('dd'), node => node.textContent), ['0,23 с', '0,579 с']);
  assert.equal(commands.length, 0);
});

test('only recorded display milestones appear in the timing popover', async () => {
  const { get, document, snapshot, receive } = openView('panel');
  const responseTiming = { totalMs: 520 };
  snapshot.preferences.uiLocale = 'en';
  snapshot.session.messages = [{ role: 'assistant', state: 'completed', text: 'Reply', provider: 'openai', responseTiming }];
  const open = async () => {
    receive(snapshot);
    await get('messages').onclick({ target: document.querySelector('button.response-provider') });
    return document.querySelector('.response-timing');
  };
  const received = await open();
  assert.match(received.textContent, /Display time was not recorded/);
  assert.equal(received.querySelector('dl, details'), null);
  assert.equal(received.querySelector('td:last-child').textContent, '0.52 s');
  responseTiming.firstPaintMs = 221;
  const partial = await open();
  assert.match(partial.textContent, /First words on screen/);
  assert.doesNotMatch(partial.textContent, /Full answer on screen|NaN|another/);
  responseTiming.fullPaintMs = 221;
  const whole = await open();
  assert.equal(whole.querySelectorAll('dd').length, 2);
  assert.doesNotMatch(whole.textContent, /another/);
});

test('expanded notes resolve valid markers after a late transcript insertion and ignore invalid numbers', () => {
  const { get, snapshot, receive } = openView('panel');
  snapshot.session.notes = '<p>Release Friday [[T1]] [[T189]]</p><p>Another meeting</p>';
  snapshot.session.notesTranscriptKeys = ['original'];
  snapshot.session.transcriptGroups = [
    {keys:['late'],source:'Me',text:'Another meeting',at:10},
    {keys:['original'],source:'Computer',text:'Ship on Friday',at:30},
  ];
  receive(snapshot);
  get('expand-notes').onclick();
  assert.ok(get('transcript').classList.contains('notes-expanded'));
  const links = get('notes-content').querySelectorAll('button.note-source');
  assert.equal(links.length, 2);
  assert.match(links[1].textContent, /Similar utterance/);
  links[0].onclick();
  assert.equal(get('expand-notes').getAttribute('aria-pressed'), 'false');
  assert.equal(get('transcript-lines').querySelector('[aria-current=true]').textContent,'Ship on Friday');
  let returned = false;
  links[0].focus = () => { returned = true; };
  get('transcript-lines').querySelector('.return-to-note').onclick();
  assert.equal(returned, true);
  assert.equal(get('expand-notes').getAttribute('aria-pressed'), 'true');
});

test('GPT Live keeps attachment controls available and sends files alone into the call', async () => {
  const { get, snapshot, receive, commands } = openView('panel');
  snapshot.requesting = true;
  snapshot.live = { id: 'voice', phase: 'connected' };
  receive(snapshot);
  assert.equal(get('image').disabled, false);
  assert.equal(get('screen').disabled, false);
  snapshot.attachments = [{ id: 'one', name: 'file.txt', kind: 'document' }];
  receive(snapshot);
  const submit = () => get('ask-form').onsubmit({ preventDefault() {} });
  await submit();
  assert.deepEqual(commands.at(-1), ['live-send-files', 'voice']);
  get('question').value = 'Check it';
  await submit();
  assert.deepEqual(commands.at(-1), ['ask', { kind: 'assist', text: 'Check it' }]);
  for (const phase of ['starting', 'stopping', undefined]) {
    snapshot.live = phase ? { id: 'voice', phase } : undefined;
    receive(snapshot);
    assert.equal(get('image').disabled, true);
    assert.equal(get('screen').disabled, true);
  }
});

test('the panel accepts screenshot drags over the question field', async () => {
  const { window, get, snapshot, commands, receive } = openView('panel');
  const imports = [];
  window.artemio.attachFiles = async (id, files) => { imports.push([id, ...files]); return true; };
  const drag = new window.Event('dragover', { bubbles: true, cancelable: true });
  drag.dataTransfer = { types: ['Files'], files: [] };
  get('question').dispatchEvent(drag);
  assert.equal(drag.defaultPrevented, true);
  assert.equal(drag.dataTransfer.dropEffect, 'copy');
  const files = [{ name: 'Снимок.png' }, { name: 'two.jpg' }, { name: 'notes.pdf' }];
  const drop = new window.Event('drop', { bubbles: true, cancelable: true });
  drop.dataTransfer = { types: ['Files'], files };
  get('chat').dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(imports, [[snapshot.session.id, ...files]]);
  assert.ok(!commands.some(([name]) => name === 'ask'));
  const paste = new window.Event('paste', { bubbles: true, cancelable: true });
  paste.clipboardData = { types: ['text/plain'], files: [] };
  get('question').dispatchEvent(paste);
  assert.equal(paste.defaultPrevented, false);
  snapshot.live = { id: 'voice', phase: 'connected' };
  snapshot.requesting = true;
  receive(snapshot);
  await new Promise(resolve => setImmediate(resolve));
  const image = new window.Event('paste', { bubbles: true, cancelable: true });
  image.clipboardData = { types: ['Files'], files: [files[0]] };
  get('question').dispatchEvent(image);
  assert.equal(image.defaultPrevented, true);
  assert.deepEqual(imports.at(-1), [snapshot.session.id, files[0]]);
});

test('the Codex folder dropdown controls this chat and displays its paths safely in both languages', async () => {
  const { document, get, commands, snapshot, receive, window } = openView('panel');
  const button = get('codex-project');
  const name = get('codex-project-name');
  const status = get('project-status');
  const toggle = get('project-auto');
  const menu = get('project-menu');
  const sessionId = snapshot.session.id;
  snapshot.preferences.uiLocale = 'ru';
  receive(snapshot);
  assert.equal(button.hidden, false);
  assert.equal(name.textContent, 'Папка не выбрана');
  assert.equal(status.textContent, 'С подтверждением');
  assert.equal(toggle.disabled, true);
  button.onclick();
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  await get('project-add').onclick();
  assert.deepEqual(commands.at(-1), ['codex-project', { sessionId, action: 'add' }]);

  const folder = '/Users/demo/Проекты/Сайт <test> & UI';
  const folders = [{ path: folder, identity: 'site' }, { path: '/Users/demo/Shared', identity: 'shared' }];
  snapshot.session.codexProject = { folders, withoutConfirmation: false };
  snapshot.session.messages = [{ role: 'user', text: 'Read this', context: { projectFolders: [folder], mode: 'General' } }];
  snapshot.preferences.showRequestDetails = true;
  receive(snapshot);
  assert.equal(name.textContent, 'Сайт <test> & UI');
  assert.equal(name.children.length, 0);
  assert.equal(get('project-count').textContent, '+1');
  assert.ok(button.title.includes(folder));
  assert.ok(document.querySelector('.request-context pre').textContent.includes(folder));
  assert.equal(document.querySelector('test'), null);
  const buttons = get('project-list').querySelectorAll('button');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].textContent, '−');
  assert.ok(buttons[0].getAttribute('aria-label').includes(folder));
  await buttons[0].onclick();
  assert.deepEqual(commands.at(-1), ['codex-project', { sessionId, action: 'remove', identity: 'site' }]);
  assert.equal(toggle.disabled, false);
  toggle.checked = true;
  await toggle.onchange();
  assert.deepEqual(commands.at(-1), ['codex-project', {
    sessionId, action: 'without-confirmation', enabled: true, identities: ['site', 'shared'],
  }]);
  snapshot.session.codexProject.withoutConfirmation = true;
  receive(snapshot);
  assert.match(button.getAttribute('aria-label'), /Без подтверждения/);
  assert.equal(status.textContent, 'Без подтверждения');
  assert.equal(toggle.checked, true);
  const esc = new window.Event('keydown', { bubbles: true });
  esc.key = 'Escape';
  document.dispatchEvent(esc);
  assert.equal(menu.hidden, true);
  button.onclick();
  document.querySelector('[data-view="transcript"]').onclick();
  assert.equal(button.hidden, true);
  assert.equal(menu.hidden, true);
  document.querySelector('[data-view="chat"]').onclick();
  assert.equal(button.hidden, false);

  snapshot.preferences.uiLocale = 'en';
  snapshot.windows = true;
  snapshot.session = { ...snapshot.session, id: 'other',
    codexProject: { folders: [{ path: 'D:\\work\\demo', identity: 'other' }], withoutConfirmation: false } };
  snapshot.busy = true;
  receive(snapshot);
  assert.equal(name.textContent, 'demo');
  assert.equal(status.textContent, 'With confirmation');
  assert.equal(button.disabled, true);
  assert.equal(button.title.includes(folder), false);
  assert.equal(toggle.checked, false);
  snapshot.busy = false;
  delete snapshot.session.codexProject;
  receive(snapshot);
  assert.equal(name.textContent, 'No folder selected');
  assert.equal(button.disabled, false);
  snapshot.selectedProvider = 'claude';
  receive(snapshot);
  assert.equal(button.hidden, true);
});

test('changing a setting sends only the selected typed field on its own channel', async () => {
  const { commands, get } = openView('dashboard');
  for (const [id, field, value, channel = 'preferences'] of [
    ['auto-notes', 'autoNotes', false], ['smart', 'smart', true], ['screen-use', 'screenUse', false],
    ['request-details', 'showRequestDetails', true], ['echo-suppression', 'echoSuppression', true],
    ['diarization', 'diarization', false], ['speech-to-text', 'speechToText', 'whisper'],
    ['whisper-language', 'whisperLanguage', 'ru'], ['language', 'language', 'Russian'],
    ['voice-output', 'voiceOutput', 'speaker', 'widget-preferences'],
    ['voice-enabled', 'speakAnswers', true, 'widget-preferences'], ['auto-reply', 'autoReply', false, 'widget-preferences'],
  ]) {
    const input = get(id);
    if (typeof value === 'boolean') input.checked = value;
    else Object.defineProperty(input, 'value', { configurable: true, value });
    await input.onchange();
    assert.deepEqual(commands.pop(), [channel, { [field]: value }]);
  }
});

test('both audio input selectors send the pair and an empty provider sends nothing', async () => {
  const { commands, get } = openView('dashboard');
  for (const [id, value] of [['microphone', 'abc'], ['audio-source', '27'], ['start-provider', '']]) {
    Object.defineProperty(get(id), 'value', { value });
  }
  const initial = commands.length;
  await get('start-provider').onchange();
  assert.equal(commands.length, initial);
  for (const id of ['audio-source', 'microphone']) {
    await get(id).onchange();
    assert.deepEqual(commands.pop(), ['settings', { microphone: 'abc', audioPid: '27' }]);
  }
});

test('context names stay literal, failures revert the checkbox and plain mode disables it', async () => {
  const { window, get, commands, snapshot, receive } = openView('dashboard', () => ({ ok: false }));
  const name = '<mark>"a" & b</mark>';
  snapshot.contextItems = [{ id: 'key"&', kind: 'text', name, chars: 5, enabled: true }];
  receive(snapshot);
  const list = get('start-context');
  assert.equal(list.querySelector('mark'), null);
  assert.ok(list.textContent.includes(name));
  const box = list.querySelector('input');
  box.checked = false;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(commands.at(-1), ['update-context', { id: 'key"&', enabled: false }]);
  assert.equal(box.checked, true);
  snapshot.modeId = 'plain';
  receive(snapshot);
  assert.ok(list.querySelector('input').hasAttribute('disabled'));
});

test('a session update preserves option elements, changing the display list preserves its picker', async () => {
  const { get, snapshot, receive } = openView('panel', name => ({ ok: true, value: name === 'quick-settings' ? 500 : {} }));
  const display = get('quick-display');
  // LinkeDOM parses custom select buttons as siblings. Restore Chromium's DOM.
  const picker = display.querySelector('button') || display.ownerDocument.createElement('button');
  if (picker.parentNode !== display) display.prepend(picker);
  await get('quick-toggle').onclick();
  const first = display.querySelector('option');
  assert.ok(picker && first, display.outerHTML);
  receive(snapshot);
  assert.equal(display.querySelector('option'), first);
  snapshot.displays = [{ id: 'd1', label: '<img src=x> & "test"' }];
  receive(snapshot);
  assert.equal(display.querySelector('button'), picker);
  assert.ok(display.textContent.includes(snapshot.displays[0].label));
  assert.equal(display.querySelector('img'), null);
});

test('a delayed answer clears the submitted draft only if the user has left it unchanged', async () => {
  const pending = Promise.withResolvers();
  const { get, commands, drafts } = openView('panel', name => name === 'ask' ? pending.promise : { ok: true });
  const input = get('question');
  input.value = '  first  ';
  const submitted = get('ask-form').onsubmit({ preventDefault() {} });
  input.value = 'second';
  pending.resolve({ ok: true });
  await submitted;
  assert.equal(commands.at(-1)[1].text, 'first');
  assert.equal(input.value, 'second');
  await get('ask-form').onsubmit({ preventDefault() {} });
  assert.equal(input.value, '');
  assert.equal(drafts.at(-1), '');
});

test('a declined request keeps the draft and Enter ignores composition and line breaks', async () => {
  const { get } = openView('panel', () => ({ ok: true, value: false }));
  const input = get('question');
  input.value = 'draft';
  await get('ask-form').onsubmit({ preventDefault() {} });
  assert.equal(input.value, 'draft');
  let submitted = 0, prevented = 0;
  get('ask-form').requestSubmit = () => { submitted++; };
  for (const flags of [{ isComposing: true }, { shiftKey: true }, {}]) {
    input.onkeydown({ key: 'Enter', ...flags, preventDefault() { prevented++; } });
  }
  assert.deepEqual([submitted, prevented], [1, 1]);
});

test('a linked Codex chat keeps the mode and materials menus alongside the destination', async () => {
  const { get, commands, receive } = openView('panel', name => ({ ok: true, value: name === 'quick-settings' ? 500 : {} }));
  const { run } = harness();
  run("preferences.uiLocale='ru'; active().codexTarget={id:'linked', title:'Existing chat'}");
  const refresh = () => receive(JSON.parse(run('JSON.stringify(snapshot())')));
  run('restoreActiveSession()');
  refresh();
  assert.equal(get('chat-destination').hidden, false);
  const menus = [get('mode-toggle'), get('materials-toggle')];
  assert.deepEqual(menus.map(button => button.hidden), [false, false]);
  assert.equal(get('active-mode').textContent, 'Общий');
  assert.equal(get('active-material-profile').textContent, 'Глобальный');
  for (const button of menus) {
    assert.equal(button.disabled, false);
    await button.onclick();
  }
  assert.deepEqual(commands.slice(-2), [['choose-mode', null], ['choose-material-profile', null]]);
  await get('quick-toggle').onclick();
  assert.equal(get('quick-system-context').disabled, false);
  assert.equal(get('quick-knowledge').disabled, false);
  await run("action('mode','plain')");
  refresh();
  assert.equal(get('quick-system-context').disabled, true);
  assert.equal(get('quick-knowledge').disabled, true);
  run("delete active().codexTarget; active().claudeTarget={id:'another'}");
  refresh();
  assert.deepEqual(menus.map(button => button.hidden), [true, true]);
});

test('the lightning control shows automatic mode and stays available while waiting', async () => {
  const { get, commands, receive, snapshot } = openView('panel');
  const button = get('reply-pace-toggle');
  assert.equal(button.getAttribute('aria-label'), 'Brief answers · Off');
  snapshot.preferences.uiLocale = 'ru';
  snapshot.preferences.replyPace = 'auto';
  snapshot.busy = true;
  receive(snapshot);
  assert.equal(button.title, 'Короткие ответы · Авто');
  assert.equal(button.querySelector('span').hidden, false);
  assert.equal(button.classList.contains('brief'), false);
  assert.ok(!button.disabled);
  await button.onclick();
  assert.deepEqual(commands.at(-1), ['choose-reply-pace', null]);
  receive({ ...snapshot, briefReplyActive: true });
  assert.equal(button.classList.contains('brief'), true);
  assert.match(button.getAttribute('aria-label'), /Отвечаю кратко/);
});

test('the toolbar and composer switch from sending to stopping together', async () => {
  const { get, commands, receive, snapshot } = openView('panel');
  const button = get('send');
  const commandSend = get('command-send');
  const commandStop = get('command-stop');
  const form = get('ask-form');
  const input = get('question');
  const submit = () => form.onsubmit({ preventDefault() {} });
  assert.equal(button.parentElement, form);
  assert.equal(button.previousElementSibling.id, 'live-toggle');
  assert.equal(input.nextElementSibling.id, 'live-mute');
  assert.equal(button.type, 'submit');
  assert.equal(button.disabled, false);
  assert.equal(get('screen').previousElementSibling, commandStop);
  assert.equal(commandSend.getAttribute('form'), form.id);
  assert.equal(commandSend.hidden, false);
  assert.equal(commandSend.disabled, false);
  assert.equal(commandStop.hidden, true);

  Object.assign(snapshot, { busy: true, requesting: true });
  snapshot.preferences.uiLocale = 'ru';
  receive(snapshot);
  assert.equal(button.type, 'button');
  assert.equal(button.getAttribute('aria-label'), 'Остановить ответ');
  assert.equal(button.disabled, false);
  assert.equal(get('send-icon').hasAttribute('hidden'), true);
  assert.equal(get('stop-icon').hasAttribute('hidden'), false);
  assert.equal(commandSend.hidden, true);
  assert.equal(commandStop.hidden, false);
  assert.equal(commandStop.textContent, 'Остановить ответ');

  input.value = 'Следующий вопрос';
  const before = commands.length;
  await submit();
  await button.onclick();
  await commandStop.onclick();
  assert.deepEqual(commands.slice(before), [['stop', null], ['stop', null]]);
  assert.equal(input.value, 'Следующий вопрос');

  snapshot.busy = false;
  receive(snapshot);
  assert.equal(button.disabled, true);
  assert.equal(commandSend.disabled, true);
  assert.equal(commandStop.hidden, true);
  snapshot.requesting = false;
  receive(snapshot);
  assert.equal(button.type, 'submit');
  assert.equal(button.disabled, false);
  assert.equal(commandSend.disabled, false);
  assert.equal(get('stop-icon').hasAttribute('hidden'), true);
  await submit();
  assert.deepEqual(commands.at(-1), ['ask', { kind: 'assist', text: 'Следующий вопрос' }]);

  snapshot.voiceActive = true;
  receive(snapshot);
  await commandStop.onclick();
  assert.deepEqual(commands.at(-1), ['stop-voice', null]);
});

test('the welcome wave follows the empty chat, then moves under the composer for a reply', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { snapshot: s, receive, get, document } = openView('panel');
  const wave = get('assistant-wave');
  const phase = () => wave.dataset.phase;
  s.compact = false;
  receive(s);
  assert.equal(phase(), 'idle');
  assert.equal(wave.parentElement, get('welcome-art'));
  assert.equal(wave.getAttribute('aria-hidden'), 'true');
  s.listening = true;
  receive(s);
  assert.equal(phase(), 'listening');
  document.querySelector('[data-view="transcript"]').onclick();
  assert.equal(wave.parentElement, get('ask-form'));
  document.querySelector('[data-view="chat"]').onclick();
  assert.equal(wave.parentElement, get('welcome-art'));

  s.requesting = true;
  receive(s);
  assert.equal(phase(), 'thinking');
  const reply = { role: 'assistant', state: 'working', text: '' };
  s.session.messages.push({ role: 'user', text: 'Question' }, reply);
  s.busy = true;
  receive(s);
  assert.equal(get('welcome').hidden, true);
  assert.equal(wave.parentElement, get('ask-form'));
  assert.equal(phase(), 'thinking');
  reply.text = 'First words';
  receive(s);
  assert.equal(phase(), 'answering');
  s.busy = s.requesting = false;
  reply.state = 'completed';
  s.voiceActive = true;
  receive(s);
  assert.equal(phase(), 'answering');
  s.voiceActive = false;
  receive(s);
  assert.equal(phase(), 'finished');
  t.mock.timers.tick(500);
  receive(s);
  assert.equal(phase(), 'finished');
  t.mock.timers.tick(250);
  assert.equal(phase(), 'listening');
  s.listening = false;
  receive(s);
  assert.equal(phase(), 'finished');
  t.mock.timers.tick(750);
  assert.equal(wave.hidden, true);
  s.session = { ...s.session, id: 'other', messages: [] };
  receive(s);
  assert.equal(phase(), 'idle');
  assert.equal(get('welcome').hidden, false);
  assert.equal(wave.parentElement, get('welcome-art'));
});

test('compact mode and transcript replies retain activity without showing the welcome logo', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { snapshot: s, receive, get, document } = openView('panel');
  const wave = get('assistant-wave');
  s.compact = true;
  receive(s);
  assert.ok(wave.hidden);
  s.listening = true;
  receive(s);
  assert.equal(wave.hidden, false);
  assert.equal(wave.parentElement, get('ask-form'));
  s.busy = true;
  s.session.transcriptReplies = [{ role: 'assistant', state: 'working', text: 'Partial' }];
  receive(s);
  assert.equal(wave.dataset.phase, 'answering');
  s.busy = false;
  s.session.transcriptReplies[0].state = 'interrupted';
  receive(s);
  s.requesting = true;
  receive(s);
  t.mock.timers.tick(900);
  assert.equal(wave.dataset.phase, 'thinking');
  assert.equal(document.querySelectorAll('#assistant-wave').length, 1);
});

test('the wave reacts to either source, decays in silence and stops drawing when hidden or motion is reduced', () => {
  const { document } = parseHTML(fs.readFileSync(require.resolve('../src/renderer/panel/index.html'), 'utf8'));
  const $ = id => document.getElementById(id);
  const canvas = $('assistant-wave');
  canvas.getContext = () => null; // Exercise the non-WebGL renderer.
  let frame, onMotionChange;
  const motion = { matches: false, addEventListener(_, fn) { onMotionChange = fn; } };
  const window = {
    matchMedia: query => query.includes('reduced-motion') ? motion : { matches: false },
    requestAnimationFrame(fn) { assert.equal(frame, undefined); frame = fn; return 1; },
    cancelAnimationFrame() { frame = undefined; },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/panel/assistant-wave.js'), 'utf8'),
    { document, window, clearTimeout, setTimeout });
  const wave = window.createArtemioWave({ $ });
  const state = { session: { id: 'one', messages: [] }, compact: true, listening: true };
  let now = 0;
  function draw() {
    const callback = frame;
    frame = undefined;
    callback(now += 50);
    return canvas.style.transform;
  }
  wave.render(state);
  const quiet = draw();
  wave.onLevel({ source: 'Computer', value: 0.6 });
  wave.onLevel({ source: 'Me', value: 0 });
  const speaking = draw();
  assert.notEqual(speaking, quiet);
  for (let i = 0; i < 20; i++) draw();
  assert.notEqual(draw(), speaking);
  document.hidden = true;
  document.dispatchEvent(new document.defaultView.Event('visibilitychange'));
  assert.equal(frame, undefined);
  document.hidden = false;
  document.dispatchEvent(new document.defaultView.Event('visibilitychange'));
  assert.equal(draw(), quiet);
  wave.onLevel({ source: 'Me', value: 0.6 });
  assert.equal(draw(), speaking);
  motion.matches = true;
  onMotionChange();
  wave.render(state);
  assert.equal(frame, undefined);
});

test('meter readings, pending transcription and startup have a stable priority', () => {
  const { receive, meter, get, snapshot: s } = openView('panel');
  Object.assign(s, { listening: true, sessionRunning: true, browserMicrophoneWaiting: true, audioProcessingStatus: 'DSP' });
  receive(s);
  meter({ source: 'Computer', value: 0.6 });
  meter({ source: 'Me', value: 0.4 });
  assert.equal(Number(get('session-meter').value), 0.6);
  assert.equal(get('capture-status').textContent, 'Hearing microphone + computer audio… · Connecting to the browser microphone… · DSP');
  s.pendingAudio = 2;
  receive(s);
  assert.match(get('capture-status').textContent, /^Transcribing 2 audio segments/);
  s.audioBusy = true;
  s.audioStatus = 'Starting capture';
  receive(s);
  assert.match(get('capture-status').textContent, /^Starting capture/);
  assert.equal(get('listen').disabled, true);
});

test('transcript rows and labels keep untrusted characters as text across locale changes', () => {
  const { get, receive, snapshot: s } = openView('panel');
  const text = '<em> & "example"';
  s.session.transcriptGroups = [{ at: 100, source: 'Me', text, keys: ['a'] }];
  receive(s);
  const row = get('transcript-lines').firstElementChild;
  const label = row.querySelector('[data-transcript-explain]').title;
  assert.equal(row.querySelector('.transcript-text').textContent, text);
  assert.equal(row.querySelector('em'), null);
  receive(s);
  assert.equal(get('transcript-lines').firstElementChild, row);
  s.preferences.uiLocale = 'ru';
  receive(s);
  const translated = get('transcript-lines').firstElementChild;
  assert.equal(translated.querySelector('.transcript-text').textContent, text);
  assert.notEqual(translated.querySelector('[data-transcript-explain]').title, label);
});

test('chat rendering retains escaped sources and only replaces controls for a completed stream', () => {
  const { snapshot, get, receive } = openView('panel');
  snapshot.preferences.showRequestDetails = true;
  const context = {
    transcriptCount: 1, mode: 'Example', screen: true, smart: true,
    attachedDocuments: ['<b>file</b>', 'report.toml'],
    knowledgeSources: [{ id: 'R', name: '<i>note</i>', number: 2 }],
  };
  const question = { role: 'user', text: 'question', prompt: '<hr>', context };
  const answer = { role: 'assistant', text: '', state: 'working' };
  const progress = get('answer-progress');
  assert.equal(progress.textContent, '');
  snapshot.busy = true;
  snapshot.session.messages = [question, answer];
  receive(snapshot);
  assert.equal(progress.textContent, 'Generating answer…');
  answer.text = 'content';
  receive(snapshot);
  assert.equal(progress.textContent, 'Generating answer…');
  const [user, response] = get('messages').children;
  assert.equal(user.querySelector('.message-documents li').textContent, '<b>file</b>');
  assert.ok(user.querySelector('.message-documents li .file-icon').src.endsWith('/file.svg'));
  assert.ok(user.querySelector('.message-documents li source').getAttribute('srcset').endsWith('/toml_light.svg'));
  assert.equal(user.querySelector('.request-context pre').textContent, '<hr>');
  assert.match(user.querySelector('.knowledge-sources li').textContent, /<i>note<\/i>/);
  assert.equal(user.querySelector('b, i, hr'), null);
  const content = response.querySelector('.markdown');
  assert.equal(response.querySelector('[data-copy]'), null);
  answer.state = 'completed';
  snapshot.busy = false;
  snapshot.voiceActive = true;
  receive(snapshot);
  assert.equal(progress.textContent, '');
  assert.equal(response.querySelector('.markdown'), content);
  assert.equal(response.querySelector('[data-copy]').dataset.copy, '1');
  assert.equal(response.querySelector('[data-retry]').dataset.retry, '1');
});
