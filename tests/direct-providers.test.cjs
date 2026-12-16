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
      assert.equal(body.model, 'vision');
      assert.deepEqual(body.messages.map(({ role }) => role), ['system', 'user', 'assistant', 'user']);
      const encoded = Buffer.from(event({ choices: [{ delta: { content: 'Привет' } }] }));
      const middle = encoded.indexOf(Buffer.from('П')) + 1;
      return sse(encoded.subarray(0, middle), encoded.subarray(middle), 'data: [DONE]\n\n');
    });
    assert.equal((await client.connect({ baseURL: address, apiKey: token })).models[0].model, 'vision');
    let answer = '';
    client.on('delta', delta => { answer += delta; });
    assert.deepEqual(await client.ask({ model: 'vision', text: 'Continue', instructions: 'Be brief.', history: [
      { role: 'user', text: 'Remember this.' }, { role: 'assistant', text: 'Ready.' },
    ] }), { interrupted: false });
    assert.equal(answer, 'Привет');
  }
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
