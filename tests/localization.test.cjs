const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const { chatMessageText, count, localizeDocument, renderMessage, resolveLocale, sessionTitle, translator } = require('../src/shared/i18n.js');
const { errorNotice } = require('../src/shared/errors.cjs');
const { HistoryStore } = require('../src/main/history-store.cjs');
const locales = require('../src/shared/locales.js');
const harness = require('./helpers/workflow-harness.cjs');

const ru = translator('ru');
const en = translator('en');

test('HTML text and accessible labels have a Russian translation and can switch back', () => {
  for (const page of ['about', 'dashboard', 'panel']) {
    const { document } = parseHTML(fs.readFileSync(require.resolve(`../src/renderer/${page}/index.html`), 'utf8'));
    const fields = [...document.querySelectorAll('[data-i18n], [data-i18n-attrs]')].flatMap(element => {
      const fields = element.hasAttribute('data-i18n') ? [() => element.textContent.trim()] : [];
      for (const attr of (element.getAttribute('data-i18n-attrs') || '').split(',').filter(Boolean)) {
        fields.push(() => element.getAttribute(attr));
      }
      return fields.map(read => ({ read, source: read() }));
    });
    localizeDocument(document, 'ru-RU');
    assert.equal(document.documentElement.lang, 'ru');
    for (const { read, source } of fields) {
      assert.ok(Object.hasOwn(locales.ru.messages, source), `${page} is missing “${source}”`);
      assert.equal(read(), ru(source), `${page} did not localize “${source}”`);
    }
    localizeDocument(document, 'en');
    for (const { read, source } of fields) assert.equal(read(), en(source));
  }
});

test('locale selection, interpolation and plural fallback apply across registries', () => {
  const placeholders = value => new Set([...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]));
  for (const [id, { messages }] of Object.entries(locales)) {
    for (const [key, value] of Object.entries(messages)) assert.deepEqual(placeholders(value), placeholders(key), `${id}: ${key}`);
  }
  assert.equal(resolveLocale('xx-INVALID', 'RU_ru'), 'ru');
  assert.equal(resolveLocale('??'), 'en');
  assert.equal(count('ru-RU', 1, 'characters'), '1 знак');
  assert.equal(count('ru-RU', 22, 'characters'), '22 знака');
  assert.equal(count('ru-RU', 15, 'characters'), '15 знаков');
  assert.equal(count('ru-RU', 1.5, 'characters'), '1,5 знака');
  assert.equal(count('qaa', 2, 'characters'), '2 characters');
});

test('a registered Chinese locale works with regional spellings and English fallback', () => {
  const browser = {
    ArtemioLocales: {
      ...locales,
      'zh-Hans': {
        name: '简体中文', responseLanguage: 'Simplified Chinese', direction: 'ltr',
        counts: { characters: { other: '{count} 个字符' } },
        messages: { Settings: '设置' },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/shared/i18n.js'), 'utf8'), browser);
  const i18n = browser.ArtemioI18n;
  assert.equal(i18n.resolveLocale('zh-CN'), 'zh-Hans');
  assert.equal(i18n.translator('zh-CN')('Settings'), '设置');
  assert.equal(i18n.translator('zh-CN')('Edit menu'), 'Edit');
  assert.equal(i18n.count('zh-CN', 12, 'characters'), '12 个字符');
  assert.equal(i18n.localeResponseLanguage('zh-CN'), 'Simplified Chinese');
  assert.ok(i18n.interfaceLocales.some(({ id }) => id === 'zh-Hans'));
});

test('an ENOSPC history write re-renders in both interface languages and clears after a successful retry', async () => {
  let diskFull = true;
  const h = harness({ fileSystem: { writeFile: async () => {
    if (diskFull) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  } } });
  assert.equal(await h.run('writeState()'), false);
  assert.match(h.run('snapshot().problem'), /^Could not save history\. There is not enough free disk space/);
  const russian = await h.run("action('ui-locale', 'ru')");
  assert.equal(russian.problem, 'Не удалось сохранить историю. На диске закончилось свободное место. Освободите место и повторите попытку.');
  assert.doesNotMatch(russian.problem, /ENOSPC|write/);
  diskFull = false;
  assert.equal(await h.run('writeState()'), true);
  assert.equal(h.run('snapshot().problem'), '');
});

test('provider failures keep a locale-neutral history message and keep technical output out of the UI', async () => {
  const h = harness();
  h.codex.ask = async () => { throw new Error('SDK returned a foreign diagnostic with a local path'); };
  const failed = await h.ipc.get('action')({}, 'ask', { text: 'Question' });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'Codex could not complete this answer.');
  const saved = h.run("active().messages.at(-1).error");
  const russian = await h.run("action('ui-locale', 'ru')");
  assert.equal(russian.problem, 'Codex не смог завершить ответ.');
  assert.equal(renderMessage(ru, saved), russian.problem);
  assert.equal(renderMessage(en, saved), failed.error);
  assert.equal(russian.session.messages[0].text, 'Question');
  assert.equal(renderMessage(ru, errorNotice('HTTP 503')), 'Сервер вернул код HTTP 503.');
});

test('saved Claude provider errors display Claude Code in both languages', () => {
  const saved = errorNotice('Claude could not complete this answer.');
  assert.equal(renderMessage(en, saved), 'Claude Code could not complete this answer.');
  assert.equal(renderMessage(ru, saved), 'Claude Code не смог завершить ответ.');
  const unavailable = { key: 'This Claude chat is unavailable.' };
  assert.equal(renderMessage(en, unavailable), 'This Claude Code chat is unavailable.');
  assert.equal(renderMessage(ru, unavailable), 'Этот чат Claude Code недоступен.');
});

test('export translates application headings and preserves chat content', async () => {
  const exported = new Map();
  const h = harness({ fileSystem: { writeFile: async (file, content) => exported.set(file, content) } });
  h.electron.dialog.showSaveDialog = async (_window, options) => {
    assert.equal(options.title, 'Экспорт чата');
    return { filePath: '/fixture-export.txt' };
  };
  h.run(`
    preferences.uiLocale = 'ru';
    const chat = active();
    chat.messages = [{ role: 'user', text: 'Question from the user' }, { role: 'assistant', text: 'Response from Codex' }];
    chat.transcript = [{ source: 'Computer', text: 'Original transcript' }];
  `);
  await h.run("action('export')");
  assert.equal(exported.get('/fixture-export.txt'),
    'ПОЛЬЗОВАТЕЛЬ\nQuestion from the user\n\nАССИСТЕНТ\nResponse from Codex\n\nЗАМЕТКИ\n\n\nРАСШИФРОВКА\nКомпьютер: Original transcript');
});

test('history restores speaker labels in saved chat bubbles and keeps message content intact', async () => {
  const transcript = [
    { source: 'Me', text: 'Реплика\nMe: цитата' },
    { source: 'Computer', speaker: 2, text: 'Ответ.' },
  ];
  const speech = 'Me: Реплика\nMe: цитата\nSpeaker 2 (Computer): Ответ.';
  const prompt = 'Transcript:\n' + speech;
  const context = { transcriptCount: 2 };
  const messages = [
    { role: 'user', text: speech, prompt, context },
    { role: 'user', text: speech, prompt: prompt + '\n\n' + speech, context },
    { role: 'user', text: 'Me: текст\n\n' + speech, prompt: prompt + '\n\nMe: текст', context: { ...context, screen: true } },
    { role: 'user', text: speech + '\n\nMe: текст на снимке', prompt: prompt + '\n\nScreen transcription:\nMe: текст на снимке',
      context: { ...context, screenTranscription: true } },
  ];
  const saved = { sessions: [{ title: speech, messages, transcript, lastPreparedRequest: { label: speech, prompt, context } }] };
  const store = new HistoryStore('/fixture', { readFile: async () => JSON.stringify(saved) });
  const { sessions: [session] } = await store.load({ applicationAudio: false });
  const display = 'Я: Реплика\nMe: цитата\nГоворящий 2 (Компьютер): Ответ.';
  assert.deepEqual(session.messages.map(message => chatMessageText(ru, message)), [
    display, speech, 'Me: текст\n\n' + display, display + '\n\nMe: текст на снимке',
  ]);
  assert.equal(sessionTitle(ru, session), display);
  assert.deepEqual(session.lastPreparedRequest.transcriptLabel, session.messages[0].transcriptLabel);
  assert.equal(session.messages[0].text, speech);
  assert.equal(session.messages[0].prompt, prompt);
});
