const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rm } = require('node:fs/promises');
const { audioFixture, audioFolder, writeSample } = require('./helpers/audio-fixture.cjs');
const { createDictation } = require('../src/providers/codex/dictation.cjs');
const { CodexClient } = require('../src/providers/codex/client.cjs');
const { ProviderClient } = require('../src/providers/index.cjs');
const { APP_ID, APP_VERSION } = require('../src/shared/branding.cjs');
const { audioLabel, translator } = require('../src/shared/i18n.js');

function access(token = 'initial') {
  return { token, account: 'work', expiresAt: Date.now() + 300_000 };
}

function profile(request) {
  const codex = new CodexClient(__dirname);
  codex.launch = { command: 'fake-codex' };
  codex.rpc = { request };
  const providers = new ProviderClient(__dirname, { codex });
  return refresh => providers.dictationAccess([codex.launch], refresh);
}

test('the connected Codex profile supplies the account for a multipart WAV request', async t => {
  const content = {
    'https://api.openai.com/auth': { chatgpt_account_id: 'work' },
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  const authToken = 'test.' + Buffer.from(JSON.stringify(content)).toString('base64url') + '.fixture';
  const rpc = t.mock.fn(async () => ({ authToken }));
  const fetch = t.mock.fn(async () => Response.json({ text: '  Meeting at ten.\n' }));
  const dictation = createDictation({ loadAccess: profile(rpc), fetch });
  const path = await writeSample(await audioFolder(t));
  await dictation.prepare();
  const result = await dictation.transcribe(path, 'Computer');

  assert.deepEqual(rpc.mock.calls.map(call => call.arguments), [
    ['getAuthStatus', { includeToken: true, refreshToken: false }],
  ]);
  assert.equal(fetch.mock.callCount(), 1);
  const [request] = fetch.mock.calls[0].arguments;
  assert.equal(request.url, 'https://chatgpt.com/backend-api/transcribe');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.headers.get('authorization'), 'Bearer ' + authToken);
  assert.equal(request.headers.get('chatgpt-account-id'), 'work');
  assert.equal(request.headers.get('originator'), APP_ID);
  assert.equal(request.headers.get('user-agent'), `${APP_ID}/${APP_VERSION}`);
  const data = await request.formData();
  const sample = data.get('file');
  assert.equal(sample.name, 'artemio.wav');
  assert.equal(sample.type, 'audio/wav');
  assert.equal(await sample.text(), 'RIFF fixture');
  assert.ok(Number.isFinite(result.seconds) && result.seconds >= 0);
  assert.deepEqual(result, {
    type: 'transcript', source: 'Computer', text: 'Meeting at ten.', seconds: result.seconds, engine: 'codex',
  });
});

test('a renewed session can resend the original bytes after the temporary WAV is gone', async t => {
  const path = await writeSample(await audioFolder(t));
  const uploads = [];
  const dictation = createDictation({
    loadAccess: async renew => access(renew ? 'next' : 'first'),
    async fetch(request) {
      const file = (await request.formData()).get('file');
      uploads.push([request.headers.get('authorization'), await file.text()]);
      if (uploads.length === 1) {
        await rm(path);
        return new Response(null, { status: 401 });
      }
      return Response.json({ text: 'Recovered' });
    },
  });
  const reply = await dictation.transcribe(path, 'Me');
  assert.equal(reply.text, 'Recovered');
  assert.deepEqual(uploads, [['Bearer first', 'RIFF fixture'], ['Bearer next', 'RIFF fixture']]);
});

test('overlapping microphone and playback segments share both sign-in and renewal', async t => {
  const path = await writeSample(await audioFolder(t));
  const loadAccess = t.mock.fn(async renew => access(renew ? 'new' : 'old'));
  const bothStarted = Promise.withResolvers();
  let rejected = 0;
  const dictation = createDictation({
    loadAccess,
    async fetch(request) {
      if (request.headers.get('authorization') === 'Bearer new') return Response.json({ text: 'ok' });
      if (++rejected === 2) bothStarted.resolve();
      await bothStarted.promise;
      return new Response(null, { status: 401 });
    },
  });
  const sources = ['Me', 'Computer'];
  const results = await Promise.all(sources.map(source => dictation.transcribe(path, source)));
  assert.deepEqual(results.map(item => [item.source, item.text]), [['Me', 'ok'], ['Computer', 'ok']]);
  assert.deepEqual(loadAccess.mock.calls.map(call => call.arguments), [[false], [true]]);
});

test('reset isolates a new recording from a pending profile lookup and renews near expiry', async t => {
  const previous = Promise.withResolvers();
  const expiring = { ...access('expiring'), expiresAt: Date.now() + 1000 };
  const sessions = [previous.promise, expiring, access('current')];
  const lookup = t.mock.fn(async () => sessions.shift());
  const fetch = t.mock.fn(async () => Response.json({}));
  const dictation = createDictation({ loadAccess: lookup, fetch });
  const old = dictation.prepare();
  dictation.reset();
  await dictation.prepare();
  previous.resolve(access('previous'));
  await old;

  const path = await writeSample(await audioFolder(t));
  const reply = await dictation.transcribe(path, 'Me');
  assert.equal(reply.text, '');
  assert.equal(fetch.mock.calls[0].arguments[0].headers.get('authorization'), 'Bearer current');
  assert.equal(lookup.mock.callCount(), 3);
});

async function capture(t, fetch, loadAccess = async () => access()) {
  const dictation = createDictation({ fetch, loadAccess });
  const { audio, events } = await audioFixture(t, { dictation, engine: 'codex' });
  const sample = await writeSample(audio.directory);
  const local = t.mock.method(audio, 'prepare');
  await audio.start();
  return { audio, events, local, recognize: source => audio.transcribe(sample, source) };
}

test('successful cloud recognition releases its queue entry and keeps the local worker idle', async t => {
  const { audio, local, recognize } = await capture(t, async () => Response.json({ text: 'Remote speech' }));
  const line = await recognize('Computer');
  assert.deepEqual([line.text, line.source, line.engine], ['Remote speech', 'Computer', 'codex']);
  assert.equal(local.mock.callCount(), 0);
  assert.equal(audio.pending.size, 0);
  assert.equal(audio.engineLabel(), 'Codex dictation');
});

test('an HTTP service outage sends the failed segment and subsequent speech to Parakeet until restart', async t => {
  const upload = t.mock.fn(async () => new Response(null, { status: 503 }));
  const { audio, recognize, events } = await capture(t, upload);
  for (const source of ['Me', 'Computer']) {
    const line = await recognize(source);
    assert.deepEqual([line.source, line.engine, line.text], [source, 'parakeet', 'preserved speech']);
  }
  assert.equal(upload.mock.callCount(), 1);
  assert.ok(events.status.some(status => /HTTP 503.*using local Parakeet/.test(status)));
  assert.equal(audio.engineLabel(), 'Parakeet TDT v3');
  await audio.stop();
  await audio.start();
  assert.ok(audio.usesCodex());
});

test('a profile without a ChatGPT session starts locally with localized sign-in instructions', async t => {
  const upload = t.mock.fn();
  const signedOut = profile(async () => ({ authToken: 'invalid' }));
  const { audio, events, local } = await capture(t, upload, signedOut);
  const message = events.status[0];
  assert.match(message, /selected Codex profile.*codex login.*local Parakeet/);
  assert.match(audioLabel(translator('ru'), message), /Parakeet.*войдите в ChatGPT.*codex login/);
  assert.equal(local.mock.callCount(), 1);
  assert.equal(upload.mock.callCount(), 0);
  assert.ok(audio.listening);
});
