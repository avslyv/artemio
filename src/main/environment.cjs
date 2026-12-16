const { app } = require('electron');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { APP_NAME, CAPTURE_BINARY } = require('../shared/branding.cjs');

function createEnvironment() {
  const runFile = promisify(execFile);
  const windows = process.platform === 'win32';
  const macOS = process.platform === 'darwin';
  const linux = process.platform === 'linux';
  const wayland = linux && !!process.env.WAYLAND_DISPLAY && app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
  const applicationAudio = macOS || (windows && Number(os.release().split('.')[2]) >= 20348);
  // Keep shortcut positions stable across keyboard layouts on macOS.
  if (macOS) app.commandLine.appendSwitch('disable-features', 'LayoutAwareGlobalHotkeys');
  app.setName(APP_NAME);
  const appDataDir = app.getPath('appData');
  const dataOverride = process.env.ARTEMIO_DATA_DIR;
  const importFrom = dataOverride ? undefined : process.env.ARTEMIO_IMPORT_FROM;
  app.setPath('userData', dataOverride || path.join(appDataDir, APP_NAME));
  const root = path.resolve(__dirname, '../..');
  const rendererDir = path.join(root, 'src', 'renderer');
  const webPreferences = {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
  const python = app.isPackaged && macOS
    ? path.join(process.resourcesPath, 'python', 'bin', 'python3.12')
    : path.join(root, '.venv', 'bin', 'python');
  const dataDir = app.getPath('userData');
  const launchFolder = process.cwd?.();
  const captureBinary = linux ? process.execPath : windows
    ? path.join(app.isPackaged ? process.resourcesPath : path.join(root, '.build', 'windows', `capture-${process.arch}`), `${CAPTURE_BINARY}.exe`)
    : path.join(app.isPackaged ? process.resourcesPath : path.join(root, '.build'), CAPTURE_BINARY);
  const captureLaunch = linux ? {
    args: [path.join(root, 'src', 'speech', 'workers', 'capture-linux.cjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  } : {};
  const uiFixture = process.argv.includes('--ui-fixture');
  return { runFile, windows, macOS, linux, wayland, applicationAudio, appDataDir, importFrom, root, rendererDir, webPreferences, python, dataDir, launchFolder, captureBinary, captureLaunch, uiFixture };
}

module.exports = { createEnvironment };
