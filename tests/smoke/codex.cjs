// Opt-in live check. Uses the configured account.
const { exchange, testImage, runCheck, workDirectory } = require('../helpers/smoke-session.cjs');
const assert = require('node:assert/strict');
const { CodexClient } = require('../../src/providers/codex/client.cjs');

const codex = new CodexClient(workDirectory('smoke-workspace'));

async function verify() {
  const { models } = await codex.connect();
  const { model } = models.find(item => item.isDefault);
  console.log(JSON.stringify({ connection: 'ok', model }));
  const cases = [
    { text: 'Read the two-digit number in this image. Reply only with that number.', image: testImage, want: '42' },
    { text: 'Add eight to that number. Reply with only the resulting number.', want: '50' },
  ];
  for (const { want, text, image } of cases) {
    const request = { text, image, threadId: codex.thread, model, effort: 'low' };
    const { text: response, status } = await exchange(codex, request);
    console.log(JSON.stringify({ response, status }));
    assert.equal(response.trim(), want);
  }
  const task = 'Write a very detailed 3000-word overview of sorting algorithms.';
  const stop = await exchange(codex, { text: task, threadId: codex.thread, model, effort: 'low' }, true);
  assert.equal(codex.busy, false);
  console.log('PASS: image input, streamed answer, conversation continuity, stop race (' + stop.status + ')');
}

void runCheck(codex, verify, { timeout: 'Smoke test timed out', exit: true });
