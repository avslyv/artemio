const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const harness = require('./helpers/workflow-harness.cjs');
const { chooseClaudeHome } = require('../src/providers/claude/profiles.cjs');

test('Automatic Claude selection favors a running default and skips missing folders', () => {
  const first = { home: '/first', running: true, available: true };
  const standard = { home: '/default', running: true, available: true };
  assert.equal(chooseClaudeHome([first, standard], standard.home), standard.home);
  assert.equal(chooseClaudeHome([first, { ...standard, available:false }], standard.home), first.home);
  assert.equal(chooseClaudeHome([{ ...first, running:false }], standard.home), standard.home);
});

test('Claude chat selection and later resume use the same profile even when live discovery changes', async t => {
  const temp = await fs.realpath(await testDirectory(t, 'claude-profiles'));
  const first = path.join(temp, 'first'), second = path.join(temp, 'second');
  await Promise.all([fs.mkdir(first), fs.mkdir(second)]);
  const profile = home => ({ home, name:path.basename(home), running:true, available:true });
  const id = '1c2a76e3-dd3d-4c0f-a0cb-67242f76a05b';
  const h = harness();
  h.setClaudeProfiles([profile(first), profile(second)]);
  const connections = [];
  h.codex.connect = async (provider, home) => {
    assert.equal(provider, 'claude');
    connections.push(home);
    return { models:[{model:'fixture',isDefault:true}] };
  };
  h.codex.listClaudeThreads = async () => [
    { id, title:path.basename(connections.at(-1)), cwd:connections.at(-1) },
  ];
  h.codex.readClaudeThread = async () => (await h.codex.listClaudeThreads())[0];

  await h.run("action('provider','claude')");
  assert.equal(h.run('snapshot().connectedClaudeProfile'), first);
  const [firstChat] = await h.run("action('list-claude-chats')");
  assert.equal(firstChat.title, 'first');
  await h.run(`action('use-claude-chat',${JSON.stringify(id)})`);
  const originalChat = h.run('activeId');
  h.setClaudeProfiles([profile(second)]);
  await h.run("action('refresh-claude-profiles')");
  assert.equal(h.run('snapshot().connectedClaudeProfile'), first);
  await h.run(`action('claude-profile',${JSON.stringify(second)})`);
  assert.notEqual(h.run('activeId'), originalChat);
  assert.equal(h.run('active().claudeTarget'), undefined);
  const [secondChat] = await h.run("action('list-claude-chats')");
  assert.equal(secondChat.title, 'second');
  await h.run(`action('use-claude-chat',${JSON.stringify(id)})`);
  assert.notEqual(h.run('activeId'), originalChat);
  assert.equal(h.run('snapshot().claudeProfilePinned'), second);
  await h.run(`action('session',${JSON.stringify(originalChat)})`);
  assert.equal(connections.at(-1), first);
  await h.run("ask({text:'Continue here'})");
  assert.equal(h.calls[0].threadId, id);
  assert.equal(h.calls[0].threadCwd, first);
  assert.equal(h.run('preferences.claudeProfileHome'), second);
});
