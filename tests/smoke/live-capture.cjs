// Explicit check with known speech. Only counts from the active session are printed.
const { setTimeout: wait } = require('node:timers/promises');
const { readFile } = require('node:fs/promises');
const { homedir } = require('node:os');
const { join } = require('node:path');

async function check(expression, source) {
  const pattern = new RegExp(expression || 'college|graduation|three stories|connecting the dots', 'i');
  const file = join(homedir(), 'Library/Application Support/Artёmio/history.json');
  const end = Date.now() + 25000;
  for (;;) {
    const { sessions: [current] } = JSON.parse(await readFile(file, 'utf8'));
    const words = [];
    for (const segment of current.transcript) {
      if (segment.source === source) words.push(segment.text);
    }
    const count = words.length + ' ' + source + ' segments; ';
    if (words.length >= 2 && pattern.test(words.join(' '))) {
      console.log('PASS: ' + count + 'expected speech recognized.');
      return;
    }
    await wait(500);
    if (Date.now() >= end) throw new Error('Live capture failed: ' + count + 'expected speech not recognized.');
  }
}

check(process.argv[2], process.argv[3] || 'Computer').catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
