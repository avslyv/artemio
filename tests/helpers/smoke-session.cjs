// Shared by the opt-in live checks. Importing the module never opens an account.
const { once } = require('node:events');
const { resolve } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const assert = require('node:assert/strict');

function workDirectory(name) {
  const folder = resolve(__dirname, '../../.build', name);
  mkdirSync(folder, { recursive: true });
  return folder;
}

const testImage = resolve(__dirname, '../../.build/test-screen.png');
const saveReport = (folder, name, data) => writeFileSync(resolve(folder, name), JSON.stringify(data, null, 2));

async function runCheck(client, scenario, { ms = 120000, timeout, exit = false, brief = false } = {}) {
  const timer = setTimeout(() => {
    client.disconnect();
    if (timeout) console.error(timeout);
    process.exitCode = 1;
    if (exit) process.exit(1);
  }, ms);
  try {
    return await scenario();
  } catch (error) {
    process.exitCode = 1;
    console.error(brief ? error.message : error);
  } finally {
    clearTimeout(timer);
    client.disconnect();
  }
}

async function exchange(client, request, interrupt = false) {
  // Register before sending so even a synchronous completion is observed.
  const chunks = [];
  const append = chunk => chunks.push(chunk);
  const controller = new AbortController();
  const completion = once(client, 'completed', { signal: controller.signal });
  completion.catch(() => {});
  if (!interrupt) client.on('delta', append);
  try {
    const accepted = await client.ask(request);
    if (interrupt) await client.interrupt();
    const [turn] = await completion;
    if (interrupt) assert.ok(turn.status === 'interrupted' || turn.status === 'completed');
    else assert.equal(turn.status, 'completed', turn.error?.message);
    return { text: chunks.join(''), accepted, status: turn.status };
  } finally {
    controller.abort();
    if (!interrupt) client.off('delta', append);
  }
}

function defaultModel(connection) {
  const models = connection.models;
  return models.find(item => item.isDefault)?.model || models[0].model;
}

module.exports = { workDirectory, testImage, saveReport, runCheck, exchange, defaultModel };
