const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');
const { RATE, decodePcm, writeWav } = require('../pcm.cjs');

const runFile = promisify(execFile);
const FRAME_BYTES = RATE * 2 / 50;
const QUIET_SECONDS = 0.9;
const QUIET_SAMPLES = RATE * QUIET_SECONDS;
const emit = message => process.stdout.write(`${JSON.stringify(message)}\n`);

async function pulse(args) {
  try {
    const { stdout } = await runFile('pactl', args, { timeout: 5000 });
    return stdout.trim();
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install the PulseAudio tools (pactl and parec) to record audio on Linux.');
    throw new Error('Could not connect to PulseAudio or PipeWire. Check your Linux sound settings and try again.');
  }
}

async function microphones() {
  const sources = JSON.parse(await pulse(['--format=json', 'list', 'sources']));
  return sources.filter(source => !source.name.endsWith('.monitor'))
    .map(source => ({ id: source.name, name: source.description || source.name }));
}

async function selectedMicrophone(preferredId) {
  const [devices, defaultId] = await Promise.all([
    microphones(),
    pulse(['get-default-source']).catch(() => ''),
  ]);
  return devices.find(device => device.id === preferredId)
    || devices.find(device => device.id === defaultId) || devices[0];
}

function openCapture(device) {
  return spawn('parec', ['--raw', `--device=${device}`, '--client-name=Artёmio', '--format=s16le',
    `--rate=${RATE}`, '--channels=1', '--latency-msec=80', '--process-time-msec=20'], { stdio: ['ignore', 'pipe', 'pipe'] });
}

async function checkMicrophone(preferredId) {
  const microphone = await selectedMicrophone(preferredId);
  if (!microphone) return 'no-device';

  const child = openCapture(microphone.id);
  return new Promise(resolve => {
    let receivedAudio = false;
    const timer = setTimeout(() => child.kill('SIGKILL'), 2500);
    child.stderr.resume();
    child.stdout.on('data', () => {
      if (receivedAudio) return;
      receivedAudio = true;
      child.kill();
    });
    child.once('error', () => resolve('unavailable'));
    child.once('close', () => {
      clearTimeout(timer);
      resolve(receivedAudio ? 'available' : 'unavailable');
    });
  });
}

class Segmenter {
  constructor(source, directory, reference) {
    Object.assign(this, { source, directory, reference });
    this.microphone = source === 'Me';
    this.minimumSpeech = RATE * (this.microphone ? 0.16 : 0.1);
    this.remainder = Buffer.alloc(0);
    this.preRoll = [];
    this.frames = [];
    this.voice = this.silence = 0;
  }

  push(chunk) {
    const audio = Buffer.concat([this.remainder, chunk]);
    const now = Date.now() / 1000;
    const first = now - audio.length / (2 * RATE);
    if (this.nextAt === undefined || Math.abs(first - this.nextAt) > 0.25) this.nextAt = first;
    let offset = 0;
    for (; offset + FRAME_BYTES <= audio.length; offset += FRAME_BYTES) {
      this.frame(audio.subarray(offset, offset + FRAME_BYTES));
    }
    this.remainder = audio.subarray(offset);
    this.lastPacket = now;
  }

  frame(pcm) {
    const count = pcm.length / 2;
    const at = this.nextAt;
    this.nextAt += count / RATE;
    if (this.reference) emit({ type: 'reference', at, pcm: pcm.toString('base64') });
    let squares = 0;
    for (let offset = 0; offset < pcm.length; offset += 2) squares += pcm.readInt16LE(offset) ** 2;
    const rms = Math.sqrt(squares / count) / 32768;
    if (at >= (this.nextMeter || 0)) {
      emit({ type: 'level', source: this.source, value: Math.min(1, rms * 8) });
      this.nextMeter = at + 0.15;
    }
    if (!this.directory) return;
    const speech = rms > 0.004;
    this.silence = speech ? 0 : Math.min(QUIET_SAMPLES, this.silence + count);
    if (speech && !this.microphone) this.setSpeaking(true);
    if (!this.frames.length) {
      if (!speech) {
        this.preRoll.push(pcm);
        if (this.preRoll.length > 12) this.preRoll.shift();
        if (this.silence >= QUIET_SAMPLES) this.setSpeaking(false);
        return;
      }
      this.at = at - this.preRoll.length / 50;
      this.frames = this.preRoll;
      this.preRoll = [];
      this.length = this.frames.length * FRAME_BYTES / 2;
    }
    this.frames.push(pcm);
    this.length += count;
    if (speech) {
      this.voice += count;
      this.speechEndedAt = at + count / RATE;
    }
    if (speech && this.voice >= this.minimumSpeech) this.setSpeaking(true);
    if (this.silence >= QUIET_SAMPLES || this.length >= RATE * 16 ||
        (this.length >= RATE * 8 && this.silence >= RATE / 5)) this.flush();
    if (this.silence >= QUIET_SAMPLES) this.setSpeaking(false);
  }

  setSpeaking(active) {
    if ((this.speaking || false) === active) return;
    this.speaking = active;
    emit({ type: 'speech', source: this.source, active });
  }

  flush() {
    if (this.voice >= this.minimumSpeech) {
      const file = path.join(this.directory, `${randomUUID()}.wav`);
      writeFileSync(file, writeWav(decodePcm(Buffer.concat(this.frames))), { mode: 0o600 });
      emit({ type: 'segment', path: file, source: this.source, at: this.at, speechEndedAt: this.speechEndedAt, duration: this.length / RATE, voicedDuration: this.voice / RATE });
    }
    this.frames = [];
    this.length = this.voice = 0;
  }

  flushBuffered() {
    const bytes = this.remainder.length & ~1;
    if (bytes) this.frame(this.remainder.subarray(0, bytes));
    this.remainder = Buffer.alloc(0);
    this.preRoll = [];
    this.flush();
  }

  checkIdle() {
    if (this.lastPacket && Date.now() / 1000 - this.lastPacket >= QUIET_SECONDS) {
      this.flushBuffered();
      this.setSpeaking(false);
      emit({ type: 'level', source: this.source, value: 0 });
      this.lastPacket = this.nextAt = undefined;
    }
  }
}

async function listen(directory, args, source) {
  const mic = args[args.indexOf('--microphone') + 1];
  const inputs = [];
  const commands = createInterface({ input: process.stdin });
  let stopping = false;
  let interval;
  function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(interval);
    commands.close();
    process.stdin.pause();
    for (const { child } of inputs) child.kill();
  }
  function fail(error) {
    if (stopping) return;
    emit({ type: 'error', message: error.message });
    process.exitCode = 1;
    stop();
  }
  commands.on('close', stop);
  commands.on('line', line => {
    if (stopping) return;
    try {
      if (line === 'stop') stop();
      if (line.startsWith('flush:')) {
        for (const { segmenter } of inputs) segmenter.flushBuffered();
        emit({ type: 'flushed', id: line.slice(6) });
      }
    } catch (error) { fail(error); }
  });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  try {
    const [microphone, defaultSink] = await Promise.all([
      source !== 'Computer' && selectedMicrophone(mic),
      source !== 'Me' && pulse(['get-default-sink']).catch(error => {
        if (source) throw error;
        return '';
      }),
    ]);
    if (stopping) return;
    if (!microphone && !defaultSink) throw new Error('No microphone or playback device was found. Check your Linux sound settings.');
    if (microphone) inputs.push(record(microphone.id, 'Me'));
    if (defaultSink) inputs.push(record(`${defaultSink}.monitor`, 'Computer'));
    await Promise.all(inputs.map(({ started }) => started));
    if (stopping) return;
    emit({ type: 'started', backend: 'pulse' });
    interval = setInterval(() => {
      try { for (const { segmenter } of inputs) segmenter.checkIdle(); }
      catch (error) { fail(error); }
    }, 150);
  } catch (error) { fail(error); }

  function record(device, source) {
    const segmenter = new Segmenter(source, directory, !!directory && source === 'Computer' && args.includes('--echo-reference'));
    const child = openCapture(device);
    const started = new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', () => reject(new Error('Install the PulseAudio tools (pactl and parec) to record audio on Linux.')));
    });
    child.stderr.resume();
    child.stdout.on('data', chunk => {
      try { segmenter.push(chunk); }
      catch (error) { fail(error); }
    });
    child.once('close', () => {
      if (!stopping) {
        fail(new Error(source === 'Me'
          ? 'Could not record the microphone. Check your Linux sound settings and try again.'
          : 'Could not record system audio. Check your Linux sound settings and try again.'));
      }
      try { segmenter.flushBuffered(); }
      catch (error) { if (!process.exitCode) emit({ type: 'error', message: error.message }); }
    });
    return { child, segmenter, started };
  }
}

async function main([command, argument, ...args]) {
  if (command === '--devices') {
    emit({ microphones: await microphones() });
    return;
  }
  if (command === '--check-microphone') {
    emit({ status: await checkMicrophone(argument) });
    return;
  }
  if (command === '--listen' && argument) {
    await listen(path.resolve(argument), args);
    return;
  }
  if (command === '--meter' && (argument === 'Me' || argument === 'Computer')) {
    await listen(null, args, argument);
    return;
  }
  throw new Error('Expected --devices, --check-microphone or --listen.');
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
