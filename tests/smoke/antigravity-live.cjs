const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AntigravityClient } = require('../../src/providers/antigravity/client.cjs');
const { antigravityHome, findAntigravity } = require('../../src/providers/antigravity/environment.cjs');
const { RpcProcess } = require('../../src/providers/rpc-process.cjs');

test('real Antigravity opens a saved CLI chat and answers with its original context', { timeout: 120_000 }, async t => {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-antigravity-live-')));
  const profile = antigravityHome();
  const original = new AntigravityClient(path.join(directory, 'origin'));
  const reopenCalls = [];
  const reopened = new AntigravityClient(path.join(directory, 'reopened'), (args, options) => {
    const rpc = new RpcProcess(findAntigravity(), args, options);
    const request = rpc.request.bind(rpc);
    rpc.request = (method, params, timeout) => {
      if (['session/load', 'session/resume', 'session/prompt'].includes(method)) reopenCalls.push({ method, id: params.sessionId });
      return request(method, params, timeout);
    };
    return rpc;
  });
  t.after(async () => {
    original.disconnect();
    reopened.disconnect();
    await fs.rm(directory, { recursive: true, force: true });
  });

  const marker = randomBytes(9).toString('hex');
  await original.connect(profile);
  const first = await original.ask({
    text: `This is an Artёmio integration test. Remember the exact marker ${marker} for the next turn. Respond with OK.`,
    signal: t.signal,
  });
  assert.ok(first.threadId, 'the first reply belongs to a saved CLI chat');
  original.disconnect();

  await reopened.connect(profile);
  const existing = await reopened.readThread(first.threadId);
  assert.equal(existing.id, first.threadId);
  assert.equal(await fs.realpath(existing.cwd), original.cwd);

  const second = await reopened.ask({
    threadId: existing.id, threadCwd: existing.cwd, existingAntigravityChat: true,
    text: 'What exact marker did I ask you to remember? Respond with just that marker.', signal: t.signal,
  });
  assert.equal(second.threadId, first.threadId);
  assert.ok(second.text.includes(marker), 'the original marker is available to the model after reopening the chat');
  assert.deepEqual(reopenCalls.map(call => call.id), [first.threadId, first.threadId]);
  assert.match(reopenCalls[0].method, /^session\/(load|resume)$/);
  assert.equal(reopenCalls[1].method, 'session/prompt');
});

test('real Antigravity continues an imported Desktop-format conversation after restarting Artёmio', { timeout: 120_000 }, async t => {
  const signedInProfile = antigravityHome();
  const profile = await fs.mkdtemp(path.join(signedInProfile, '.artemio-live-'));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'artemio-antigravity-live-'));
  const launches = [];
  function launch(defaultStore) {
    return (args, options) => {
      // Reuse the signed-in profile for authentication and scope all test data to the temporary subfolder.
      const storeIndex = args.indexOf('--app-data-dir');
      const store = storeIndex === -1 ? defaultStore : args[storeIndex + 1];
      const scoped = args.slice(0, storeIndex === -1 ? undefined : storeIndex);
      scoped[2] = signedInProfile;
      scoped.push('--app-data-dir', path.join(path.basename(profile), store));
      const rpc = new RpcProcess(findAntigravity(), scoped, { ...options, env: { ...options.env, AGY_HOME: signedInProfile } });
      launches.push(rpc);
      return rpc;
    };
  }
  const original = new AntigravityClient(path.join(directory, 'origin'), launch('author'));
  const importer = new AntigravityClient(path.join(directory, 'importer'), launch('receiver'));
  t.after(async () => {
    original.disconnect();
    importer.disconnect();
    await Promise.all(launches.filter(({ child }) => child.exitCode === null && child.signalCode === null)
      .map(({ child }) => once(child, 'close')));
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(profile, { recursive: true, force: true });
  });

  const marker = randomBytes(9).toString('hex');
  await original.connect(profile);
  const first = await original.ask({
    text: `This is an Artёmio import test. Remember the exact marker ${marker} for the next turn. Respond with OK.`, signal: t.signal,
  });
  const exited = once(launches[0].child, 'close');
  original.disconnect();
  await exited;
  const author = path.join(profile, 'author');
  const desktop = path.join(profile, 'antigravity');
  await fs.rename(author, desktop);
  const source = path.join(desktop, 'conversations', `${first.threadId}.db`);
  const originalBytes = await fs.readFile(source);
  const index = path.join(desktop, 'conversation_summaries.db');
  const originalIndex = await fs.readFile(index);

  await importer.connect(profile);
  const saved = (await importer.listThreads()).find(chat => chat.source === 'desktop');
  assert.ok(saved, 'the saved Desktop-format conversation is in the picker');
  const target = await importer.readThread(saved.id);
  await importer.connect(profile);
  const reply = await importer.ask({
    threadId: target.id, threadCwd: target.cwd, existingAntigravityChat: true,
    text: 'What exact marker did I ask you to remember? Respond with just that marker.', signal: t.signal,
  });
  assert.equal(reply.threadId, target.id);
  assert.ok(reply.text.includes(marker), 'the model used the original context after reconnecting');
  assert.deepEqual(await fs.readFile(source), originalBytes);
  assert.deepEqual(await fs.readFile(index), originalIndex);
});
