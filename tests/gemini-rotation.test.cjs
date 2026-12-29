const test = require('node:test');
const assert = require('node:assert/strict');
const { GEMINI_ROTATION_CHAIN, GeminiRateTracker, pickGeminiModel } = require('../src/providers/gemini-rotation.cjs');
const { DirectClient } = require('../src/providers/direct-client.cjs');
const { findProvider } = require('../src/providers/catalog.cjs');

const available = GEMINI_ROTATION_CHAIN.map(entry => ({ model: entry.model }));

test('rotation chain starts with the cheap high-quota models and excludes zero-limit ones', () => {
  assert.equal(GEMINI_ROTATION_CHAIN[0].model, 'gemini-3.5-flash-lite');
  assert.deepEqual(
    GEMINI_ROTATION_CHAIN.map(entry => entry.model),
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite',
      'gemini-3.6-flash', 'gemini-helium', 'gemini-3.8-flash', 'gemini-3-flash', 'gemini-4-hydrogen'],
  );
  assert.ok(GEMINI_ROTATION_CHAIN.every(entry => entry.rpm > 0 && entry.tpm > 0 && entry.rpd > 0));
});

test('pickGeminiModel prefers the requested model, then falls through in chain order', () => {
  const tracker = new GeminiRateTracker({ now: () => 1_000_000 });
  const pick = preferred => pickGeminiModel({
    chain: GEMINI_ROTATION_CHAIN, tracker, preferred, available, estimatedTokens: 100,
  });
  assert.equal(pick('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(pick('gemini-helium'), 'gemini-helium');
  assert.equal(pick('gemini-3.1-pro'), 'gemini-3.1-pro', 'models outside the chain are used as-is');
  tracker.markRateLimited('gemini-3.5-flash-lite');
  assert.equal(pick('gemini-3.5-flash-lite'), 'gemini-3.1-flash-lite');
});

test('tracker enforces RPM, TPM and RPD budgets', () => {
  let now = 1_000_000;
  const tracker = new GeminiRateTracker({ now: () => now });
  const pick = preferred => pickGeminiModel({
    chain: GEMINI_ROTATION_CHAIN, tracker, preferred, available, estimatedTokens: 100,
  });
  // Fill the 15 RPM budget of the default model.
  for (let i = 0; i < 15; i++) tracker.record('gemini-3.5-flash-lite', 10);
  assert.equal(pick('gemini-3.5-flash-lite'), 'gemini-3.1-flash-lite');
  // One minute later the window slides open again.
  now += 61_000;
  assert.equal(pick('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  // TPM: a single 250K-token request exhausts the window for that model,
  // so the picker falls back to the first chain model with headroom.
  tracker.record('gemini-3.1-flash-lite', 250_000);
  assert.equal(pick('gemini-3.1-flash-lite'), 'gemini-3.5-flash-lite');
  // RPD: 20 requests a day for gemini-2.5-flash-lite. Exhaust the two
  // cheaper models first so the picker must skip the daily-capped one.
  tracker.markRateLimited('gemini-3.5-flash-lite');
  tracker.markRateLimited('gemini-3.1-flash-lite');
  for (let i = 0; i < 20; i++) tracker.record('gemini-2.5-flash-lite', 1);
  assert.equal(pick('gemini-2.5-flash-lite'), 'gemini-3.6-flash');
});

async function connectGemini(ids, respond) {
  const provider = findProvider('gemini');
  const client = new DirectClient(provider, async (url, request) => {
    if (url.endsWith('/models')) return Response.json({ data: ids.map(id => ({ id })) });
    return respond(JSON.parse(request.body));
  });
  await client.connect({ baseURL: provider.baseURL, apiKey: 'test-key' });
  return client;
}

function streamResponse(...events) {
  const frames = events.map(event => `data: ${JSON.stringify(event)}\n\n`);
  return new Response(frames.join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
}

for (const prefix of ['', 'models/']) {
  const [first, second] = available.map(entry => prefix + entry.model);
  test(`Gemini retries a 429 for ${first} with the next listed model`, async () => {
    const seen = [];
    const client = await connectGemini([first, second], ({ model }) => {
      seen.push(model);
      if (model === first) return Response.json({ error: { code: 429 } }, { status: 429 });
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    });
    assert.equal(await client.generateText({ text: 'hello', model: first }), 'ok');
    assert.deepEqual(seen, [first, second]);
  });
}

test('Gemini counts usage from prefixed IDs against the same model budget', async () => {
  const [first, second] = available.map(entry => `models/${entry.model}`);
  const seen = [];
  const client = await connectGemini([first, second], ({ model }) => {
    seen.push(model);
    return Response.json({
      choices: [{ message: { content: 'ok' } }],
      usage: { prompt_tokens: GEMINI_ROTATION_CHAIN[0].tpm, completion_tokens: 1 },
    });
  });
  await client.generateText({ text: 'first', model: first });
  await client.generateText({ text: 'next', model: available[0].model });
  assert.deepEqual(seen, [first, second]);
});

test('Gemini returns the full background query without requesting a stream', async () => {
  const model = available[0].model;
  let body;
  const client = await connectGemini([model], request => {
    body = request;
    if (request.stream) return streamResponse({ choices: [{ delta: { content: 'query' } }] });
    return Response.json({ choices: [{ message: { content: 'query' } }] });
  });
  assert.equal(await client.refineKnowledgeQuery({ text: 'question', model }), 'query');
  assert.equal(body.stream, false);
  assert.equal(body.stream_options, undefined);
});

test('Gemini does not retry a 429 after streaming text to the caller', async () => {
  const ids = available.slice(0, 2).map(entry => `models/${entry.model}`);
  const seen = [];
  const deltas = [];
  const client = await connectGemini(ids, body => {
    seen.push(body.model);
    return streamResponse({ choices: [{ delta: { content: 'partial' } }] }, { error: { code: 429 } });
  });
  await assert.rejects(client.generateText({ text: 'hello', model: ids[0], onDelta: delta => deltas.push(delta) }), { status: 429 });
  assert.deepEqual(deltas, ['partial']);
  assert.deepEqual(seen, [ids[0]]);
});

test('pickGeminiModel normalises the `models/` prefix from /models ids', () => {
  const tracker = new GeminiRateTracker({ now: () => 1_000_000 });
  const prefixed = available.map(entry => ({ model: `models/${entry.model}` }));
  const pick = preferred => pickGeminiModel({
    chain: GEMINI_ROTATION_CHAIN, tracker, preferred, available: prefixed, estimatedTokens: 100,
  });
  assert.equal(pick('gemini-3.5-flash-lite'), 'models/gemini-3.5-flash-lite');
  assert.equal(pick('models/gemini-3.5-flash-lite'), 'models/gemini-3.5-flash-lite');
  tracker.markRateLimited('gemini-3.5-flash-lite');
  assert.equal(pick('models/gemini-3.5-flash-lite'), 'models/gemini-3.1-flash-lite');
});
