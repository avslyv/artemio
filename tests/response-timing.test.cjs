const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./helpers/workflow-harness.cjs');

test('response timing includes flush, speech pause and streaming, excludes preview time', async () => {
  let ms = 0;
  const h = harness({ now: () => ms });
  h.run("Date.now=()=>100000; listening=true; preferences.previewRequests=true");
  h.audio.flush = async () => { ms = 170; };
  h.audio.emit('transcript', {sessionId:h.run('active().id'), at:96, source:'Computer', text:'How soon?', speechEndedAt:98.5, duration:3.4});
  const pending = h.run("action('ask', {text:'answer'})");
  await new Promise(resolve => setImmediate(resolve));
  ms = 5170;
  await h.run("action('resolve-request-preview',{id:requestPreview.id,send:true})");
  await pending;
  h.codex.emit('delta', ' ');
  ms = 5360;
  h.codex.emit('delta', 'Answer');
  ms = 6120;
  h.codex.emit('completed', {status:'completed'});
  assert.deepEqual({...h.run('active().messages.at(-1).responseTiming')}, {
    firstMs:360, totalMs:1120, speechFirstMs:1860, speechTotalMs:2620, reviewMs:5000,
  });
});

test('display timings include the panel round trip and cannot be overwritten by stale frames', async () => {
  let ms = 0;
  const h = harness({now:() => ms});
  await h.run("action('ask','Question')");
  ms = 180;
  h.codex.emit('delta', 'First line');
  const first = h.run('pendingPaint()');
  assert.equal(first.complete, false);
  assert.equal(h.run('pendingPaint()'), undefined);
  ms = 230;
  const ack = value => h.run("action('answer-painted'," + JSON.stringify(value) + ")");
  assert.equal(await ack({...first, id:0}), false);
  assert.equal(await ack(first), true);
  assert.equal(await ack(first), false);
  ms = 520;
  h.codex.emit('completed', {status:'completed'});
  const last = h.run('pendingPaint()');
  ms = 579;
  assert.equal(await ack(last), true);
  ms = 1234;
  assert.equal(await ack(last), false);
  assert.deepEqual({...h.run('active().messages.at(-1).responseTiming')}, {
    firstMs:180,totalMs:520,firstPaintMs:230,fullPaintMs:579,
  });
});

test('latency distributions only use measured, visible answers in the requested sessions', async () => {
  const h = harness();
  h.run(`const record = (n,kind='auto-reply') => ({
    provider:'codex', model:'fixture', role:'assistant',state:'completed',kind,
    responseTiming:{totalMs:1000, speechTotalMs:2300, firstPaintMs:n, fullPaintMs:n + 1000}
  });
  active().messages.push(record(55));
  newSession();
  for (let i=1;i<=20;i++) active().messages.push(record(i*10));
  active().messages.push(record(600,'assist'),{...record(900),state:'failed'},{...record(900),responseTiming:{totalMs:22}})`);
  const result = JSON.parse(JSON.stringify(await h.run("action('response-statistics',[active().id])")));
  assert.equal(result.length, 2);
  assert.equal(result[0].count, 20);
  assert.deepEqual(result[0].first,{median:1405,p95:1490});
  assert.deepEqual(result[0].full,{median:2405,p95:2490});
  assert.deepEqual(result[1].first,{median:600,p95:600});
});

test('outdated speech and failed turns do not contribute speech latency measurements', async () => {
  let ms = 0;
  const h = harness({now:() => ms});
  h.run("active().transcript.push({text:'old',at:10,speechEndedAt:11,source:'Me'})");
  await h.run("action('ask','Question')");
  ms = 240;
  h.codex.emit('message', {text:'Reply'});
  h.codex.emit('completed', {status:'completed'});
  assert.deepEqual({...h.run('active().messages.at(-1).responseTiming')}, {firstMs:240,totalMs:240});
  await h.run("action('ask','Second')");
  h.codex.emit('completed', {status:'failed'});
  assert.equal(h.run('active().messages.at(-1).responseTiming'), undefined);
});
