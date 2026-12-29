const { cp, readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { packageSource } = require('./package-source.cjs');

// Artёmio supplies its own path to the user-installed CLI for every SDK query.
// Keep the SDK and its notices, omit the unused optional native executables.
const bundledClaude = /^\/node_modules\/@anthropic-ai\/claude-agent-sdk-(?:darwin|linux|win32)-(?:arm64|x64)(?:-musl)?(?:\/|$)/;

async function copyNotices({ buildPath, platform }) {
  const root = join(__dirname, '..');
  const destination = join(buildPath, 'licenses');
  await cp(join(root, 'licenses/common'), destination, { recursive: true });
  if (platform === 'win32') {
    await cp(join(root, 'licenses/windows'), destination, { recursive: true });
  }
  if (platform === 'darwin') {
    await cp(join(root, 'licenses/macos'), destination, { recursive: true });
    // The ZIP and local installer take only the .app. Electron places both
    // files beside Electron.app, four levels above the app source directory.
    const runtime = join(buildPath, '../../../..');
    await cp(join(runtime, 'LICENSE'), join(destination, 'Electron-LICENSE.txt'));
    await cp(join(runtime, 'LICENSES.chromium.html'), join(destination, 'LICENSES.chromium.html'));
  }
  for (const name of ['LICENSE', 'COPYRIGHT.md', 'THIRD_PARTY_NOTICES.md']) {
    await cp(join(root, name), join(buildPath, name));
  }

  // The extension also leaves the app as a folder or CRX.
  const icons = 'src/renderer/panel/diagram-icons.LICENSE.txt';
  const extensionNotice = 'src/renderer/browser-extension/NOTICE.txt';
  const extensionLicense = 'src/renderer/browser-extension/LICENSE';
  const copies = [
    [icons, icons],
    [extensionNotice, extensionNotice],
    ['LICENSE', 'LICENSE'],
    [extensionLicense, extensionLicense],
    ['licenses/common/NOTICE.md', 'licenses/NOTICE.md'],
  ];
  for (const [source, target] of copies) {
    const expected = await readFile(join(root, source));
    const included = await readFile(join(buildPath, target));
    if (!expected.equals(included)) throw new Error('Packaged notice differs from source: ' + target);
  }
  await packageSource(buildPath, { includeTinyAsr: platform !== 'linux' });
}

module.exports = { bundledClaude, copyNotices };
