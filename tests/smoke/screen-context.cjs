// Opt-in live check. Uses the configured Codex account and the supplied test screenshot.
const { runCheck, workDirectory, exchange, saveReport } = require('../helpers/smoke-session.cjs');
const { CodexClient } = require('../../src/providers/codex/client.cjs');
const prompts = require('../../src/conversation/prompts.cjs');
const assert = require('node:assert/strict');

const screenshot = process.argv[2];
if (!screenshot) throw new Error('Provide a screenshot of the Invert Binary Tree problem.');
const folder = workDirectory('screen-context-smoke');
const codex = new CodexClient(folder);
const question = 'Compare a stack with a queue. Which item comes out of each one first?';
const session = { transcript: [{ source: 'Computer', text: question, at: Date.now() / 1000 }], notes: '' };
const mode = prompts.defaultModes().find(item => item.id === 'interview');

async function verify() {
  const scenarios = [
    { kind: 'latest', text: '', tier: 'default' },
    { kind: 'screen', text: 'Write the solution to the programming task shown in the image.', image: screenshot, tier: 'priority' },
  ];
  const replies = [];
  await codex.connect();
  for (const { kind, text, image, tier } of scenarios) {
    const built = prompts.buildRequest({ text, session, mode, kind, hasImage: !!image });
    const request = {
      threadId: replies.at(-1)?.threadId, instructions: built.instructions, text: built.prompt, image,
      model: 'gpt-6.1-sol', effort: 'low', serviceTier: tier,
    };
    const start = Date.now();
    const reply = await exchange(codex, request);
    session.sentTranscriptKeys = (session.sentTranscriptKeys || []).concat(built.transcriptKeys);
    replies.push({ kind, text: reply.text, threadId: codex.thread, requestedTier: tier,
      elapsedMs: Date.now() - start, context: built.context });
  }
  const [voice, screen] = replies;
  assert.equal(voice.threadId, screen.threadId);
  assert.equal(screen.context.transcriptCount, 0);
  assert.match(voice.text, /LIFO|last\W+in\W+first\W+out/i);
  assert.match(screen.text, /invertTree/);
  assert.doesNotMatch(screen.text, /connecting it|your.*stack.*queue|a stack is|a queue is/i);
  saveReport(folder, 'result.json', replies);
  console.log(JSON.stringify(replies, null, 2));
}

void runCheck(codex, verify);
