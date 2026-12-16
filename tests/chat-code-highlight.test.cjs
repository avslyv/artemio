const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const { Marked } = require('marked');
const createPanelDOM = require('./helpers/panel-dom.cjs');

const highlighting = import('../src/renderer/panel/code-highlighting.mjs');
const renderer = highlighting
  .then(({ renderCode }) => new Marked({ renderer: { code: renderCode } }));

function renderBlock(markdown, label, source) {
  const { document } = parseHTML(markdown.parse('```' + label + '\n' + source + '\n```'));
  return document.querySelector('pre > code');
}

test('code fences resolve additional grammars, aliases and filenames', async () => {
  const markdown = await renderer;
  const cases = [
    ['1c', 'Если Истина Тогда\n    Сообщить("Привет");\nКонецЕсли;', '1c', '.hljs-keyword'],
    ['postgresql', 'CREATE TABLE entries (id serial PRIMARY KEY);', 'postgresql', '.hljs-keyword'],
    ['openscad', 'module box(size = 2) { cube(size); }', 'openscad', 'span[class^="hljs-"]'],
    ['clojure-repl', 'user=> (println "hello")\nhello', 'clojure-repl', '.language-clojure .hljs-string'],
    ['julia-repl', 'julia> println("hello")\nhello', 'julia-repl', '.language-julia .hljs-string'],
    ['language-Golang', 'package main', 'go', '.token.keyword'],
    ['src/main.rs', 'fn main() { println!("hello"); }', 'rust', '.token.keyword'],
    ['{.Python3 #example}', 'def greet():\n    return "Hi"', 'python', '.token.keyword'],
  ];
  for (const [label, source, language, tokenSelector] of cases) {
    const block = renderBlock(markdown, label, source);
    assert.ok(block.classList.contains('language-' + language), label);
    assert.ok(block.querySelector(tokenSelector), label);
    assert.equal(block.textContent, source + '\n', label);
  }
});

test('unlabelled fences highlight recognizable code and preserve plain text', async () => {
  const markdown = await renderer;
  const python = 'def f(items):\n    for i in range(len(items)):\n        if items[i] > 1:\n            return i';
  const guessed = renderBlock(markdown, '', python);
  assert.ok(guessed.classList.contains('language-python'));
  assert.ok(guessed.querySelector('.token.keyword'));
  assert.ok(renderBlock(markdown, '', '{"enabled": true}').classList.contains('language-json'));
  for (const label of ['text', 'report.txt', 'missing-language']) {
    const block = renderBlock(markdown, label, python);
    assert.equal(block.children.length, 0, label);
    assert.equal(block.textContent, python + '\n', label);
  }
  assert.equal(renderBlock(markdown, '', 'This paragraph is an example of ordinary prose.').children.length, 0);
});

test('highlighted code retains HTML-like source as literal text', async () => {
  const markdown = await renderer;
  for (const [label, source] of [
    ['js', 'const literal = "</code><b>&amp;</b>";'],
    ['openscad', 'echo("</code><b>&amp;</b>");'],
  ]) {
    const block = renderBlock(markdown, label, source);
    assert.equal(block.querySelector('b'), null, label);
    assert.equal(block.textContent, source + '\n', label);
  }
});

test('code language choices include canonical grammars with searchable aliases', async () => {
  const { codeLanguageChoices, codeLanguageName, highlightCode } = await highlighting;
  assert.equal(codeLanguageName('py3'), 'Python');
  assert.equal(codeLanguageName('postgresql'), 'PostgreSQL');
  assert.equal(codeLanguageName('unknown'), undefined);
  assert.equal(codeLanguageChoices.filter(choice => choice.name === 'Python').length, 1);
  assert.match(codeLanguageChoices.find(choice => choice.id === 'cpp').search, /c\+\+/);
  const source = 'print("<tag>&amp;")\n';
  const markup = highlightCode(source, 'python');
  const { document } = parseHTML(`<pre>${markup}</pre>`);
  assert.equal(document.querySelector('pre').textContent, source);
  assert.ok(document.querySelector('.token.string'));
});

test('original and regenerated blocks highlight by language even in chats with old overrides', async () => {
  const { window, document } = createPanelDOM();
  const { codeLanguageId, codeLanguageName, highlightCode } = await highlighting;
  window.ArtemioCode = { languageId: codeLanguageId, languageName: codeLanguageName, highlight: highlightCode };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/panel/code-block-controls.js'), 'utf8'), { window, document });
  const controls = window.createArtemioCodeBlockControls({
    $: id => document.getElementById(id), t: key => key, copyIcon: '', sanitize: markup => markup,
  });
  document.getElementById('messages').innerHTML = '<article><div class="markdown"></div></article>';
  const article = document.querySelector('#messages > article');
  const markdown = article.querySelector('.markdown');
  const text = '```py\ndef greet():\n    return "Hi"\n```';
  markdown.innerHTML = (await renderer).parse(text);
  const code = markdown.querySelector('code');
  code.dataset.artemioCodeIndex = '0';
  const original = code.innerHTML;
  const history = { selected: 1, versions: [{ language: 'javascript', code: 'function greet() { return "Hi"; }' }] };
  const message = { text, codeLanguages: { 0: 'plain' }, codeVersions: { 0: history } };

  controls.prepare(article, markdown, text, 'saved-chat', 0, message, false);
  assert.ok(code.classList.contains('language-javascript'));
  assert.ok(code.querySelector('.token.keyword'));
  history.selected = 0;
  controls.prepare(article, markdown, text, 'saved-chat', 0, message, true);
  assert.ok(code.classList.contains('language-py'));
  assert.ok(code.querySelector('.token.keyword'));
  assert.equal(code.innerHTML, original);
});

test('regenerating one fence saves its code versions and restores the original on selection', async () => {
  let savedContent;
  const { run, ipc, codex, calls } = require('./helpers/workflow-harness.cjs')({ fileSystem: {
    writeFile: async (_file, content) => { savedContent = content; },
    readFile: async () => savedContent,
  } });
  const source = [
    'Explanation.', '', '```artemio-diagram', '{}', '```', '',
    '> ```py', '> print(42)', '> ```', '', '```sql', 'SELECT 42;', '```',
  ].join('\n');
  run(`active().messages.push({ role: 'assistant', text: ${JSON.stringify(source)} }); active().draft = 'Draft';`);
  const target = { sessionId: run('active().id'), messageIndex: 0, fenceIndex: 1 };
  const act = (name, payload) => ipc.get('action')(null, name, { ...target, ...payload });
  const results = ['```golang\nfmt.Println(42)\n```', '```rust\nprintln!("42");\n```'];
  const requests = [];
  codex.generateText = async request => { requests.push(request); return results.shift(); };
  for (const language of ['go', 'rust']) assert.equal((await act('regenerate-code', { language })).value, true);
  assert.equal((await act('regenerate-code', { fenceIndex: 0, language: 'go' })).value, false);
  assert.equal((await act('regenerate-code', { fenceIndex: 4, language: 'go' })).value, false);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({ text }) => text === '{"language":"Python","code":"print(42)"}'));
  assert.match(requests[0].instructions, /tagged "go"/);
  assert.equal(calls.length, 0);
  assert.equal((await act('select-code-version', { fenceIndex: 2, version: 0 })).value, false);
  assert.equal((await act('select-code-version', { version: 3 })).value, false);
  assert.equal((await act('select-code-version', { version: 0 })).value, true);
  await run('writeState()');
  const saved = (await run('historyStore.load({ applicationAudio })')).sessions[0];
  assert.equal(saved.draft, 'Draft');
  assert.equal(saved.codeLanguage, 'rust');
  assert.equal(saved.messages.length, 1);
  assert.equal(saved.messages[0].text, source);
  assert.deepEqual(saved.messages[0].codeVersions, {
    1: { selected: 0, versions: [
      { language: 'go', code: 'fmt.Println(42)' },
      { language: 'rust', code: 'println!("42");' },
    ] },
  });
  assert.equal((await act('select-code-version', { version: 1 })).value, true);
  assert.equal(run('active().messages[0].codeVersions[1].selected'), 1);
  const step = direction => act('select-code-version', { step: direction });
  await Promise.all([step(-1), step(-1)]);
  assert.equal(run('active().messages[0].codeVersions[1].selected'), 0);
  await Promise.all([step(1), step(1)]);
  assert.equal(run('active().messages[0].codeVersions[1].selected'), 2);
});

test('a chat remembers its default code language for later answers and can reset it', async () => {
  let savedContent;
  const { run, ipc, codex, calls } = require('./helpers/workflow-harness.cjs')({ fileSystem: {
    writeFile: async (_file, content) => { savedContent = content; },
    readFile: async () => savedContent,
  } });
  const chatId = run('active().id');
  const remember = (language, sessionId = chatId) => ipc.get('action')(null, 'chat-code-language', { sessionId, language });
  assert.equal((await remember('plain')).value, false);
  assert.equal((await remember('unsupported')).value, false);
  assert.equal((await remember('go')).value, true);
  const question = 'Покажи пример бинарного поиска.';
  await run(`ask({ text: ${JSON.stringify(question)} })`);
  assert.match(calls[0].text, /use Go \(Markdown code fence tag: go\) as the default/);
  assert.match(calls[0].text, /If the user or task requires a different language, use that language/);
  assert.ok(calls[0].text.endsWith(question));
  assert.equal(run('active().messages[0].prompt'), question);
  codex.emit('completed', { status: 'completed' });
  await run('writeState()');
  const saved = await run('historyStore.load({ applicationAudio })');
  assert.equal(saved.sessions[0].codeLanguage, 'go');

  await run("action('new')");
  assert.equal((await remember('python')).value, false);
  await run(`ask({ text: ${JSON.stringify(question)} })`);
  assert.equal(calls[1].text, question);
  codex.emit('completed', { status: 'completed' });

  await run(`action('session', ${JSON.stringify(chatId)})`);
  assert.equal(run('active().codeLanguage'), 'go');
  assert.equal((await remember('')).value, true);
  await run(`ask({ text: ${JSON.stringify(question)} })`);
  assert.equal(calls[2].text, question);
});

test('failed and cancelled regeneration keep the original and make the block available again', async () => {
  const { run, ipc, codex } = require('./helpers/workflow-harness.cjs')();
  run("active().codeLanguage = 'python'; active().messages.push({ role: 'assistant', text: '```python\\nprint(42)\\n```' })");
  const target = { sessionId: run('active().id'), messageIndex: 0, fenceIndex: 0, language: 'go' };
  const generate = () => ipc.get('action')(null, 'regenerate-code', target);
  for (const output of ['```go\nfmt.Println(42)', '```rust\nprintln!("42");\n```', '']) {
    codex.generateText = async () => output;
    assert.equal((await generate()).value, false);
  }
  codex.generateText = async ({ signal }) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    return '```go\nfmt.Println(42)\n```';
  };
  const pending = generate();
  assert.equal(run('requesting'), true);
  assert.equal((await generate()).value, false);
  await ipc.get('action')(null, 'cancel-code-generation');
  assert.equal((await pending).value, false);
  assert.equal(run('requesting'), false);
  assert.equal(run('active().messages[0].codeVersions'), undefined);
  assert.equal(run('active().codeLanguage'), 'python');
});
