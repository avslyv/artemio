const { ClaudeClient } = require('../src/providers/claude/client.cjs');
const { CodexClient } = require('../src/providers/codex/client.cjs');
const { loadCodexAccount } = require('../src/providers/codex/account.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

test('a busy Codex turn wins over a disconnected RPC and invalid requests release the slot', async () => {
  const client = new CodexClient(__dirname);
  client.busy = true;
  await assert.rejects(client.ask({}), /Wait for the current answer/);
  assert.equal(client.busy, true);
  client.busy = false;
  for (const rpc of [null, { closed: true }]) {
    client.rpc = rpc;
    await assert.rejects(client.ask({}), /Connect to Codex first/);
    assert.equal(client.busy, false);
  }
  client.rpc = { closed: false };
  client.thread = 'previous';
  await assert.rejects(client.ask({ text: '   ' }), /Add a message/);
  assert.equal(client.thread, 'previous');
  assert.equal(client.busy, false);
  await assert.rejects(client.ask({ text: 'x', existingCodexChat: true, threadId: 'invalid' }), /Enter a Codex chat ID/);
  assert.equal(client.thread, null);
  assert.equal(client.busy, false);
});

test('each Codex connection has independent settings and leaves the source configuration unchanged', async () => {
  const servers = { first: { enabled: true }, second: { enabled: false } };
  const rpc = {
    async request(method) {
      if (method === 'account/read') return { account: { type: 'fixture' } };
      if (method === 'config/read') return { config: { mcp_servers: servers } };
      if (method === 'model/list') return { data: [{ model: 'one', isDefault: true }] };
      assert.fail('Unexpected RPC method');
    },
  };
  const first = await loadCodexAccount(rpc, __dirname);
  first.threadConfig.mcp_servers.first.enabled = true;
  first.threadConfig.features.memories = true;
  const { threadConfig, defaultModel } = await loadCodexAccount(rpc, __dirname);
  assert.equal(defaultModel, 'one');
  assert.deepEqual(threadConfig.mcp_servers, { first: { enabled: false }, second: { enabled: false } });
  assert.deepEqual(servers, { first: { enabled: true }, second: { enabled: false } });
  for (const field of ['features', 'memories', 'skills']) {
    assert.ok(Object.values(threadConfig[field]).every(flag => flag === false));
  }
  assert.equal(threadConfig.project_doc_max_bytes, 0);
});

test('a missing Claude executable and invalid auth responses produce distinct errors', async () => {
  const missing = new ClaudeClient(__dirname, { command: path.join(__dirname, 'missing-claude-fixture'), env: {} });
  await assert.rejects(missing.connect(), /Claude Code is not installed/);
  assert.equal(missing.connected, false);
  for (const [status, body, expected] of [
    [0, 'not json', SyntaxError],
    [1, 'not json', /Could not check the Claude Code sign-in/],
    [1, '{"loggedIn":false}', { code: 'PROVIDER_SIGN_IN_REQUIRED' }],
  ]) {
    const source = `process.stdout.write(${JSON.stringify(body)}); process.exitCode = ${status};`;
    const client = new ClaudeClient(__dirname, { command: process.execPath, prefix: ['-e', source], env: {} });
    await assert.rejects(client.connect(), expected);
    assert.equal(client.connected, false);
  }
});
