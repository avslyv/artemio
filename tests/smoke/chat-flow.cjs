// Opt-in live check. Uses the configured Codex account.
const { exchange, defaultModel, workDirectory, testImage, saveReport, runCheck } = require('../helpers/smoke-session.cjs');
const assert = require('node:assert/strict');
const prompts = require('../../src/conversation/prompts.cjs');
const { CodexClient } = require('../../src/providers/codex/client.cjs');

const folder = workDirectory('chat-flow-smoke');
const codex = new CodexClient(folder);

async function verify() {
  const mode = prompts.defaultModes()[0];
  const session = { transcript: [], sentTranscriptKeys: [] };
  const model = defaultModel(await codex.connect());
  const results = [];
  let threadId;
  async function check(text, expected, images = []) {
    const built = prompts.buildRequest({ mode, session, text, hasImage: Boolean(images.length) });
    const { prompt, instructions, transcriptKeys } = built;
    const turn = await exchange(codex, { threadId, text: prompt, images, model, effort: 'low', instructions });
    if (threadId) assert.equal(codex.thread, threadId);
    else threadId = codex.thread;
    session.sentTranscriptKeys.push(...transcriptKeys);
    const row = { input: prompt, imageCount: images.length, threadId, response: turn.text };
    results.push(row);
    console.log(JSON.stringify(row));
    if (typeof expected === 'string') assert.equal(turn.text.trim(), expected);
    else assert.match(turn.text.trim(), expected);
  }
  const first = 'Save the project codeword CEDAR. I will send two pictures. ' +
    'Reply with exactly WAIT for each picture, including the second. I will ask for the total afterwards.';
  await check(first, 'WAIT', [testImage]);
  await check('', 'WAIT', [testImage]);
  await check('Total the values from both pictures now. Return just the number.', '84');

  mode.instructions = 'Start each short reply with MODE-B and a space, then give the answer.';
  session.transcript.push({
    text: 'Which codeword did I give you for this project?',
    at: Date.now() / 1000,
    id: 'voice',
    source: 'Computer',
  });
  await check('', /MODE-B.*CEDAR/s);
  codex.disconnect();
  await codex.connect();
  await check('Remind me of the total from the pictures.', /MODE-B.*84/s);
  saveReport(folder, 'result.json', { status: 'passed', results });
  console.log('PASS: one Codex thread retained the two pictures and project codeword across the mode change and reconnect.');
}

void runCheck(codex, verify, { ms: 180000, timeout: 'Timed out' });
