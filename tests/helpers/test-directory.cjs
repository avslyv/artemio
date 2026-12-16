const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, rm } = require('node:fs/promises');

async function testDirectory(t, purpose) {
  const prefix = join(tmpdir(), 'artemio-' + purpose + '-');
  const folder = await mkdtemp(prefix);
  t.after(() => rm(folder, { force: true, recursive: true }));
  return folder;
}

module.exports = testDirectory;
