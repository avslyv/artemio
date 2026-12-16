const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');
const { AntigravityClient } = require('../src/providers/antigravity/client.cjs');
const { RpcProcess } = require('../src/providers/rpc-process.cjs');
const harness = require('./helpers/workflow-harness.cjs');

async function workspace(t) {
  const directory = await testDirectory(t, 'antigravity');
  return fs.realpath(directory);
}

test('Antigravity reuses the chosen profile, resumes the chat, sends images and declines tool requests', async t => {
  const directory = await workspace(t);
  const profile = path.join(directory, 'personal');
  const image = path.join(directory, 'screen.png');
  await fs.writeFile(image, Buffer.from([0x89, 0x50, 0x4e]));
  const fixture = path.join(__dirname, 'fixtures', 'antigravity.cjs');
  const client = new AntigravityClient(directory, (args, options) => {
    assert.deepEqual(args.slice(0, 3), ['acp', '--gemini-dir', profile]);
    assert.equal(options.env.AGY_HOME, profile);
    assert.equal(options.env.GEMINI_API_KEY, undefined);
    return new RpcProcess(process.execPath, [fixture], options);
  });
  t.after(() => client.disconnect());
  const { models } = await client.connect(profile);
  assert.deepEqual(models.map(({ model, isDefault }) => ({ model, isDefault })), [
    { model: 'default-model', isDefault: true }, { model: 'other-model', isDefault: false },
  ]);
  const deltas = [];
  client.on('delta', text => deltas.push(text));
  const first = await client.ask({ text: 'What is on screen?', images: [image], instructions: 'Follow the selected mode', model: 'other-model' });
  assert.equal(first.threadId, 'session-1');
  assert.deepEqual(deltas, ['Image received.']);
  await client.connect(profile);
  const resumed = await client.ask({ threadId: first.threadId, text: 'Keep going' });
  assert.equal(resumed.threadId, first.threadId);
  assert.equal(deltas.at(-1), 'Reply in session-1');
  assert.equal(await client.generateText({ text: 'Separate request' }), 'Reply in session-2');
  const notes = await client.ask({ text: 'Session notes', ephemeral: true });
  assert.equal(client.sessions.has(notes.threadId), false);
  assert.ok(client.sessions.has(first.threadId));
  const pending = client.ask({ threadId: first.threadId, text: 'Stop me' });
  await once(client, 'delta');
  await client.interrupt();
  assert.equal((await pending).interrupted, true);
});

test('opening an Artёmio Antigravity chat restores its provider and saved profile', async t => {
  const profile = await workspace(t);
  const h = harness();
  const options = [];
  h.codex.connect = async (provider, home) => { options.push({ provider, home }); return { models: [{ model: 'fixture' }] }; };
  h.run(`const saved = newSession(); saved.title = 'Antigravity chat'; saved.answerProvider = 'antigravity';
    saved.providerState = { antigravity: { home: ${JSON.stringify(profile)}, threadId: 'session-1', through: 0 } }; newSession()`);
  await h.run("action('session', saved.id)");
  assert.deepEqual(options, [{ provider: 'antigravity', home: profile }]);
  assert.equal(h.run('snapshot().connectedAntigravityProfile'), profile);
  assert.equal(h.run('snapshot().sessions.find(s => s.id === saved.id).provider'), 'antigravity');
});

test('Antigravity lists saved CLI chats and resumes an older chat in its original workspace', async t => {
  const directory = await workspace(t);
  const fixture = path.join(__dirname, 'fixtures', 'antigravity.cjs');
  const client = new AntigravityClient(directory, (args, options) => new RpcProcess(process.execPath, [fixture], options));
  t.after(() => client.disconnect());
  await client.connect(path.join(directory, 'personal'));
  assert.deepEqual(await client.listThreads(), [{ id: 'recent-chat', title: 'Recent chat' }, { id: 'old-chat', title: 'old-chat' }]);
  const existing = await client.readThread('old-chat');
  assert.deepEqual(existing, { id: 'old-chat', title: 'old-chat', cwd: path.join(directory, 'outside-project') });
  await assert.rejects(client.readThread('another-profile-chat'), /unavailable in the selected Antigravity profile/);
  const request = { threadId: existing.id, threadCwd: existing.cwd, existingAntigravityChat: true,
    instructions: 'This Artёmio instruction belongs to a different chat.', text: 'Continue the original conversation.' };
  assert.equal((await client.ask(request)).text, 'Reply in old-chat');
  await client.connect(path.join(directory, 'personal'));
  assert.equal((await client.ask(request)).threadId, 'old-chat');
});

test('a saved Antigravity Desktop chat opens from the selected profile and reopens its private copy', async t => {
  const directory = await workspace(t);
  const profile = path.join(directory, 'personal');
  const otherProfile = path.join(directory, 'work');
  const desktop = path.join(profile, 'antigravity');
  const id = '18cc7ce3-2b18-475a-b197-409ae83fea01';
  const trajectory = path.join(desktop, 'conversations', `${id}.pb`);
  await fs.mkdir(path.dirname(trajectory), { recursive: true });
  await fs.writeFile(trajectory, 'desktop trajectory');
  const field = (tag, value) => Buffer.concat([Buffer.from([tag, Buffer.byteLength(value)]), Buffer.from(value)]);
  const summary = field(10, Buffer.concat([field(10, id), field(18, field(10, 'Desktop project'))]));
  await fs.writeFile(path.join(desktop, 'agyhub_summaries_proto.pb'), summary);
  const fixture = path.join(__dirname, 'fixtures', 'antigravity.cjs');
  const client = new AntigravityClient(path.join(directory, 'workspace'), (args, options) => {
    const appData = args[args.indexOf('--app-data-dir') + 1];
    return new RpcProcess(process.execPath, args.includes('--app-data-dir') ? [fixture, appData, id] : [fixture], options);
  });
  t.after(() => client.disconnect());

  await client.connect(profile);
  const chats = await client.listThreads();
  const selected = chats.find(chat => chat.title === 'Desktop project');
  assert.ok(selected, 'the Desktop conversation is selectable by title');
  assert.equal(selected.source, 'desktop');
  assert.ok(chats.some(chat => chat.id === 'recent-chat'));
  assert.deepEqual(await fs.readdir(profile), ['antigravity'], 'listing does not import any conversations');
  const target = await client.readThread(selected.id);
  const request = { threadId: target.id, threadCwd: target.cwd, existingAntigravityChat: true, text: 'Continue the Desktop conversation.' };
  assert.equal((await client.ask(request)).text, `Reply in ${id}`);
  assert.equal(await fs.readFile(trajectory, 'utf8'), 'desktop trajectory');
  assert.deepEqual(await fs.readFile(path.join(desktop, 'agyhub_summaries_proto.pb')), summary);

  await client.connect(otherProfile);
  assert.ok(!(await client.listThreads()).some(chat => chat.id === selected.id));
  await assert.rejects(client.readThread(selected.id), /unavailable in the selected Antigravity profile/);
  await fs.unlink(trajectory);
  await client.connect(profile);
  assert.equal((await client.ask(request)).threadId, target.id, 'history can reopen the copy without the Desktop original');
});

test('linked Antigravity chats from different profiles stay separate and reopen in the saved profile', async t => {
  const directory = await workspace(t);
  const firstProfile = path.join(directory, 'first');
  const secondProfile = path.join(directory, 'second');
  await Promise.all([fs.mkdir(firstProfile), fs.mkdir(secondProfile)]);
  const h = harness();
  const selectedHome = () => h.run('connectedAntigravityHome');
  h.codex.listAntigravityThreads = async () => [{ id: 'same-id', title: path.basename(selectedHome()) }];
  h.codex.readAntigravityThread = async id => ({ id, title: path.basename(selectedHome()), cwd: selectedHome() });
  h.codex.connect = async (provider, home) => {
    assert.equal(provider, 'antigravity');
    assert.ok([firstProfile, secondProfile].includes(home));
    return { models: [{ model: 'fixture' }] };
  };
  h.run(`selectedProvider='antigravity'; connectedAntigravityHome=${JSON.stringify(firstProfile)}`);
  assert.equal((await h.run(`action('list-antigravity-chats', ${JSON.stringify(firstProfile)})`))[0].title, 'first');
  await h.run(`action('use-antigravity-chat', {id:'same-id', home:${JSON.stringify(firstProfile)}})`);
  const firstId = h.run('activeId');
  assert.equal(h.run('active().antigravityTarget.home'), firstProfile);
  assert.equal(h.run('snapshot().sessions[0].provider'), 'antigravity');
  assert.equal(h.run('snapshot().sessions[0].externalProviders.length'), 0);

  await h.run(`action('antigravity-profile', ${JSON.stringify(secondProfile)})`);
  assert.equal(h.run('active().antigravityTarget'), undefined);
  assert.equal((await h.run(`action('list-antigravity-chats', ${JSON.stringify(secondProfile)})`))[0].title, 'second');
  await assert.rejects(h.run(`action('use-antigravity-chat', {id:'same-id', home:${JSON.stringify(firstProfile)}})`), /profile changed/);
  await h.run(`action('use-antigravity-chat', {id:'same-id', home:${JSON.stringify(secondProfile)}})`);
  assert.notEqual(h.run('activeId'), firstId);
  assert.equal(h.run('active().antigravityTarget.home'), secondProfile);

  await h.run(`action('session', ${JSON.stringify(firstId)})`);
  assert.equal(selectedHome(), firstProfile);
  await h.run("action('ask', {text:'Continue.'})");
  assert.equal(h.calls[0].threadId, 'same-id');
  assert.equal(h.calls[0].threadCwd, firstProfile);
  assert.equal(h.calls[0].existingAntigravityChat, true);
  assert.equal(h.calls[0].text, 'Continue.');
  assert.equal(h.calls[0].history, undefined);
});
