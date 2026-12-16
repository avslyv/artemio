const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { configureRelease, validateRelease } = require('../scripts/release.cjs');
const { SOURCE_ARCHIVE } = require('../src/shared/branding.cjs');
const { baseURL, verifyRelease, downloadUpdate } = require('../src/main/update-feed.cjs');

test('incomplete distribution settings fail before any build or local signing fallback', () => {
  const env = { ARTEMIO_UPDATE_URL:'https://example.org/stable' };
  assert.throws(() => validateRelease('darwin', env), /ARTEMIO_MAC_IDENTITY, ARTEMIO_NOTARY_PROFILE/);
  assert.throws(() => validateRelease('win32', env), /ARTEMIO_WINDOWS_SHA1, ARTEMIO_RELEASE_KEY/);
  assert.throws(() => validateRelease('linux', env), /ARTEMIO_RELEASE_KEY/);
  assert.throws(() => validateRelease('darwin', { ARTEMIO_NOTARY_PROFILE:'profile' }), /ARTEMIO_MAC_IDENTITY/);
  assert.doesNotThrow(() => validateRelease('darwin', {}));
});

test('packaged release metadata pins the platform and authenticates a streamed update before use', async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'artemio-release-'));
  const prev = { ...process.env };
  t.after(async () => {
    for (const key of ['ARTEMIO_RELEASE_KEY', 'ARTEMIO_UPDATE_URL']) {
      if (key in prev) process.env[key] = prev[key];
      else delete process.env[key];
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const { privateKey } = generateKeyPairSync('ed25519');
  process.env.ARTEMIO_RELEASE_KEY = join(dir, 'key.pem');
  await fs.writeFile(process.env.ARTEMIO_RELEASE_KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  process.env.ARTEMIO_UPDATE_URL = 'https://updates.example.org/releases';
  await fs.mkdir(join(dir, 'app'));
  await fs.writeFile(join(dir, 'app', SOURCE_ARCHIVE), 'source for this release');
  const publish = configureRelease(dir, 'linux', 'arm64', 'deb');
  await fs.rename(join(dir, 'app'), join(dir, 'packaged-app'));
  const file = join(dir, 'release.deb');
  await fs.writeFile(file, 'data');
  await publish(file);
  const config = JSON.parse(await fs.readFile(join(dir, 'updates.json')));
  const feed = await fs.readFile(join(dir, 'linux-arm64-deb.json'));
  const envelope = JSON.parse(feed);
  const source = verifyRelease(envelope, config, '0.0.1').source;
  assert.equal(source.url, 'https://updates.example.org/releases/release.deb.source.zip');
  assert.equal(await fs.readFile(file + '.source.zip', 'utf8'), 'source for this release');
  assert.equal(source.sha256, createHash('sha256').update('source for this release').digest('hex'));
  assert.throws(() => baseURL('http://bad.example'));
  assert.throws(() => verifyRelease({ ...envelope, payload: envelope.payload + ' ' }, config, '0.0.1'));
  assert.throws(() => verifyRelease(envelope, { ...config, channel: 'linux-x64-deb' }, '0.0.1'));
  assert.equal(verifyRelease(envelope, config, '9.0.0'), null);
  const request = body => url => new Response(url.pathname.endsWith('.json') ? feed : body);
  const download = body => downloadUpdate(config, '0.0.1', join(dir, 'cache'), undefined, request(body));
  await assert.rejects(download('fake'), /Damaged/);
  await assert.rejects(download('excess'), /Size mismatch/);
  const result = await download('data');
  assert.equal(await fs.readFile(result.file, 'utf8'), 'data');
  assert.doesNotMatch(JSON.stringify(config), /PRIVATE KEY/);
});

test('Windows setup only installs a verified file on idle exit and does not reopen the app', async t => {
  const { EventEmitter } = require('node:events');
  const { createRequire } = require('node:module');
  const { compileFunction } = require('node:vm');
  const file = require.resolve('../src/main/updates.cjs');
  const resourcesPath = await fs.mkdtemp(join(tmpdir(), 'artemio-win-feed-'));
  t.after(() => fs.rm(resourcesPath, {recursive:true, force:true}));
  await fs.writeFile(join(resourcesPath, 'updates.json'), JSON.stringify({
    channel:'win32-x64-setup', kind:'setup', url:'https://example.org/stable',
  }));
  const req = createRequire(file);
  const feed = req('./update-feed.cjs');
  const setup = join(resourcesPath, 'setup.exe');
  await fs.writeFile(setup, 'sample');
  const sha256 = await feed.digest(setup);
  const launches = [];
  function spawn(program, args) {
    launches.push({program, args});
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit('spawn'));
    return child;
  }
  const downloadUpdate = async () => ({file:setup, sha256, version:'0.3.0'});
  const load = name => name === './update-feed.cjs' ? {...feed,downloadUpdate} : name === 'node:child_process' ? {spawn} : req(name);
  const module = {exports:{}};
  compileFunction(await fs.readFile(file, 'utf8'), ['require','module','process'], {filename:file})(
    load, module, {resourcesPath, platform:'win32', arch:'x64'});
  const parts = {
    settings:{state:{preferences:{autoUpdates:false}}}, presentation:{update() {}},
    answers:{state:{}}, lifecycle:{state:{}}, live:{liveStatus:() => false}, attachments:{state:{}},
    recording:{state:{sessionRunning:false}, pendingAudio:() => false},
  };
  const updater = module.exports.createUpdates({dataDir:resourcesPath}, parts, {app:{isPackaged:true}});
  t.after(updater.stop);
  updater.start();
  await updater.actions['check-updates']();
  assert.equal(updater.state.phase, 'ready');
  assert.equal(updater.onExit(), undefined);
  parts.settings.state.preferences.autoUpdates = true;
  parts.recording.state.sessionRunning = true;
  assert.equal(updater.onExit(), undefined);
  parts.recording.state.sessionRunning = false;
  const install = updater.onExit();
  await fs.writeFile(setup, 'changed');
  await assert.rejects(install(), /Damaged/);
  assert.equal(launches.length, 0);
  await fs.writeFile(setup, 'sample');
  await install();
  assert.deepEqual(launches, [{program:setup,args:['/S','/ARTEMIOUPDATE','/NORESTART']}]);
});

test('native updater honors opt-out, locks installation during a meeting and flushes before quitting', async t => {
  const { EventEmitter } = require('node:events');
  const { createRequire } = require('node:module');
  const { compileFunction } = require('node:vm');
  const file = require.resolve('../src/main/updates.cjs');
  const resourcesPath = await fs.mkdtemp(join(tmpdir(), 'artemio-native-feed-'));
  t.after(() => fs.rm(resourcesPath, {recursive:true, force:true}));
  await fs.writeFile(join(resourcesPath, 'updates.json'), JSON.stringify({
    channel:'darwin-arm64-mac', kind:'mac', url:'https://example.org/stable',
  }));
  const module = {exports:{}};
  compileFunction(await fs.readFile(file, 'utf8'), ['require','module','process'], {filename:file})(
    createRequire(file), module, {resourcesPath, platform:'darwin', arch:'arm64'});
  const events = [];
  const autoUpdater = Object.assign(new EventEmitter(), {
    setFeedURL(value) { assert.deepEqual(value, {url:'https://example.org/stable/darwin-arm64-mac.json',serverType:'json'}); },
    checkForUpdates() { events.push('check'); },
    quitAndInstall() { events.push('install'); },
  });
  const app = {isPackaged:true, quit:() => events.push('quit')};
  const parts = {
    settings:{state:{preferences:{autoUpdates:false}}}, presentation:{update() {}},
    answers:{state:{}}, lifecycle:{state:{}}, live:{liveStatus:() => false}, attachments:{state:{}},
    recording:{state:{sessionRunning:true}, pendingAudio:() => false},
    persistence:{flush:async () => { events.push('save'); return true; }},
  };
  const updater = module.exports.createUpdates({}, parts, {autoUpdater, app});
  t.after(updater.stop);
  updater.start();
  assert.equal(updater.state.phase, 'idle');
  assert.deepEqual(events, []);
  await updater.actions['check-updates']();
  autoUpdater.emit('update-available');
  assert.equal(updater.state.phase, 'downloading');
  autoUpdater.emit('update-downloaded', null, '', '2.0.0');
  await updater.actions['install-update']();
  assert.equal(updater.state.phase, 'ready');
  assert.deepEqual(events, ['check']);
  parts.recording.state.sessionRunning = false;
  await updater.actions['install-update']();
  assert.equal(parts.lifecycle.state.installUpdate, true);
  assert.deepEqual(events, ['check','save','quit']);
  updater.restart();
  assert.equal(events.at(-1), 'install');
});
