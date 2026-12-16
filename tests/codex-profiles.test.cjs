const testDirectory = require('./helpers/test-directory.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { canonicalHome } = require('../src/providers/cli-paths.cjs');
const { collectCodexProfiles, chooseCodexProfile, codexLaunches, codexDesktopArgs } = require('../src/providers/codex/profiles.cjs');
const { startCodexRpc } = require('../src/providers/codex/client.cjs');
const harness = require('./helpers/workflow-harness.cjs');

async function directory(t) {
  const temp = await testDirectory(t, 'codex-profiles');
  return canonicalHome(temp);
}

test('Codex discovers Switcher profiles from the desktop data directory and keeps the selected home', async t => {
  const homeDir = await directory(t);
  const supportDir = path.join(homeDir, 'Library', 'Application Support');
  const native = path.join(homeDir, '.codex');
  const work = path.join(supportDir, 'codex-profiles', 'Work With Spaces');
  const bundle = path.join(homeDir, 'Applications', 'ChatGPT.app');
  await Promise.all([native,work,bundle].map(dir => fs.mkdir(dir, {recursive:true})));
  const hash = createHash('sha256').update(work).digest('hex').slice(0,32);
  const desktopData = path.join(supportDir, 'codex-switcher', 'desktop-profiles', hash);
  const registry = {
    accounts: [{id:'work',name:'Work',codex_home:work,enabled:true}],
    accounts_settings:{active_account_id:'work'},
  };
  const instances = [
    {bundle},
    {bundle,userData:desktopData},
    {bundle:'/Applications/Other.app',userData:path.join(supportDir,'unmatched')},
  ];
  const profiles = collectCodexProfiles({homeDir,supportDir,env:{},registry,instances});
  assert.equal(profiles.length,2);
  assert.deepEqual(new Set(profiles.filter(p=>p.running).map(p=>p.home)),new Set([native,work]));
  assert.equal(chooseCodexProfile(profiles,'',{},homeDir).home,work);
  assert.equal(chooseCodexProfile(profiles,native,{},homeDir).home,native);
  const url = 'codex://threads/0f8fad5b-d9cb-469f-a165-70867728950e';
  assert.deepEqual(codexDesktopArgs(chooseCodexProfile(profiles, work, {}, homeDir), url, supportDir, homeDir),
    ['-n', '-a', bundle, '--env', `CODEX_HOME=${work}`, '--env', `CODEX_ELECTRON_USER_DATA_PATH=${desktopData}`,
      '--args', `--user-data-dir=${desktopData}`, url]);
  const removed = path.join(homeDir,'no-longer-available');
  assert.equal(chooseCodexProfile(profiles,removed,{},homeDir).home,removed);
  assert.equal(chooseCodexProfile(profiles,removed,{},homeDir).available,false);
});

test('GUI CLI discovery includes Homebrew Node and isolates inherited keys from another Codex home', async t => {
  const homeDir = await directory(t);
  const profile = path.join(homeDir,'chosen-profile');
  const cli = path.join(homeDir,'codex fixture');
  await fs.writeFile(cli,'#!/bin/sh\nexit 0\n',{mode:0o700});
  const [launch] = codexLaunches({home:profile,cliPath:cli},{
    PATH:'/usr/bin:/bin',CODEX_HOME:path.join(homeDir,'.codex'),
    CODEX_ELECTRON_USER_DATA_PATH:'/tmp/browser-profile',OPENAI_API_KEY:'fake-global-key',CODEX_API_KEY:'fake-global-key',
  },homeDir);
  assert.equal(launch.command,cli);
  assert.equal(launch.env.CODEX_HOME,profile);
  assert.ok(launch.env.PATH.split(path.delimiter).includes('/opt/homebrew/bin'));
  assert.equal(launch.env.OPENAI_API_KEY,undefined);
  assert.equal(launch.env.CODEX_API_KEY,undefined);
  assert.equal(launch.env.CODEX_ELECTRON_USER_DATA_PATH,undefined);
});

test('The app server tries another executable for the same home after a 127 launch failure', async t => {
  const tmp = await directory(t);
  const broken = path.join(tmp,'broken');
  const working = path.join(tmp,'working');
  await fs.writeFile(broken,'#!/bin/sh\nprintf "env: node: No such file or directory\\n" >&2\nexit 127\n',{mode:0o700});
  const fixture = path.join(tmp, "user's rpc.cjs");
  await fs.copyFile(require.resolve('./fixtures/rpc.cjs'), fixture);
  const script = '#!/bin/sh\nexec "$TEST_NODE" "$TEST_RPC"\n';
  await fs.writeFile(working, script, { mode: 0o700 });
  const env = {
    ...process.env, CODEX_HOME: tmp, PATH: '/usr/bin:/bin',
    TEST_NODE: process.execPath, TEST_RPC: fixture,
  };
  const {rpc,launch} = await startCodexRpc([{command:broken,env},{command:working,env}]);
  t.after(()=>rpc.close());
  assert.equal(launch.command,working);
  assert.equal(launch.env.CODEX_HOME,tmp);
  assert.deepEqual(await rpc.request('echo', { ready: true }), { ready: true });
});

test('Changing the Codex profile keeps the Artёmio chat and starts a fresh Codex thread', async t => {
  const temp = await directory(t);
  const first = path.join(temp,'first'), second = path.join(temp,'second');
  await Promise.all([first,second].map(home=>fs.mkdir(home)));
  const h = harness();
  h.setProfiles([first,second].map(home=>({home,name:path.basename(home),available:true,running:true})));
  const connections = [];
  h.codex.connect = async (_provider,profile) => {
    connections.push(profile.home);
    return {models:[{model:'fixture',isDefault:true}]};
  };
  await h.run(`action('codex-profile',${JSON.stringify(first)})`);
  await h.run(`ask({text:'First profile message'})`);
  const originalChat = h.run('activeId');
  h.codex.emit('thread', 'old-profile-thread');
  h.codex.emit('completed',{status:'completed'});
  await h.run(`action('codex-profile',${JSON.stringify(second)})`);
  assert.equal(h.run('activeId'),originalChat);
  await h.run(`ask({text:'Second profile message'})`);
  assert.equal(h.calls[1].threadId,null);
  assert.match(h.calls[1].text,/First profile message/);
  h.codex.emit('thread', 'new-profile-thread');
  h.codex.emit('completed',{status:'completed'});
  await h.run(`action('new')`);
  await h.run(`action('session',${JSON.stringify(originalChat)})`);
  assert.deepEqual(connections,[first,second]);
  assert.equal(h.run('snapshot().connectedCodexProfile'),second);
  assert.equal(h.run('preferences.codexProfileHome'),second);
});

test('Automatic Codex selection checks another running profile only when the preferred profile is signed out', async t => {
  const temp = await directory(t);
  const first = path.join(temp,'first'), second = path.join(temp,'second');
  await Promise.all([first,second].map(home=>fs.mkdir(home)));
  const h = harness();
  h.setProfiles([first,second].map(home=>({home,name:path.basename(home),available:true,running:true,switcherActive:home===first})));
  const connections = [];
  h.codex.connect = async (_provider,profile) => {
    connections.push(profile.home);
    if (profile.home === first) throw Object.assign(new Error('Sign in'), {code:'PROVIDER_SIGN_IN_REQUIRED'});
    return {models:[], account:{email:'fixture@example.test'}};
  };
  await h.run('connect()');
  assert.deepEqual(connections,[first,second]);
  assert.equal(h.run('snapshot().account.email'),'fixture@example.test');
  await h.run(`action('codex-profile',${JSON.stringify(first)})`);
  assert.deepEqual(connections,[first,second,first]);
  assert.equal(h.run('snapshot().accountSignInRequired'),true);
  assert.equal(h.run('snapshot().account'),undefined);
});
