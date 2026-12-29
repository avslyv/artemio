const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ApiConnections } = require('../src/main/api-connections.cjs');
const { HistoryStore } = require('../src/main/history-store.cjs');
const { findProvider } = require('../src/providers/catalog.cjs');
const { DirectClient } = require('../src/providers/direct-client.cjs');
const harness = require('./helpers/workflow-harness.cjs');

const baseURL = 'http://localhost:8000/v1';
const mockKey = 'fixture-key';
const sse = (...chunks) => new Response(new ReadableStream({ start(controller) {
  for (const chunk of chunks) controller.enqueue(Buffer.from(chunk));
  controller.close();
} }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
const event = value => `data: ${JSON.stringify(value)}\r\n\r\n`;

test('the chat menu lists configured providers and opens settings even when none are configured', async () => {
  let items;
  const h = harness({ menu: { buildFromTemplate: template => ({ popup() { items = template; } }) } });
  h.run('connected=false; preferences.connectedProviders=[]; providerSelections={}');
  await h.run("action('choose-provider')");
  assert.deepEqual(Array.from(items, item => item.label), ['Connection settings…']);

  await h.run("apiConnections.configure('ollama',{baseURL:'http://localhost:11434/v1'})");
  h.run("preferences.connectedProviders=['claude','antigravity']; providerSelections.codex={selectedModel:'saved'}; providerSelections.lmstudio={selectedModel:'saved'}; providerSelections.openai={selectedModel:'saved'}; preferences.uiLocale='ru'");
  await h.run("apiConnections.configure('custom',{baseURL:'http://localhost:8000/v1'})");
  await h.run("action('choose-provider')");
  assert.deepEqual(Array.from(items.filter(item => item.type === 'radio'), item => item.label),
    ['Codex', 'Claude Code', 'Antigravity', 'LM Studio', 'Ollama', 'Свой API-сервер']);
  assert.equal(h.run('snapshot().providers.length'), 10);
});

async function temporaryDirectory(t) {
  const directory = await testDirectory(t, 'api-test');
  return directory;
}

test('all Chat Completions presets use the selected endpoint and handle split streaming frames', async () => {
  for (const id of ['lmstudio', 'ollama', 'openai', 'gemini', 'openrouter', 'custom']) {
    const provider = findProvider(id);
    const address = provider.baseURL || baseURL;
    const token = provider.requiresKey ? mockKey : undefined;
    const client = new DirectClient(provider, async (url, request) => {
      assert.equal(request.headers.authorization, token ? `Bearer ${token}` : undefined);
      if (url === address + '/models') return Response.json({ data: [{ id: 'vision', input_modalities: ['text', 'image'] }] });
      if (id === 'lmstudio' && url.endsWith('/api/v1/models')) return Response.json({}, { status: 404 });
      assert.equal(url, address + '/chat/completions');
      const body = JSON.parse(request.body);
      assert.equal(body.stream, true);
      assert.deepEqual(body.stream_options, ['custom', 'openrouter'].includes(id) ? undefined : { include_usage: true });
      assert.equal(body.model, 'vision');
      assert.deepEqual(body.messages.map(({ role }) => role), ['system', 'user', 'assistant', 'user']);
      const encoded = Buffer.from(event({ choices: [{ delta: { content: 'Привет' } }] }));
      const middle = encoded.indexOf(Buffer.from('П')) + 1;
      return sse(encoded.subarray(0, middle), encoded.subarray(middle), 'data: [DONE]\n\n');
    });
    assert.equal((await client.connect({ baseURL: address, apiKey: token })).models[0].model, 'vision');
    let answer = '';
    let completed;
    client.once('completed', result => { completed = result; });
    client.on('delta', delta => { answer += delta; });
    assert.deepEqual(await client.ask({ model: 'vision', text: 'Continue', instructions: 'Be brief.', history: [
      { role: 'user', text: 'Remember this.' }, { role: 'assistant', text: 'Ready.' },
    ] }), { interrupted: false });
    assert.equal(answer, 'Привет');
    assert.deepEqual(completed, { status: 'completed' });
  }
});

test('usage after the finish reason includes cached input and reasoning only once, and only OpenRouter reports USD', async () => {
  for (const id of ['openai', 'openrouter', 'custom']) {
    const provider = findProvider(id);
    const usage = {
      prompt_tokens: 120, completion_tokens: 15, total_tokens: 135, cost: 0.00042,
      prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 10 },
      completion_tokens_details: { reasoning_tokens: 6 },
    };
    const client = new DirectClient(provider, async url => url.endsWith('/models')
      ? Response.json({ data: [{ id: 'm' }] })
      : sse(event({ choices: [{ delta: { content: 'Done' }, finish_reason: 'stop' }], usage: null }),
        event({ choices: [], usage }), 'data: [DONE]\n\n'));
    await client.connect({ baseURL: provider.baseURL || baseURL, apiKey: mockKey });
    let completed;
    client.once('completed', result => { completed = result; });
    await client.ask({ model: 'm', text: 'Question' });
    assert.deepEqual(completed, { status: 'completed', usage: {
      inputTokens: 120, outputTokens: 15, cachedInputTokens: 90, cacheWriteTokens: 10,
      ...(id === 'openrouter' && { costUsd: 0.00042 }),
    } });
  }
});

test('JSON usage stays with its own turn and malformed counts or costs are never treated as zero', async () => {
  const provider = findProvider('openrouter');
  let usage;
  const client = new DirectClient(provider, async url => url.endsWith('/models')
    ? Response.json({ data: [{ id: 'm' }] })
    : Response.json({ choices: [{ message: { content: 'OK' } }], usage }));
  await client.connect({ baseURL: provider.baseURL, apiKey: mockKey });
  const results = [];
  client.on('completed', result => results.push(result));
  const request = { model: 'm', text: 'Question' };
  usage = { prompt_tokens: 7, completion_tokens: 2, cost: 0 };
  await client.ask(request);
  usage = { prompt_tokens: -1, completion_tokens: 2, cost: 0.01 };
  await client.ask(request);
  usage = { prompt_tokens: 8, completion_tokens: 3, cost: -1 };
  await client.ask(request);
  usage = { prompt_tokens: 1.5, completion_tokens: '2', cost: null };
  await client.ask(request);
  usage = { total_tokens: 81 };
  await client.ask(request);
  usage = undefined;
  await client.ask(request);
  assert.deepEqual(results, [
    { status: 'completed', usage: { inputTokens: 7, outputTokens: 2, costUsd: 0 } },
    { status: 'completed', usage: { costUsd: 0.01 } },
    { status: 'completed', usage: { inputTokens: 8, outputTokens: 3 } },
    { status: 'completed' },
    { status: 'completed', usage: { totalTokens: 81 } },
    { status: 'completed' },
  ]);
});

test('Anthropic input includes cache reads and writes while message deltas replace cumulative counters', async () => {
  const provider = findProvider('anthropic');
  const usage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 50, cache_creation_input_tokens: 5 };
  const client = new DirectClient(provider, async url => url.endsWith('/models')
    ? Response.json({ data: [{ id: 'm' }] })
    : sse(event({ type: 'message_start', message: { usage } }),
      event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Done' } }),
      event({ type: 'message_delta', usage: { output_tokens: 8, input_tokens: 12 } }),
      event({ type: 'message_delta', usage: { output_tokens: 13, input_tokens: null, cache_read_input_tokens: null } }),
      event({ type: 'message_stop' })));
  await client.connect({ baseURL: provider.baseURL, apiKey: mockKey });
  let completed;
  client.on('completed', result => { completed = result; });
  await client.ask({ model: 'm', text: 'Question' });
  assert.deepEqual(completed, { status: 'completed', usage: {
    inputTokens: 67, outputTokens: 13, cachedInputTokens: 50, cacheWriteTokens: 5,
  } });
});

test('Anthropic Messages sends a separate system prompt and base64 screen blocks', async t => {
  const image = path.join(await temporaryDirectory(t), 'screen.png');
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  await fs.writeFile(image, bytes);
  const client = new DirectClient(findProvider('anthropic'), async (url, request) => {
    assert.equal(request.headers['x-api-key'], mockKey);
    assert.ok(request.headers['anthropic-version']);
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'vision', capabilities: { image_input: { supported: true } } }] });
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    const body = JSON.parse(request.body);
    assert.equal(body.system, 'System instructions');
    assert.ok(body.max_tokens > 0);
    assert.deepEqual(body.messages[0], { role: 'user', content: [{ type: 'text', text: 'Read the screenshot.' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: bytes.toString('base64') } }] });
    return sse(event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Found it.' } }), event({ type: 'message_stop' }));
  });
  const connected = await client.connect({ baseURL: findProvider('anthropic').baseURL, apiKey: mockKey });
  assert.deepEqual(connected.models[0].inputModalities, ['text', 'image']);
  const parts = [];
  client.on('delta', delta => parts.push(delta));
  await client.ask({ model: 'vision', text: 'Read the screenshot.', instructions: 'System instructions', images: [image] });
  assert.deepEqual(parts, ['Found it.']);
});

test('stopping an answer discards buffered events and reports interruption even if the body is complete', async () => {
  const usage = { prompt_tokens: 100, completion_tokens: 1 };
  const first = event({ choices: [{ delta: { content: 'First' } }], usage });
  const second = event({ choices: [{ delta: { content: 'Second' } }] });
  for (const [response, stop] of [
    [sse(first + second + 'data: [DONE]\n\n'), interrupt => interrupt()],
    [sse(first + 'data: [DONE]\n\n'), queueMicrotask],
    [Response.json({ choices: [{ message: { content: 'First' } }], usage }), queueMicrotask],
  ]) {
    const client = new DirectClient(findProvider('custom'), async url =>
      url.endsWith('/models') ? Response.json({ data: [{ id: 'test-model' }] }) : response);
    await client.connect({ baseURL });
    const parts = [], turns = [];
    client.on('delta', delta => parts.push(delta));
    client.once('delta', () => stop(() => void client.interrupt()));
    client.on('completed', turn => turns.push(turn));
    const result = await client.ask({ model: 'test-model', text: 'Stop' });
    assert.deepEqual(parts, ['First']);
    assert.deepEqual(turns, [{ status: 'interrupted' }]);
    assert.deepEqual(result, { interrupted: true });
  }
});

test('manual servers can omit discovery, interruption permits a new request and responses cannot expose keys', async () => {
  const client = new DirectClient(findProvider('custom'), async (url, request) => {
    if (url.endsWith('/models')) return Response.json({}, { status: 404 });
    const { content } = JSON.parse(request.body).messages[0];
    if (content === 'Stop') return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from(event({ choices: [{ delta: { content: 'Partial' } }] })));
      request.signal.addEventListener('abort', () => controller.error(request.signal.reason), { once: true });
    } }), { headers: { 'content-type': 'text/event-stream' } });
    if (content === 'Bad key') return Response.json({ error: { message: `Invalid API key ${mockKey}` } }, { status: 401 });
    return Response.json({ choices: [{ message: { content: 'OK' } }] });
  });
  const { models } = await client.connect({ baseURL, apiKey: mockKey, manualModel: 'test-model' });
  assert.equal(models[0].model, 'test-model');
  client.once('delta', () => void client.interrupt());
  assert.deepEqual(await client.ask({ model: 'test-model', text: 'Stop' }), { interrupted: true });
  await assert.rejects(client.generateText({ model: 'test-model', text: 'Bad key' }), error => {
    assert.match(error.message, /rejected the API key/);
    assert.doesNotMatch(error.message, /fixture-key/);
    return true;
  });
  assert.equal(await client.generateText({ model: 'test-model', text: 'Next', maxOutput: 1 }), 'O');
});

test('connection settings keep keys out of renderer state and invalidate them when the address changes', async t => {
  const directory = await temporaryDirectory(t);
  let sealed;
  const protectedStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async secret => { sealed = secret; return Buffer.from('protected fixture'); },
    decryptStringAsync: async () => ({ result: sealed }),
  };
  const initial = new ApiConnections(directory, fs, protectedStorage, 'darwin');
  await initial.configure('custom', { baseURL, apiKey: mockKey, manualModel: 'vision' });
  assert.equal((await initial.credentials('custom')).apiKey, mockKey);
  assert.ok(!JSON.stringify(initial.settings('custom')).includes(mockKey));
  assert.ok(!(await fs.readFile(initial.file, 'utf8')).includes(mockKey));
  const restarted = new ApiConnections(directory, fs, protectedStorage, 'darwin');
  await restarted.load();
  assert.equal((await restarted.credentials('custom')).apiKey, mockKey);
  await restarted.configure('custom', { baseURL: 'https://other.example/v1' });
  assert.equal((await restarted.credentials('custom')).apiKey, undefined);
  await initial.configure('custom', { baseURL, apiKey: mockKey });
  const edited = JSON.parse(await fs.readFile(initial.file, 'utf8'));
  edited.custom.baseURL = 'https://other.example/v1';
  await fs.writeFile(initial.file, JSON.stringify(edited));
  await restarted.load();
  await assert.rejects(restarted.credentials('custom'), /Could not read the saved API key/);

  const sessionOnly = new ApiConnections(directory, fs, { getSelectedStorageBackend: () => 'basic_text' }, 'linux');
  await sessionOnly.configure('openai', { apiKey: mockKey });
  assert.equal(sessionOnly.settings('openai').sessionOnly, true);
  assert.equal(sessionOnly.isConfigured('openai'), true);
  assert.equal((await sessionOnly.credentials('openai')).apiKey, mockKey);
  await restarted.load();
  assert.equal(restarted.settings('openai').hasKey, false);
  await sessionOnly.configure('openai', { removeKey: true });
  assert.equal(sessionOnly.settings('openai').hasKey, false);
  assert.equal(sessionOnly.isConfigured('openai'), false);
});

test('autosaved API settings survive restart without changing active credentials or exposing keys', async t => {
  const directory = await temporaryDirectory(t);
  const secrets = new Map();
  const secure = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async secret => {
      const handle = 'fixture-' + secrets.size;
      secrets.set(handle, secret);
      return Buffer.from(handle);
    },
    decryptStringAsync: async buffer => ({ result: secrets.get(buffer.toString()) }),
  };
  const store = new ApiConnections(directory, fs, secure, 'darwin');
  await store.configure('custom', { baseURL, manualModel: 'old', apiKey: 'old-key' });
  const next = { baseURL: 'https://other.example/v1', manualModel: 'new', apiKey: mockKey };
  await store.configure('custom', next, undefined, true);
  await store.configure('custom', { manualModel: 'latest' }, undefined, true);
  const restarted = new ApiConnections(directory, fs, secure, 'darwin');
  await restarted.load();
  const snapshot = restarted.settings('custom');
  assert.equal(snapshot.baseURL, baseURL);
  assert.deepEqual(snapshot.draft, { baseURL: next.baseURL, manualModel: 'latest', hasKey: true, sessionOnly: false });
  assert.doesNotMatch(JSON.stringify(snapshot), /encryptedKey|old-key|fixture-key/);
  assert.doesNotMatch(await fs.readFile(store.file, 'utf8'), /old-key|fixture-key/);
  assert.equal((await restarted.credentials('custom')).apiKey, 'old-key');
  await restarted.configure('custom', {});
  assert.equal(restarted.settings('custom').draft, undefined);
  assert.equal((await restarted.credentials('custom')).apiKey, mockKey);
  assert.equal((await restarted.credentials('custom')).baseURL, next.baseURL);
});

test('inactive drafts are isolated by address, serialize writes and clear session keys on removal', async t => {
  const directory = await temporaryDirectory(t);
  const store = new ApiConnections(directory, fs, undefined, 'darwin');
  await store.configure('custom', { baseURL, apiKey: 'old' });
  const draft = (provider, fields) => store.configure(provider, fields, undefined, true);
  await Promise.all([
    draft('custom', { baseURL: 'https://new.example/v1' }),
    draft('openai', { apiKey: mockKey, manualModel: 'vision' }),
  ]);
  assert.equal(store.settings('custom').draft.hasKey, false);
  assert.equal((await store.credentials('custom')).apiKey, 'old');
  assert.equal(store.settings('openai').draft.sessionOnly, true);
  assert.equal(store.isConfigured('openai'), false);
  assert.equal((await store.credentials('openai')).apiKey, undefined);
  const restarted = new ApiConnections(directory, fs, undefined, 'darwin');
  await restarted.load();
  assert.equal(restarted.settings('openai').draft.hasKey, false);
  assert.equal(restarted.settings('openai').draft.manualModel, 'vision');
  assert.equal(restarted.settings('custom').draft.baseURL, 'https://new.example/v1');
  await store.configure('openai', {});
  assert.equal((await store.credentials('openai')).apiKey, mockKey);
  await draft('custom', { baseURL });
  assert.equal(store.settings('custom').draft.hasKey, true);
  await Promise.all([draft('custom', { apiKey: mockKey }), store.configure('custom', { removeKey: true })]);
  assert.equal(store.settings('custom').hasKey, false);
  assert.equal(store.settings('custom').draft.hasKey, false);
  await store.configure('custom', {});
  assert.equal((await store.credentials('custom')).apiKey, undefined);
});

test('API drafts cannot overwrite unreadable settings or activate an empty address', async t => {
  const directory = await temporaryDirectory(t);
  const store = new ApiConnections(directory, fs, undefined, 'darwin');
  await fs.writeFile(store.file, '{incomplete');
  await assert.rejects(store.load());
  await assert.rejects(store.configure('custom', { baseURL }, undefined, true), /Could not load/);
  assert.equal(await fs.readFile(store.file, 'utf8'), '{incomplete');
  await fs.writeFile(store.file, '{}');
  await store.load();
  await store.configure('custom', { baseURL, apiKey: mockKey });
  await store.configure('custom', { baseURL: '' }, undefined, true);
  await assert.rejects(store.configure('custom', {}), /Enter the API address/);
  assert.equal((await store.credentials('custom')).baseURL, baseURL);
  assert.equal((await store.credentials('custom')).apiKey, mockKey);
});

test('only the dashboard can stage an API connection', async () => {
  const h = harness();
  h.run('dashboard = { webContents: {} }');
  const action = h.ipc.get('action');
  const payload = { provider: 'openai', manualModel: 'vision', apiKey: mockKey };
  const denied = await action({ sender: h.run('win.webContents') }, 'save-api-settings', payload);
  assert.equal(denied.ok, false);
  assert.equal(h.run("apiConnections.settings('openai').draft"), undefined);
  const approved = await action({ sender: h.run('dashboard.webContents') }, 'save-api-settings', payload);
  assert.equal(approved.ok, true);
  assert.equal(approved.value.draft.manualModel, 'vision');
  assert.doesNotMatch(JSON.stringify(approved), /fixture-key/);
  const before = h.snapshot().problem;
  const rejected = await action({ sender: h.run('dashboard.webContents') }, 'save-api-settings', {
    provider: 'custom', baseURL: 'https://example.test/?credential=' + mockKey,
  });
  assert.equal(rejected.ok, false);
  assert.doesNotMatch(JSON.stringify(rejected), /fixture-key/);
  assert.equal(h.snapshot().problem, before);
  assert.equal(h.run("apiConnections.settings('custom').draft"), undefined);
});

test('API autosave never connects and requires native approval before storing a LAN key', async () => {
  const h = harness();
  h.run("selectedProvider = 'custom'");
  const address = 'http://192.168.10.3:8000/v1';
  const edit = fields => h.run("action('save-api-settings'," + JSON.stringify({
    provider: 'custom', baseURL: address, approvedHTTP: address, ...fields,
  }) + ')');
  const warnings = [], requests = [];
  h.codex.connect = async (provider, settings) => {
    requests.push({ provider, settings });
    return { models: [{ model: 'vision' }] };
  };
  let response = 0;
  h.electron.dialog.showMessageBox = async (_window, options) => {
    warnings.push(options);
    return { response };
  };
  await edit({ manualModel: 'vision' });
  assert.equal(warnings.length, 0);
  assert.equal(await edit({ apiKey: mockKey }), null);
  assert.equal(h.run('snapshot().apiConnection.draft.hasKey'), false);
  assert.equal(warnings.length, 1);
  response = 1;
  await edit({ apiKey: mockKey });
  assert.equal(warnings.length, 2);
  assert.equal(requests.length, 0);
  assert.equal(h.run('snapshot().apiConnection.baseURL'), '');
  assert.equal(h.run('snapshot().apiConnection.draft.baseURL'), address);
  assert.equal(h.run("apiConnections.isConfigured('custom')"), false);
  assert.ok(!JSON.stringify(h.snapshot()).includes(mockKey));
  await h.run("action('configure-api',{provider:'custom'})");
  assert.equal(warnings.length, 2);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].settings.apiKey, mockKey);
  assert.equal(requests[0].settings.baseURL, address);
  assert.equal(h.run('snapshot().apiConnection.draft'), undefined);
});

test('an Artёmio chat restores the API model, images and earlier speech without a linked session', async t => {
  const first = harness();
  first.run("selectedProvider='ollama';preferences.smart=true;active().transcript=[{id:'one',source:'Me',text:'My color is red.'}]");
  first.codex.ask = async request => {
    first.calls.push(request);
    first.codex.emit('delta', 'Saved.');
    first.codex.emit('completed', { status: 'completed' });
  };
  await first.run("action('screen')");
  await first.run("action('ask',{text:'Remember this.'})");
  assert.equal(first.calls[0].images.length, 1);
  assert.match(first.calls[0].text, /My color is red/);
  assert.doesNotMatch(first.calls[0].instructions, /Web research is enabled/);
  assert.equal(first.run('snapshot().sessions[0].externalProviders.length'), 0);

  const store = new HistoryStore(await temporaryDirectory(t));
  t.after(() => store.close());
  await store.write(first.run('({ sessions, activeId, selectedProvider, selectedModel })'));
  const saved = await store.load({ applicationAudio: false });
  assert.equal(saved.selectedProvider, 'ollama');
  const next = harness();
  next.run(`sessions=${JSON.stringify(saved.sessions)};activeId=${JSON.stringify(saved.activeId)};selectedProvider='codex'`);
  next.codex.connect = async provider => {
    assert.equal(provider, 'ollama');
    return { models: [{ model: 'another' }, { model: 'fixture' }] };
  };
  await next.run('action("session",activeId)');
  await next.run('connecting');
  await next.run("action('ask',{text:'What was the color?'})");
  assert.equal(next.calls[0].model, 'fixture');
  assert.equal(next.calls[0].history.length, 2);
  assert.match(next.calls[0].history[0].text, /My color is red/);
  assert.equal(next.calls[0].history[0].images.length, 1);
  assert.equal(next.calls[0].history[1].text, 'Saved.');
  assert.equal(next.calls[0].threadId, undefined);
});

test('unapproved HTTP is blocked before discovery or saving a key, while HTTPS and loopback still connect', async t => {
  const store = new ApiConnections(await temporaryDirectory(t), fs, undefined, 'darwin');
  const calls = [];
  const client = new DirectClient(findProvider('custom'), async (url, options) => {
    calls.push({ url, redirect: options.redirect });
    return Response.json({ data: [{ id: 'vision' }] });
  });
  for (const address of [
    'http://example.test/v1', 'http://192.168.1.3:8000/v1', 'http://[2001:db8::1]/v1', 'http://0.0.0.0/v1',
    'http://localhost.example.test/v1', 'http://127.0.0.1.example.test/v1', 'http://[::ffff:c000:201]/v1',
    'http://0xc0000201/v1', 'http://example.test/localhost', 'http://127.example.test/v1',
  ]) {
    const input = { baseURL: address, apiKey: mockKey, manualModel: 'vision' };
    await assert.rejects(client.connect(input), /HTTPS/);
    await assert.rejects(store.configure('custom', input), /HTTPS/);
  }
  await assert.rejects(client.connect({ baseURL: 'http://localhost@example.test/v1' }), /credentials/);
  assert.equal(calls.length, 0);
  assert.equal(store.settings('custom').hasKey, false);
  await assert.rejects(fs.stat(store.file), { code: 'ENOENT' });
  for (const address of ['https://example.test/v1', baseURL, 'http://127.0.0.1:1234/v1', 'http://[::1]:11434/v1', 'http://127.0.0.2/v1']) {
    await store.configure('custom', { baseURL: address, apiKey: mockKey });
    await client.connect(await store.credentials('custom'));
    assert.deepEqual(calls.at(-1), { url: address + '/models', redirect: 'error' });
  }
});

test('legacy HTTP connections allow key removal and HTTPS reconfiguration without decrypting the old key', async t => {
  let accessed = false;
  const store = new ApiConnections(await temporaryDirectory(t), fs, {
    isAsyncEncryptionAvailable: async () => { accessed = true; return false; },
  }, 'darwin');
  const address = 'http://example.test/api';
  await fs.writeFile(store.file, JSON.stringify({ custom: { baseURL: address, encryptedKey: 'fixture' } }));
  await store.load();
  await assert.rejects(store.credentials('custom'), /HTTPS/);
  assert.equal(accessed, false);
  await store.configure('custom', { removeKey: true });
  assert.equal(store.settings('custom').hasKey, false);
  await store.configure('custom', { baseURL: 'https://example.test/api' });
  assert.equal((await store.credentials('custom')).apiKey, undefined);
});

test('local HTTP requires a native warning before a key is saved or sent, even if the renderer claims approval', async () => {
  const h = harness();
  h.run("selectedProvider = 'custom'; preferences.uiLocale = 'ru'");
  const address = 'http://192.168.10.3:8000/v1';
  const save = () => h.run("action('configure-api'," + JSON.stringify({
    provider: 'custom', baseURL: address + '/', apiKey: mockKey, approvedHTTP: address,
  }) + ')');
  const warnings = [], requests = [];
  let response = 0;
  h.electron.dialog.showMessageBox = async (_window, options) => {
    warnings.push(options);
    return { response };
  };
  const client = new DirectClient(findProvider('custom'), async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'vision' }] });
    return Response.json({ choices: [{ message: { content: 'Done' } }] });
  });
  h.codex.connect = (_provider, connection) => client.connect(connection);

  assert.equal(await save(), null);
  assert.equal(requests.length, 0);
  assert.equal(h.run("apiConnections.settings('custom').hasKey"), false);
  assert.equal(h.run("apiConnections.settings('custom').baseURL"), '');
  const [dialog] = warnings;
  assert.equal(dialog.type, 'warning');
  assert.equal(dialog.cancelId, 0);
  assert.equal(dialog.defaultId, 0);
  assert.ok(dialog.message.includes(address));
  assert.match(dialog.detail, /без шифрования/);
  assert.equal(dialog.buttons[1], 'Разрешить HTTP');
  assert.ok(!JSON.stringify(dialog).includes(mockKey));

  response = 1;
  assert.equal((await save()).connected, true);
  assert.equal(requests[0].url, address + '/models');
  assert.equal(requests[0].options.headers.authorization, 'Bearer ' + mockKey);
  assert.equal(await client.generateText({ model: 'vision', text: 'Question' }), 'Done');
  assert.equal(requests[1].url, address + '/chat/completions');
  assert.ok(requests.every(({ options }) => options.redirect === 'error'));
  assert.equal(warnings.length, 2);
});

test('local HTTP approval survives restart only for the confirmed provider and normalized address', async t => {
  const directory = await temporaryDirectory(t);
  const initial = new ApiConnections(directory, fs, undefined, 'darwin');
  const address = 'http://10.1.2.3:8080/v1';
  await initial.configure('ollama', { baseURL: address + '/' }, async url => url === address);
  const store = new ApiConnections(directory, fs, undefined, 'darwin');
  await store.load();
  const saved = await store.credentials('ollama');
  assert.equal(saved.baseURL, address);
  await store.configure('ollama', { baseURL: address, apiKey: mockKey }, () => assert.fail('Unexpected repeat warning'));
  const cancel = async () => false;
  assert.equal(await store.configure('custom', { baseURL: address }, cancel), false);
  const client = new DirectClient(findProvider('ollama'), () => assert.fail('Unexpected request'));
  for (const other of [address.replace('.3:', '.4:'), address.replace('8080', '8081'), address + '/other']) {
    assert.equal(await store.configure('ollama', { baseURL: other }, cancel), false);
    await assert.rejects(client.connect({ ...saved, baseURL: other }), /confirm local HTTP/);
  }
  assert.equal((await store.credentials('ollama')).apiKey, mockKey);
  await store.configure('ollama', { baseURL: 'https://example.test/v1' });
  assert.equal((await store.credentials('ollama')).apiKey, undefined);
  assert.equal(await store.configure('ollama', { baseURL: address }, cancel), false);
});

test('only private address ranges can be approved for network HTTP', async t => {
  const store = new ApiConnections(await temporaryDirectory(t), fs, undefined, 'darwin');
  const approved = [];
  const confirm = async url => { approved.push(url); return true; };
  for (const host of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.1', '[fc00::1]', '[fdff::abc]']) {
    const target = 'http://' + host + '/v1';
    assert.equal(await store.configure('custom', { baseURL: target }, confirm), true);
    assert.equal(approved.at(-1), target);
    assert.equal((await store.credentials('custom')).baseURL, target);
  }
  const client = new DirectClient(findProvider('custom'), () => assert.fail('Unexpected request'));
  for (const host of ['172.15.255.255', '172.32.0.0', '192.169.0.1', '100.64.1.2', '169.254.1.1',
    '10.example.test', '192.168.1.1.example.test', 'server.local', '[fc::1]', '[fe80::1]', '[2001:db8::1]']) {
    const target = 'http://' + host + '/v1';
    await assert.rejects(store.configure('custom', { baseURL: target }, confirm), /require HTTPS/);
    await assert.rejects(client.connect({ baseURL: target, approvedHTTP: target }), /require HTTPS/);
  }
  assert.equal(approved.length, 6);
});

test('a legacy LAN address needs consent before key decryption and can be removed without connecting', async t => {
  const store = new ApiConnections(await temporaryDirectory(t), fs, {
    isAsyncEncryptionAvailable: async () => assert.fail('Unexpected key access'),
  }, 'darwin');
  const address = 'http://192.168.0.2/v1';
  await fs.writeFile(store.file, JSON.stringify({ custom: { baseURL: address, encryptedKey: 'fixture' } }));
  await store.load();
  await assert.rejects(store.credentials('custom'), /confirm local HTTP/);
  await store.configure('custom', { removeKey: true });
  assert.equal(store.settings('custom').hasKey, false);
});

test('a geo-blocked Gemini API reports the network location, not a generic failure', async () => {
  const { apiError } = require('../src/providers/direct-client.cjs');
  const error = apiError(400, { error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } });
  assert.match(error.message, /network location/);
  assert.match(error.message, /VPN/);
  const unknown = apiError(502, { error: { message: 'Upstream unavailable' } });
  assert.equal(unknown.message, 'The API could not complete the request. Check the connection and try again.');
  assert.equal(unknown.status, 502);
  assert.equal(unknown.serverMessage, 'Upstream unavailable');
});
