const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { CodexClient } = require('../src/providers/codex/client.cjs');
const { ProviderClient } = require('../src/providers/index.cjs');
const { runCommand } = require('../src/main/cli-commands.cjs');
const scenario = require('./helpers/app-scenario.cjs');

const ordinary = {
  model: 'gpt-6-sol', isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: 'high' }], serviceTiers: [{ id: 'priority' }],
};
const luna = { model: 'gpt-6-luna', displayName: 'GPT-6-Luna' };
const reserve = {
  model: 'gpt-reserve', hidden: true, displayName: 'GPT-Reserve', defaultReasoningEffort: 'medium',
  supportedReasoningEfforts: [{ reasoningEffort: 'medium' }],
};
const available = { ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: 12 } } };
const limited = {
  ordinaryUsageAllowed: false,
  rateLimits: { primary: { usedPercent: 100 } },
  rateLimitsByLimitId: { 'gpt-reserve': { normalModelSlug: luna.model, primary: { usedPercent: 1 } } },
  rateLimitUpsell: { banner_type: 'luna_reserve' },
};

function codexServer() {
  return Object.assign(new EventEmitter(), {
    models: [ordinary, luna, reserve, { model: 'codex-auto-review', hidden: true }],
    usage: available,
    async request(method, params) {
      if (method === 'account/read') return { account: { type: 'chatgpt' } };
      if (method === 'config/read') return { config: {} };
      if (method === 'model/list') return { data: this.models.filter(m => !m.hidden || params.includeHidden) };
      if (method === 'account/rateLimits/read') return params.supportsLunaReserve ? this.usage : available;
      assert.fail(method);
    },
  });
}

test('Codex offers only Luna Reserve when the account switches to its reserve quota', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const client = new CodexClient(__dirname);
  const { models } = await client.configure(rpc, __dirname);
  assert.deepEqual(models.map(m => [m.model, m.displayName, m.hidden]), [['gpt-reserve', 'Luna Reserve', false]]);
});

test('a CLI that directly advertises only Reserve still has a usable picker without limit metadata', async () => {
  const rpc = codexServer();
  rpc.models = [{ ...reserve, hidden: false }];
  rpc.usage = null;
  const app = await connectedApp(rpc);
  assert.deepEqual(app.snapshot().models.map(m => m.displayName), ['Luna Reserve']);
  assert.equal(app.snapshot().selectedModel, 'gpt-reserve');
});

test('a failed catalog refresh still applies fresh quotas to the last complete list', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  rpc.usage = limited;
  const read = rpc.request.bind(rpc);
  rpc.request = async (method, params) => {
    if (method === 'model/list') throw new Error('Catalog unavailable');
    return read(method, params);
  };
  const limits = await app.action('usage-limits');
  assert.equal(app.snapshot().selectedModel, 'gpt-reserve');
  assert.equal(limits.find(limit => !limit.name).usedPercent, 100);
});

test('switching Codex profiles discards a late Reserve response', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  const pending = Promise.withResolvers();
  rpc.usage = pending.promise;
  const reading = app.action('usage-limits');
  const second = codexServer();
  const client = new CodexClient(__dirname);
  app.codex.connect = () => client.configure(second, __dirname);
  await app.application.providers.connect({ home: '/second' });
  pending.resolve(limited);
  assert.equal((await reading).length, 0);
  assert.equal(app.snapshot().selectedModel, ordinary.model);
});

test('a custom Codex backend is independent of the ChatGPT model quota', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const read = rpc.request.bind(rpc);
  rpc.request = async (method, params) => method === 'config/read' ? { config: { model_provider: 'custom' } }
    : read(method, params);
  const app = await connectedApp(rpc);
  app.codex.readUsageLimits = async () => [{ usedPercent: 100 }];
  assert.deepEqual(await app.action('usage-limits'), [{ usedPercent: 100 }]);
  assert.deepEqual(app.snapshot().models.map(m => m.model), [ordinary.model, luna.model]);
});

test('Codex honors explicit fallback IDs and does not infer a restriction from percentages alone', async () => {
  const rpc = codexServer();
  rpc.models.push({ model: 'gpt-5.6-luna' });
  rpc.usage = { ...available, rateLimits: { primary: { usedPercent: 100 } } };
  const app = await connectedApp(rpc);
  assert.deepEqual(app.snapshot().models.map(m => m.model), [ordinary.model, luna.model, 'gpt-5.6-luna']);
  rpc.usage = {
    ordinaryUsageAllowed: false,
    rateLimitUpsell: { blocked_model_slug: ordinary.model, fallback_model_slugs: [luna.model, 'unknown'] },
  };
  await app.action('usage-limits');
  assert.deepEqual(app.snapshot().models.map(m => m.model), [luna.model]);
  rpc.usage = { ordinaryUsageAllowed: false, rateLimits: { credits: { hasCredits: true } } };
  await app.action('usage-limits');
  assert.equal(app.snapshot().selectedModel, ordinary.model);
});

async function connectedApp(rpc, options) {
  const app = scenario(options);
  const client = new CodexClient(__dirname);
  client.rpc = rpc;
  client.watch(rpc);
  const provider = new ProviderClient(__dirname, { codex: client });
  provider.on('modelsChanged', () => app.codex.emit('modelsChanged'));
  app.codex.connect = () => client.configure(rpc, __dirname);
  app.codex.refreshCodexModels = () => provider.refreshCodexModels();
  await app.application.providers.connect({ home: __dirname });
  return app;
}

test('a live limits read switches the picker and requests, then restores the preferred model and speed', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  await app.action('answer-model', { model: ordinary.model, effort: 'high', serviceTier: 'priority' });
  rpc.usage = limited;
  await app.action('usage-limits');
  assert.deepEqual(app.snapshot().models.map(m => m.model), ['gpt-reserve']);
  await assert.rejects(app.action('answer-model', { model: ordinary.model }), /unavailable/);
  const sent = await app.send('Continue');
  assert.deepEqual([sent.model, sent.effort, sent.serviceTier], ['gpt-reserve', 'medium', 'default']);
  app.complete();
  rpc.usage = available;
  await app.action('usage-limits');
  const state = app.snapshot();
  assert.deepEqual(state.models.map(m => m.model), [ordinary.model, luna.model]);
  assert.deepEqual([state.selectedModel, state.selectedEffort, state.selectedServiceTier], [ordinary.model, 'high', 'priority']);
});

test('Codex notifications outside a turn refresh availability and sparse reads cannot undo Reserve', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  async function notify(usage) {
    rpc.usage = usage;
    rpc.emit('notification', { method: 'account/rateLimits/updated', params: { rateLimits: usage.rateLimits } });
    await nextTurn();
    return app.snapshot().selectedModel;
  }
  assert.equal(await notify(limited), 'gpt-reserve');
  assert.equal(await notify({ rateLimits: { primary: { usedPercent: 0 } }, ordinaryUsageAllowed: null }), 'gpt-reserve');
  assert.equal(await notify(available), ordinary.model);
});

test('changing Reserve options does not overwrite the preferred model in a saved chat', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const app = await connectedApp(rpc);
  app.chat().codexTarget = { id: 'existing', home: __dirname, model: ordinary.model };
  app.chat().codexModelSettings = { selectedModel: luna.model, selectedEffort: 'low', selectedServiceTier: 'default' };
  await app.action('answer-model', { effort: 'medium' });
  assert.equal(app.snapshot().selectedModel, 'gpt-reserve');
  rpc.usage = available;
  await app.action('usage-limits');
  assert.equal(app.snapshot().selectedModel, luna.model);
  assert.equal(app.snapshot().selectedEffort, 'low');
});

test('a linked thread leaves the sticky Reserve override when ordinary usage returns', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const client = new CodexClient(__dirname);
  client.rpc = rpc;
  client.watch(rpc);
  await client.configure(rpc, __dirname);
  const threadId = '019ac17c-1234-7000-8000-0123456789ab';
  const turns = [];
  const read = rpc.request.bind(rpc);
  rpc.request = async (method, params) => {
    if (method === 'thread/resume') return {
      thread: { id: threadId }, model: ordinary.model, reasoningEffort: 'high', serviceTier: 'priority',
    };
    if (method !== 'turn/start') return read(method, params);
    turns.push([params.model, params.effort, params.serviceTier]);
    return { turn: { id: 'turn' } };
  };
  const request = { threadId, existingCodexChat: true, text: 'Question' };
  await client.ask({ ...request, model: 'gpt-reserve', effort: 'medium' });
  rpc.emit('notification', { method: 'turn/completed', params: { threadId, turn: { id: 'turn', status: 'completed' } } });
  rpc.usage = available;
  await client.refreshModels();
  await client.ask(request);
  assert.deepEqual(turns, [['gpt-reserve', 'medium', 'default'], [ordinary.model, 'high', 'priority']]);
});

test('exhausting both quotas never sends a request using an unavailable default', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const app = await connectedApp(rpc);
  rpc.usage = { ordinaryUsageAllowed: false, rateLimits: { rateLimitReachedType: 'rate_limit_reached' } };
  await app.action('usage-limits');
  assert.deepEqual(app.snapshot().models, []);
  await assert.rejects(app.send('Wait for a reset'), /unavailable/);
  assert.equal(app.calls.length, 0);
});

test('a send waits for the account update already in flight and uses the new model', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  const pending = Promise.withResolvers();
  rpc.usage = pending.promise;
  rpc.emit('notification', { method: 'account/rateLimits/updated', params: { rateLimits: limited.rateLimits } });
  const request = app.send('Continue');
  pending.resolve(limited);
  assert.equal((await request).model, 'gpt-reserve');
  app.complete();
});

test('a new quota notification during an older read wins without reconnecting', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  const pending = Promise.withResolvers();
  rpc.usage = pending.promise;
  const reading = app.action('usage-limits');
  rpc.usage = limited;
  rpc.emit('notification', { method: 'account/rateLimits/updated', params: { rateLimits: limited.rateLimits } });
  pending.resolve(available);
  await reading;
  await nextTurn();
  assert.equal(app.snapshot().selectedModel, 'gpt-reserve');
});

test('returning to the dashboard refreshes an idle account after the quota resets', async () => {
  const rpc = codexServer();
  rpc.usage = limited;
  const app = await connectedApp(rpc);
  rpc.usage = available;
  app.application.providers.refreshOnDashboardFocus();
  await nextTurn();
  assert.equal(app.snapshot().selectedModel, ordinary.model);
});

test('a quota rejection refreshes the next turn without resending the rejected prompt', async () => {
  const rpc = codexServer();
  const app = await connectedApp(rpc);
  await app.send('First question');
  rpc.usage = limited;
  app.codex.emit('completed', { status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded' } });
  await nextTurn();
  assert.equal(app.calls.length, 1);
  assert.equal(app.snapshot().selectedModel, 'gpt-reserve');
});

test('opening the model menu or CLI list picks up catalog changes for a linked chat', async () => {
  const rpc = codexServer();
  let menu;
  const app = await connectedApp(rpc, { menu: {
    buildFromTemplate(items) { menu = items; return { popup() {} }; },
  } });
  app.chat().codexTarget = { id: 'existing', home: __dirname, model: ordinary.model };
  rpc.models = [luna, reserve, { model: 'disabled', disabled: true }];
  await app.action('choose-model');
  assert.deepEqual(Array.from(menu.filter(item => item.type === 'radio'), item => [item.label, item.checked]),
    [['GPT-6-Luna', true]]);
  assert.equal((await app.send('Continue')).model, luna.model);
  app.complete();
  rpc.models = [ordinary, luna, reserve];
  assert.deepEqual(await runCommand(app.application, ['models']), [
    { id: ordinary.model, title: ordinary.model, active: true },
    { id: luna.model, title: 'GPT-6-Luna', active: false },
  ]);
  assert.equal(app.snapshot().selectedModel, '');
});
