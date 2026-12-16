// Opt-in live check. Uses the selected provider's model allowance.
const { exchange, defaultModel, testImage, saveReport, runCheck, workDirectory } = require('../helpers/smoke-session.cjs');
const assert = require('node:assert/strict');
const { ProviderClient, routeRequest, routeState } = require('../../src/providers/index.cjs');

const folder = workDirectory('provider-smoke');
const backend = new ProviderClient(folder);
const provider = process.argv[2] || 'codex';

async function verify() {
  const origin = provider === 'codex' ? 'claude' : 'codex';
  const dialogue = { messages: [
    { role: 'user', text: 'The project codename is HARBOR. Keep it for our next exchange.' },
    { role: 'assistant', text: 'I have saved the codename.', provider: origin },
  ] };
  const model = defaultModel(await backend.connect(provider));
  const results = [];
  const cases = [
    ['Return only the project codename from our previous exchange.', 'HARBOR'],
    ['Transcribe the two digits in the picture without any other text.', '42', testImage],
    ['Increase the previous value by 8. Give only the total.', '50'],
  ];
  for (const [prompt, expected, image] of cases) {
    const images = image ? [{ path: image }] : [];
    const payload = { prompt, images, historyEnd: dialogue.messages.length };
    const request = routeRequest(dialogue, provider, payload);
    const instructions = 'Follow the requested output format. Keep replies concise.';
    const { text, accepted } = await exchange(backend, { ...request, model, effort: 'low', instructions });
    dialogue.messages.push({ role: 'user', prompt, images }, { role: 'assistant', text, provider });
    const route = routeState(dialogue, provider);
    route.threadId = accepted.threadId;
    route.through = dialogue.messages.length;
    results.push(text.trim());
    assert.equal(results.at(-1), expected);
  }

  const { threadId } = routeState(dialogue, provider);
  const text = 'Write a 3000-word tutorial on how database query planners compare execution plans.';
  await exchange(backend, { threadId, model, text }, true);
  saveReport(folder, provider + '.json', { provider, model, status: 'passed', results });
  console.log(`PASS: ${provider} recalled the project, read the picture, used its value and handled a stop request.`);
}

void runCheck(backend, verify, { timeout: 'Provider check exceeded its deadline', exit: true, brief: true });
