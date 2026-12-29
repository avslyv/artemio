const { app } = require('electron');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { APP_NAME, CAPTURE_BINARY } = require('../shared/branding.cjs');
const { waylandPanel } = require('./windows/wayland-panel.cjs');
const { linuxDesktop } = require('./windows/linux-desktop.cjs');
const { windowsLauncher } = require('./process-name.cjs');

function createEnvironment() {
  const runFile = promisify(execFile);
  const windows = process.platform === 'win32';
  const macOS = process.platform === 'darwin';
  const linux = process.platform === 'linux';
  const desktop = linux ? linuxDesktop(process.env) : undefined;
  const ozone = linux && app.commandLine.getSwitchValue('ozone-platform');
  const wayland = linux && !!process.env.WAYLAND_DISPLAY && ozone !== 'x11';
  // Keep the Wayland capture portal. Prefer XWayland for pointer tracking
  // when available, unless the user explicitly selected a backend.
  const preferNative = (!ozone || ozone === 'auto') && process.env.ARTEMIO_WAYLAND === 'native';
  const xwayland = wayland && !preferNative && !!process.env.DISPLAY && (!ozone || ozone === 'auto');
  if (xwayland) app.commandLine.appendSwitch('ozone-platform', 'x11');
  const nativeWayland = wayland && !xwayland;
  if (nativeWayland && (!ozone || ozone === 'auto')) app.commandLine.appendSwitch('ozone-platform', 'wayland');
  const panelSurface = nativeWayland && waylandPanel(app, process.env);
  const windowsBuild = windows ? Number(os.release().split('.')[2]) : 0;
  const applicationAudio = macOS || windowsBuild >= 20348;
  const supportsBackdrop = windowsBuild >= 22621;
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
  const tinyAsrWorker = path.join(app.isPackaged ? process.resourcesPath : path.join(root, '.build'), windows ? 'tinyasr-worker.exe' : 'tinyasr-worker');
  const captureLaunch = linux ? {
    args: [path.join(root, 'src', 'speech', 'workers', 'capture-linux.cjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  } : {};
  const uiFixture = process.argv.includes('--ui-fixture');
  const launcherPath = windows && app.isPackaged ? windowsLauncher(process.execPath) : process.execPath;
  return { runFile, panelSurface, snapLayouts: windowsBuild >= 22000, windows, macOS, linux, desktop, wayland, nativeWayland, applicationAudio, supportsBackdrop, appDataDir, importFrom, root, rendererDir, webPreferences, python, dataDir, launchFolder, launcherPath, captureBinary, captureLaunch, uiFixture, tinyAsrWorker };
}

module.exports = { createEnvironment };
