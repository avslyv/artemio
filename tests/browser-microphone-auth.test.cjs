const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { setImmediate } = require('node:timers/promises');
const vm = require('node:vm');
const { clientIdentity, serverIdentity, nonce } = require('../src/speech/browser-microphone-auth.cjs');

const browser = 'com.google.Chrome';

test('microphone proofs are bound to both fresh challenges, the browser and the live application', () => {
  const app = serverIdentity();
  const client = clientIdentity(app.configuration, browser);
  const challenge = nonce();
  const hello = client.hello(challenge);
  const signature = app.authenticate(challenge, hello);
  assert.equal(client.accepts(signature), true);
  assert.equal(app.authenticate(nonce(), hello), null);
  assert.equal(app.authenticate(challenge, { ...hello, browser: 'org.chromium.Chromium' }), null);
  assert.equal(app.authenticate(challenge, { ...hello, proof: nonce() }), null);
  assert.equal(app.authenticate(challenge, { ...hello, proof: 'short' }), null);
  assert.equal(client.hello(challenge), null);
  const next = clientIdentity(app.configuration, browser);
  next.hello(challenge);
  assert.equal(next.accepts(signature), false);
  assert.equal(clientIdentity({ token: nonce() }, browser), null);
  assert.equal(clientIdentity({ ...app.configuration, publicKey: 'invalid' }, browser), null);
});

// Run the actual standalone host with in-memory streams. No browser, device or network is used.
async function bridge(configuration) {
  const file = require.resolve('../src/speech/browser-microphone-host.cjs');
  const nativeRequire = createRequire(file);
  const sent = [], delivered = [];
  const socket = Object.assign(new EventEmitter(), {
    writable: true, write(line) { sent.push(JSON.parse(line)); },
    destroy() { this.destroyed = true; this.writable = false; this.emit('close'); },
  });
  const origin = 'chrome-extension://fixture/';
  const stdin = new EventEmitter();
  const stdout = Object.assign(new EventEmitter(), { write(bytes) { delivered.push(JSON.parse(bytes.subarray(4))); } });
  const modules = {
    'node:fs/promises': { readFile: async () => JSON.stringify(configuration) },
    'node:net': { createConnection: () => socket },
  };
  vm.runInNewContext(readFileSync(file, 'utf8'), {
    Buffer, require: name => modules[name] || nativeRequire(name),
    process: { argv: ['node', file, 'endpoint', browser, origin, origin], stdin, stdout },
    setTimeout() {}, clearTimeout() {}, setInterval: () => ({ unref() {} }),
  });
  await setImmediate();
  socket.emit('connect');
  return {
    socket, sent, delivered,
    receive(text) { socket.emit('data', Buffer.from(text)); },
    input() {
      const body = Buffer.from('{"type":"ready","enabled":true}');
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      stdin.emit('data', Buffer.concat([header, body]));
    },
  };
}

test('the native host drops unauthenticated commands and never sends the saved secret to a reused port', async () => {
  const app = serverIdentity();
  const configuration = { ...app.configuration, port: 23456 };
  for (const invalid of ['{"type":"connected"}\n{"type":"start","id":"one"}\n', '{"type":"start"}\n', 'null\n', '{\n', 'x'.repeat(1025)]) {
    const host = await bridge(configuration);
    host.receive(invalid);
    assert.ok(host.socket.destroyed);
    assert.deepEqual(host.delivered, []);
    assert.deepEqual(host.sent, []);
  }
  const host = await bridge(configuration);
  const challenge = nonce();
  host.receive(JSON.stringify({ type: 'challenge', challenge }) + '\n');
  host.input();
  assert.equal(host.sent.length, 1);
  assert.equal(host.sent[0].type, 'hello');
  assert.ok(!JSON.stringify(host.sent).includes(configuration.clientSecret));
  const other = serverIdentity();
  const signature = other.authenticate(challenge, clientIdentity(other.configuration, browser).hello(challenge));
  host.receive(JSON.stringify({ type: 'connected', signature }) + '\n');
  assert.ok(host.socket.destroyed);
  assert.deepEqual(host.delivered, []);
});

test('host verifies a split handshake and stops forwarding browser input immediately on disconnect', async () => {
  const app = serverIdentity();
  const host = await bridge({ ...app.configuration, port: 23456 });
  const challenge = nonce();
  const frame = JSON.stringify({ type: 'challenge', challenge }) + '\n';
  host.receive(frame.slice(0, 20));
  host.receive(frame.slice(20));
  const signature = app.authenticate(challenge, host.sent[0]);
  host.receive(JSON.stringify({ type: 'connected', signature }) + '\n{"type":"start","id":"one"}\n');
  host.input();
  host.socket.destroy();
  host.input();
  assert.deepEqual(host.delivered, [{ type: 'connected' }, { type: 'start', id: 'one' }, { type: 'offline' }]);
  assert.deepEqual(host.sent.slice(1), [{ type: 'ready', enabled: true }]);
});
