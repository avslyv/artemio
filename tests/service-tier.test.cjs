const { CodexClient } = require('../src/providers/codex/client.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('The Codex tier reaches thread creation, resume and subsequent turns', async () => {
  const client = new CodexClient('/tmp');
  const trace = [];
  client.rpc = {
    async request(method, { threadId, serviceTier }) {
      trace.push([method, serviceTier]);
      if (method === 'turn/start') return { turn: { id: 'turn' } };
      return { thread: { id: threadId || 'fresh' } };
    },
  };
  for (const [text, serviceTier, threadId] of [
    ['first', 'priority'], ['second', 'default', 'fresh'], ['third', 'priority', 'other'],
  ]) {
    await client.ask({ model: 'fixture', text, serviceTier, threadId });
    client.busy = false;
  }
  assert.deepEqual(trace, [
    ['thread/start', 'priority'], ['turn/start', 'priority'],
    ['turn/start', 'default'],
    ['thread/resume', 'priority'], ['thread/inject_items', undefined], ['turn/start', 'priority'],
  ]);
});

test('Codex loads every page, including models hidden by its default picker', async () => {
  const client = new CodexClient('/tmp');
  const requests = [];
  client.rpc = {request: async (method, params) => {
    assert.equal(method, 'model/list');
    requests.push(params);
    return params.cursor
      ? { data: [{model:'older',hidden:true}], nextCursor:null }
      : { data: [{model:'default',isDefault:true}], nextCursor:'page-2' };
  }};
  assert.deepEqual((await client.listModels()).map(m=>m.model), ['default','older']);
  assert.deepEqual(requests.map(p=>[p.cursor,p.includeHidden]), [[null,true],['page-2',true]]);
});
