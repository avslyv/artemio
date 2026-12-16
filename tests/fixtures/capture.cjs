#!/usr/bin/env node
const { join } = require('node:path');
const { createInterface } = require('node:readline');

const args = process.argv.slice(2);
const value = key => args[args.indexOf(key) + 1];
const scenario = value('--microphone');
const publish = event => process.stdout.write(JSON.stringify(event) + '\n');
const crash = () => process.kill(process.pid, 'SIGKILL');

function start() {
  if (scenario === 'fail') {
    publish({ type: 'error', message: 'Fixture permission denied' });
    process.exit(1);
  }
  publish({ type: 'started' });
  if (scenario === 'crash') setTimeout(crash, 30);
}

function speech() {
  for (const active of [true, false]) {
    for (const source of ['Me', 'Computer']) publish({ type: 'speech', source, active });
  }
}

function handle(line) {
  const divider = line.indexOf(':');
  if (divider < 0) return process.exit(0);
  switch (line.slice(0, divider)) {
    case 'mic-pcm':
      publish({ type: 'level', source: 'Me', value: 0.1 });
      break;
    case 'flush': {
      if (scenario === 'flush-crash') return crash();
      const path = join(value('--listen'), 'flush.wav');
      publish({ type: 'segment', path, source: 'Computer', at: 1 });
      publish({ type: 'flushed', id: line.slice(divider + 1) });
      break;
    }
    default:
      process.exit(0);
  }
}

if (scenario !== 'hang') setTimeout(start, scenario === 'fail' ? 30 : 60);
if (scenario === 'speech-events') setTimeout(speech, 80);
createInterface({ input: process.stdin }).on('line', handle);
