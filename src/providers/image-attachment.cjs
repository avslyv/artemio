const formats = new Map([['8950', 'image/png'], ['ffd8', 'image/jpeg']]);

// Preserve the two-byte signature check used by all three adapters.
function imageMimeType(bytes) {
  return formats.get(bytes.toString('hex', 0, 2));
}

module.exports = { imageMimeType };
