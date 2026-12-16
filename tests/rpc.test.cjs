const { RpcProcess } = require('../src/providers/codex/client.cjs');
const { once } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');

function openTransport(t) {
  const file = require.resolve('./fixtures/rpc.cjs');
  const connection = new RpcProcess(process.execPath, [file]);
  t.after(() => connection.close());
  return connection;
}

test('The RPC reader separates progress events from a split Unicode reply', async t => {
  const transport = openTransport(t);
  const payload = { text: 'Bonjour, 世界' };
  const [[message], reply] = await Promise.all([
    once(transport, 'notification'),
    transport.request('echo', payload),
  ]);
  assert.equal(message.method, 'progress');
  assert.deepEqual(reply, payload);
  assert.equal(transport.pending.size, 0);
});

for (const [description, command, deadline, reason] of [
  ['A rejected RPC leaves the channel usable for the next echo', 'fail', undefined, /Deliberate failure/],
  ['A timed out call releases its slot without disconnecting the reader', 'hang', 40, /timed out/],
]) {
  test(description, async t => {
    const transport = openTransport(t);
    await assert.rejects(transport.request(command, {}, deadline), reason);
    assert.equal(transport.pending.size, 0);
    const next = { after: command };
    assert.deepEqual(await transport.request('echo', next), next);
  });
}

test('Server termination clears outstanding calls and disconnects the transport', async t => {
  const transport = openTransport(t);
  const requests = ['hang', 'exit'].map(method => transport.request(method));
  await Promise.all(requests.map(request => assert.rejects(request, /stopped/)));
  assert.equal(transport.pending.size, 0);
  await assert.rejects(() => transport.request('echo'), /disconnected/);
});

test('waiting for user review does not block incoming RPC frames', async t => {
  const rpc = openTransport(t);
  const decision = Promise.withResolvers();
  rpc.replyToRequest = () => decision.promise;
  const pending = rpc.request('review', {}, 3000);
  assert.deepEqual(await rpc.request('echo', { progress: 1 }), { progress: 1 });
  decision.resolve({ result: { decision: 'decline' } });
  assert.deepEqual(await pending, { decision: 'decline' });
});
