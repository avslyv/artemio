const scenario = require('./helpers/app-scenario.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');

async function inspect(h) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const preview = h.run('requestPreview');
    if (preview) return preview;
    await new Promise(resolve => setTimeout(resolve, 3));
  }
  assert.fail('No request preview');
}

test('preview waits for approval, rejects stale confirmations and preserves cancelled documents', async () => {
  const h = scenario();
  h.run(`preferences.previewRequests=true; active().attachments.push({kind:'document', name:'scope.txt', id:'doc', text:'<img> scope'})`);
  const cancelled = h.run("action('ask', {text:'read'})");
  const first = await inspect(h);
  assert.equal(first.provider, 'Codex');
  assert.match(first.text, /<img> scope/);
  assert.equal(h.calls.length, 0);
  assert.equal(await h.run("action('resolve-request-preview',{id:'wrong',send:true})"), false);
  await h.run("action('resolve-request-preview',{id:requestPreview.id,send:false})");
  assert.equal(await cancelled, false);
  assert.equal(h.chat().attachments.length, 1);
  assert.equal(h.chat().messages.length, 0);
  const sent = h.run("action('ask', {text:'read again'})");
  const second = await inspect(h);
  assert.notEqual(first.id, second.id);
  assert.equal(h.calls.length, 0);
  await h.run("action('resolve-request-preview',{id:requestPreview.id,send:true})");
  await sent;
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].text, second.text);
  assert.equal(h.calls[0].instructions, second.instructions);
  assert.equal(h.chat().attachments.length, 0);
});

test('screenshot transcription needs permission before any model sees the image', async () => {
  const h = scenario();
  h.run(`preferences.previewRequests=true;preferences.transcribeMode=true;
    active().attachments.push({kind:'image',id:'file',path:'/tmp/test.png',preview:'data:image/png;base64,QQ=='})`);
  const pending = h.run("action('ask', {text:'read screenshot'})");
  const first = await inspect(h);
  assert.equal(first.images[0].name, 'test.png');
  assert.equal(h.calls.length, 0);
  await h.run("action('resolve-request-preview',{id:requestPreview.id,send:true})");
  await new Promise(resolve => setImmediate(resolve));
  h.complete({ text: 'Extracted text' });
  const next = await inspect(h);
  assert.match(next.text, /Extracted text/);
  assert.equal(next.images.length, 0);
  await h.run("action('resolve-request-preview',{id:requestPreview.id,send:false})");
  assert.equal(await pending, false);
  assert.equal(h.calls.length, 1);
  assert.equal(h.chat().attachments.length, 1);
});
