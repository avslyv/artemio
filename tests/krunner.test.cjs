const { test } = require('node:test');
const assert = require('node:assert/strict');
const scenario = require('./helpers/app-scenario.cjs');
const { createRunner } = require('../src/main/krunner.cjs');
const { runnerEntry } = require('../scripts/build-linux.cjs');

test('KRunner metadata uses the D-Bus service and a scoped query', () => {
  assert.match(runnerEntry(), /^X-Plasma-DBusRunner-Service=local\.artemio\.Runner$/m);
  assert.match(runnerEntry(), /^X-Plasma-API=DBus$/m);
  assert.match(runnerEntry(), /^X-Plasma-Runner-Match-Regex=.*artemio/m);
  assert.match(runnerEntry(), /^Comment\[ru\]=Поиск чатов в KRunner$/m);
});

test('KRunner searches saved chats only by opt-in and returns no content or stable chat IDs', async () => {
  const app = scenario({ platform: 'linux' });
  const runner = createRunner(app.application);
  const query = 'artemio проект';
  const chat = app.chat();
  chat.title = 'Monday';
  chat.notes = 'Этот проект важен';
  assert.deepEqual(await runner.match(query), []);
  // KRunner search is an explicit opt-in that requires privacy mode to be off.
  app.run('preferences.krunnerSearch = true; preferences.contentProtection = false');
  for (const bad of ['проект', 'artemio', 'artemio x', null]) assert.deepEqual(await runner.match(bad), []);
  const hits = await runner.match(query);
  assert.equal(hits.length, 1);
  const [[token, label]] = hits;
  assert.equal(label, 'Artёmio · Monday');
  assert.notEqual(token, chat.id);
  let opened = 0;
  app.application.windows.showWindow = () => opened++;
  await runner.open(chat.id);
  await runner.open(token);
  await runner.open(token);
  assert.equal(opened, 1);
  const [[previous]] = await runner.match(query);
  app.run('preferences.contentProtection = true');
  await runner.open(previous);
  assert.equal(opened, 1);
  assert.deepEqual(await runner.match(query), []);
  app.run('preferences.contentProtection = false');
  chat.incognito = true;
  assert.deepEqual(await runner.match(query), []);
});

test('KRunner suppresses late replies after privacy changes and does not switch chats during recording', async () => {
  const app = scenario({ platform: 'linux' });
  const runner = createRunner(app.application);
  app.run('preferences.krunnerSearch = true');
  const original = app.chat();
  original.title = 'Search me';
  app.run('preferences.contentProtection = false');
  const pending = runner.match('artemio search');
  app.run('preferences.contentProtection = true');
  assert.deepEqual(await pending, []);
  app.run('preferences.contentProtection = false; newSession(); listening = true');
  const [[token]] = await runner.match('artemio search');
  await runner.open(token);
  assert.notEqual(app.chat(), original);
  app.run('listening = false');
  await runner.open(token);
  assert.equal(app.chat(), original);
});
