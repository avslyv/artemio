const { createInterface } = require('node:readline');

// Tool stdout can mix diagnostics with JSON. Only structured frames are delivered.
function decodeFrame(line) {
  try {
    const value = JSON.parse(line);
    if (value !== null && typeof value === 'object') return value;
  } catch {
    // Drop this line and keep the stream open for subsequent frames.
  }
}

function readJsonLines(input, receive) {
  const reader = createInterface({ input, crlfDelay: Infinity });
  return reader.on('line', raw => {
    const frame = decodeFrame(raw);
    if (frame !== undefined) receive(frame);
  });
}

module.exports = { readJsonLines };
