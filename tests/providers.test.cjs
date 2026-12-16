const { ClaudeClient, claudeProfileEnv, configuredClaudeHome } = require('../src/providers/claude/client.cjs');
const { routeState, routeRequest, ProviderClient } = require('../src/providers/index.cjs');
const scenario = require('./helpers/app-scenario.cjs');
const { test } = require('node:test');
const { once, EventEmitter } = require('node:events');
const { strict: assert } = require('node:assert');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const fs = require('node:fs/promises');

async function workspace(t) {
  const folder = await fs.mkdtemp(join(tmpdir(), 'artemio-claude-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  return folder;
}

async function fixture(t, overrides) {
  const cwd = await workspace(t);
  const client = new ClaudeClient(cwd, {
    command: process.execPath,
    prefix: [require.resolve('./fixtures/claude.cjs')],
    env: { ...process.env, ...overrides },
  });
  t.after(() => client.disconnect());
  return { client, cwd };
}

async function openClaude(t, overrides) {
  const { client } = await fixture(t, overrides);
  const catalog = await client.connect();
  return { client, ...catalog };
}

async function turn(client, options) {
  const chunks = [];
  const notices = [];
  const collectText = value => chunks.push(value);
  const collectNotice = value => notices.push(value);
  const controller = new AbortController();
  const finished = once(client, 'completed', { signal: controller.signal });
  client.on('delta', collectText);
  client.on('notice', collectNotice);
  try {
    const [[result]] = await Promise.all([finished, client.ask(options)]);
    return { result, notices, text: chunks.join('') };
  } finally {
    controller.abort();
    client.off('delta', collectText);
    client.off('notice', collectNotice);
  }
}

async function answer(client, options) {
  const { text, result } = await turn(client, options);
  assert.equal(result.status, 'completed', result.error?.message);
  return JSON.parse(text);
}

test('resuming a Claude conversation updates its instructions and retains the measured context budget', async t => {
  const { client, auth, models } = await openClaude(t);
  assert.equal(auth, 'claude.ai');
  assert.ok(models.some(entry => entry.model === 'sonnet'));
  const initial = { model: 'sonnet', instructions: 'Describe the layout' };
  assert.equal(client.contextBudget(initial).window, 200_000);

  const screenshot = join(client.cwd, 'layout.png');
  await fs.writeFile(screenshot, Buffer.from([137, 80, 78, 71]));
  const first = await answer(client, {
    ...initial, images: [screenshot, screenshot], text: 'Compare the two screens',
  });
  assert.equal(first.imageCount, 2);
  assert.equal(first.instructions, initial.instructions);
  const threadId = client.thread;
  assert.ok(threadId);
  assert.deepEqual(client.contextBudget({ threadId, ...initial }), {
    instructionsIncluded: true, usedTokens: 950, window: 125_000,
  });

  const followup = { threadId, smart: true, model: 'opus', instructions: 'Verify the contrast' };
  const { model, instructions, tools, resumed, snapshot } = await answer(client, {
    ...followup, text: 'Check the toolbar',
  });
  assert.equal(client.thread, threadId);
  assert.deepEqual({ model, instructions, tools, resumed, snapshot }, {
    model: followup.model, instructions: followup.instructions, tools: 'WebSearch,WebFetch', resumed: true, snapshot: 'off',
  });

  const imageOnly = await answer(client, { images: [screenshot], model: 'haiku' });
  assert.equal(imageOnly.prompt, '');
  assert.equal(imageOnly.ephemeral, false);
  const notes = await answer(client, { ephemeral: true, text: 'Summarize the review' });
  assert.equal(notes.ephemeral, true);
  assert.equal(notes.resumed, false);
});

test('Claude rejects a signed-out profile before creating a conversation', async t => {
  const { client } = await fixture(t, { CLAUDE_FIXTURE_LOGGED_OUT: '1' });
  await assert.rejects(client.connect(), { code: 'PROVIDER_SIGN_IN_REQUIRED', message: /Sign in to Claude/ });
  assert.equal(client.connected, false);
});

test('model, authentication and transport failures release Claude for another turn', async t => {
  const { client } = await openClaude(t);
  const errors = new Map([
    ['fail', /model unavailable/],
    ['logged out', /Sign in to Claude/],
    ['exit', /transport failure/],
  ]);
  for (const [text, expected] of errors) {
    const { result, text: output } = await turn(client, { text });
    assert.deepEqual({ status: result.status, output, busy: client.busy }, {
      status: 'failed', output: '', busy: false,
    }, text);
    assert.match(result.error.message, expected);
  }
  const recovered = await answer(client, { text: 'Try again' });
  assert.equal(recovered.prompt, 'Try again');
});

test('mixed Claude events produce one paragraph per visible text block', async t => {
  const { client } = await openClaude(t);
  const reply = await turn(client, { text: 'search' });
  assert.deepEqual(reply.text.split('\n\n'), ['Searching.', 'Found it.', 'Unstreamed.']);
  assert.deepEqual(reply.result, { status: 'completed' });
  assert.deepEqual(reply.notices, []);
});

test('launching Artёmio from Claude Code still starts a standalone CLI process', async t => {
  const { client } = await openClaude(t, { CLAUDECODE: '1' });
  const reply = await answer(client, { text: 'Check the process environment' });
  assert.equal(reply.nested, false);
});

test('Claude loads model capabilities from the CLI and reports the model used for the turn', async t => {
  const { client, models } = await openClaude(t);
  const byId = new Map(models.map(entry => [entry.model, entry]));
  assert.deepEqual([...byId.keys()], ['default', 'sonnet', 'opus', 'fable', 'haiku']);
  assert.equal(byId.size, models.length);
  assert.equal(models.find(entry => entry.isDefault).model, 'default');
  const efforts = id => byId.get(id).supportedReasoningEfforts.map(item => item.reasoningEffort);
  assert.deepEqual(efforts('sonnet'), ['default', 'low', 'high', 'max']);
  assert.deepEqual(efforts('haiku'), []);
  assert.deepEqual(models.flatMap(item => item.serviceTiers.length ? [item.model] : []), ['opus', 'fable']);
  const resolved = once(client, 'model');
  const standard = await answer(client, { model: 'haiku', text: 'Hi', effort: 'default' });
  assert.equal(standard.fast, false);
  assert.equal(standard.effort, undefined);
  assert.deepEqual(await resolved, ['claude-haiku-9-9']);
});

for (const available of [true, false]) {
  const outcome = available ? 'runs without a warning' : 'explains the switch to standard speed';
  test(`an Opus Fast request ${outcome}`, async t => {
    const { client } = await openClaude(t, { CLAUDE_FIXTURE_FAST_OFF: available ? '' : '1' });
    const fast = await turn(client, { text: 'Check response speed', serviceTier: 'fast', model: 'opus' });
    assert.equal(fast.result.status, 'completed');
    assert.equal(JSON.parse(fast.text).fast, true);
    assert.equal(fast.notices.length, available ? 0 : 1);
    if (!available) assert.match(fast.notices[0], /standard speed.*extra usage/);
  });
}

test('Claude reads only the selected profile and resumes an existing chat from its original directory', async t => {
  const {client, cwd} = await fixture(t, { CLAUDE_FIXTURE_VERSION: '2.1.173' });
  const project = await workspace(t);
  const id = '019ac17c-1234-7000-8000-0123456789ab';
  const sessions = join(cwd, 'projects', project.replace(/[^a-z0-9]/gi, '-'));
  await fs.mkdir(sessions, { recursive:true });
  await fs.writeFile(join(sessions, `${id}.jsonl`), JSON.stringify({
    type:'user', uuid:id, sessionId:id, cwd:project, timestamp:new Date().toISOString(),
    message:{ role:'user', content:'Existing chat' },
  }) + '\n');
  await client.connect(cwd);
  const target = await client.readThread(id);
  assert.deepEqual(await client.listThreads(), [target]);
  assert.equal(target.cwd, project);
  const reply = await answer(client, {
    threadId: id, threadCwd: target.cwd, existingClaudeChat: true,
    text: 'Continue', instructions: 'Private', smart: true,
  });
  assert.equal(reply.resumed, true);
  assert.equal(reply.cwd, await fs.realpath(project));
  assert.equal(reply.model, undefined);
  assert.equal(reply.effort, undefined);
  assert.equal(reply.instructions, undefined);
  assert.equal(reply.snapshot, undefined);
  assert.equal(reply.tools, '');
  await client.connect(join(cwd, 'other'));
  assert.deepEqual(await client.listThreads(), []);
  await assert.rejects(client.readThread(id), /chat is unavailable/);
});
test('Claude profile overrides isolate inherited credentials and keep the default Keychain lookup', () => {
  const env = { ANTHROPIC_API_KEY:'fake-global-key', CLAUDE_CODE_OAUTH_TOKEN:'fake-global-token' };
  assert.deepEqual(claudeProfileEnv(configuredClaudeHome(env),env),env);
  assert.deepEqual(claudeProfileEnv('/other-profile',env),{ CLAUDE_CONFIG_DIR:'/other-profile' });
});

test('interrupting a live Claude process frees the same client for a successful follow-up', async t => {
  const { client } = await openClaude(t);
  const thread = once(client, 'thread');
  const pending = turn(client, { text: 'hang' });
  await thread;
  assert.ok(client.busy);
  await client.interrupt();
  const stopped = await pending;
  assert.equal(stopped.result.status, 'interrupted');
  assert.ok(!client.busy);
  const resumed = await answer(client, { text: 'Resume after cancellation' });
  assert.equal(resumed.prompt, 'Resume after cancellation');
});

test('Claude validates files and the encoded byte limit before spawning the CLI', async t => {
  const { client } = await openClaude(t);
  const cases = [
    { request: { images: [join(client.cwd, 'absent.png')] }, error: /ENOENT/ },
    { request: { text: 'я'.repeat(5 * 1024 * 1024) }, error: /10 MB/ },
  ];
  for (const { request, error } of cases) {
    await assert.rejects(client.ask(request), error);
    assert.deepEqual({ running: client.children.size, busy: client.busy }, { running: 0, busy: false });
  }
});

test('the router delivers events and requests only for the selected provider across reconnects', async t => {
  const codex = new EventEmitter();
  const claude = new EventEmitter();
  codex.ask = t.mock.fn();
  claude.ask = t.mock.fn(async request => request);
  claude.connect = async () => ({ models: ['sonnet'] });
  const router = new ProviderClient(__dirname, { claude, codex });
  const output = [];
  router.on('delta', value => output.push(value));
  for (const round of [1, 2]) {
    await router.connect('claude');
    claude.emit('delta', round);
    codex.emit('delta', 'delayed response');
  }
  assert.deepEqual(output, [1, 2]);
  const question = { text: 'Which provider is active?' };
  assert.deepEqual(await router.ask(question), question);
  assert.equal(claude.ask.mock.callCount(), 1);
  claude.connect = async () => { throw new Error('Connection offline'); };
  await assert.rejects(router.connect('invalid-provider'), /Unknown/);
  assert.equal(router.provider, 'claude');
  await assert.rejects(router.connect('claude'), /offline/);
  assert.equal(router.provider, 'claude');
  assert.equal(codex.ask.mock.callCount(), 0);
});

test('image references follow the history cursor of each provider in a shared chat', () => {
  const chart = { path: '/chart.png' };
  const table = { path: '/table.png' };
  const session = {
    threadId: 'original-analysis',
    messages: [
      { role: 'user', images: [chart], prompt: 'Review the chart' },
      { role: 'assistant', text: 'The line goes up' },
    ],
  };
  const input = { prompt: 'Compare against the table', images: [table], historyEnd: 2 };
  const handoff = routeRequest(session, 'claude', input);
  assert.equal(handoff.threadId, null);
  assert.deepEqual(handoff.images, [chart.path, table.path]);
  assert.match(handoff.text, /Review the chart/);
  assert.ok(handoff.text.endsWith(input.prompt));
  assert.deepEqual(routeRequest(session, 'codex', input), {
    threadId: session.threadId, text: input.prompt, images: [table.path],
  });

  session.messages.push(
    { role: 'user', prompt: input.prompt, images: input.images },
    { role: 'assistant', text: 'Both series increased' },
  );
  const checkpoint = { threadId: 'comparison', through: session.messages.length };
  Object.assign(routeState(session, 'claude'), checkpoint);
  const next = routeRequest(session, 'codex', { prompt: 'Calculate the difference', images: [] });
  assert.match(next.text, /Both series increased/);
  assert.doesNotMatch(next.text, /Review the chart/);
  assert.deepEqual(next.images, [table.path]);
  assert.equal(next.threadId, session.threadId);
  assert.deepEqual(routeState(session, 'claude'), checkpoint);
});

function providerScenario() {
  const app = scenario();
  const models = {
    codex: [{ model: 'fixture', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }],
    claude: [{ model: 'sonnet', isDefault: true }],
  };
  app.codex.connect = async provider => ({ models: models[provider] });
  return app;
}

test('changing the answer model provider keeps unsent work, recording and per-provider effort', async () => {
  const { action, chat, run } = providerScenario();
  const draft = 'Review this diagram';
  Object.assign(chat(), { draft, attachments: [{ id: 'preview-image' }] });
  await action('answer-model', { effort: 'high' });
  run('listening = true');
  await action('provider', 'claude');
  const switched = run('snapshot()');
  assert.equal(switched.selectedProvider, 'claude');
  assert.equal(switched.selectedModel, 'sonnet');
  assert.ok(switched.listening);
  assert.equal(chat().draft, draft);
  assert.deepEqual(chat().attachments, [{ id: 'preview-image' }]);

  run('busy = true');
  await assert.rejects(action('provider', 'codex'), /Wait/);
  assert.equal(run('snapshot().selectedProvider'), 'claude');
  run('busy = false');
  await action('provider', 'codex');
  const restored = run('snapshot()');
  assert.equal(restored.selectedModel, 'fixture');
  assert.equal(restored.selectedEffort, 'high');
  assert.equal(run('providerSelections.codex.selectedModel'), restored.selectedModel);
});

test('a round trip through Claude brings its answer back into the original Codex thread', async () => {
  const { action, chat, send, complete } = providerScenario();
  await send({ text: 'We have twelve seats' });
  complete({ thread: 'planning', text: 'Twelve seats are reserved' });
  await action('provider', 'claude');
  const first = await send({ text: 'Reserve three more' });
  assert.match(first.text, /twelve seats/i);
  assert.equal(first.threadId, null);
  complete({ thread: 'booking', text: 'Fifteen seats in total' });
  assert.equal(chat().threadId, 'planning');
  assert.equal(chat().providerState.claude.threadId, 'booking');

  await action('provider', 'codex');
  const resumed = await send({ text: 'Split them into three groups' });
  assert.match(resumed.text, /Fifteen seats in total/);
  assert.equal(resumed.threadId, 'planning');
  assert.equal(chat().messages.at(-1).provider, 'codex');
  complete({ text: 'Five per group' });
});

test('linked Claude chats reopen with their original profile and keep model overrides scoped to the chat', async t => {
  const home = await workspace(t);
  const other = await workspace(t);
  const { action, chat, codex, complete, send, run } = scenario();
  const target = {
    id: '019ac17c-1234-7000-8000-0123456789ab', title: 'Existing Claude chat', cwd: '/original-project',
  };
  const connections = [];
  codex.connect = async (provider, profile) => {
    if (provider === 'claude') connections.push(profile);
    return { models: [{ model: 'sonnet', isDefault: true }, { model: 'opus', defaultReasoningEffort: 'high' }] };
  };
  codex.readClaudeThread = async id => {
    assert.equal(id, target.id);
    return target;
  };

  await action('claude-profile', home);
  await action('provider', 'claude');
  await action('use-claude-chat', target.id);
  const linkedId = chat().id;
  await action('answer-model', { model: 'opus' });
  run("preferences.smart=true; contextItems=[{name:'Private notes',text:'Sensitive',enabled:true}]");
  const request = await send({ text: 'Continue' });
  assert.equal(request.threadId, target.id);
  assert.equal(request.threadCwd, target.cwd);
  assert.equal(request.existingClaudeChat, true);
  assert.equal(request.model, 'opus');
  assert.equal(request.smart, false);
  assert.doesNotMatch(request.text, /Sensitive/);
  complete();

  await action('claude-profile', other);
  assert.notEqual(chat().id, linkedId);
  assert.equal(run('snapshot().selectedModel'), 'sonnet');
  await action('provider', 'codex');
  await action('session', linkedId);
  assert.deepEqual(connections, await Promise.all([home, other, home].map(folder => fs.realpath(folder))));
  assert.equal(run('snapshot().selectedModel'), 'opus');
});
