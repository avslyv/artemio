const RATE = 16000;

function decodePcm(buffer) {
  const samples = new Float32Array(buffer.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(2 * i) / 32768;
  return samples;
}

function readWav(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Expected WAV audio');
  }
  let validFormat = false;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > bytes.length) break;
    if (type === 'fmt ' && size >= 16) {
      validFormat = bytes.readUInt16LE(start) === 1 && bytes.readUInt16LE(start + 2) === 1
        && bytes.readUInt32LE(start + 4) === RATE && bytes.readUInt16LE(start + 14) === 16;
    }
    if (type === 'data' && validFormat) return decodePcm(bytes.subarray(start, start + size));
    offset = start + size + (size % 2);
  }
  throw new Error('Use a mono WAV recording with 16-bit PCM audio at 16 kHz.');
}

function writeWav(samples) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buffer.writeInt16LE(Math.round(Math.min(32767, Math.max(-32768, samples[i] * 32768))), 44 + 2 * i);
  }
  return buffer;
}

module.exports = { RATE, decodePcm, readWav, writeWav };
