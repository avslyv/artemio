const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { APP_VERSION } = require('../shared/branding.cjs');
const { baseURL, digest, downloadUpdate } = require('./update-feed.cjs');

function createUpdates({ dataDir, uiFixture }, parts, { app, shell, autoUpdater }) {
  const state = { phase: 'disabled', version: APP_VERSION };
  let config, timer, pending, nativeReady = false, started = false, controller;
  const set = (phase, next = '') => {
    Object.assign(state, { phase, next });
    parts.presentation.update();
  };
  const error = () => set('error');
  function start() {
    if (!app.isPackaged || uiFixture || started) return;
    started = true;
    const file = path.join(process.resourcesPath, 'updates.json');
    if (!fs.existsSync(file)) return;
    try {
      config = JSON.parse(fs.readFileSync(file, 'utf8'));
      const { channel, kind, url } = config;
      if (channel !== [process.platform, process.arch, kind].join('-')) throw new Error();
      const root = baseURL(url);
      if (kind === 'mac') {
        autoUpdater.on('error', error);
        autoUpdater.on('update-not-available', () => set('current'));
        autoUpdater.on('update-available', () => set('downloading'));
        autoUpdater.on('update-downloaded', (_event, _notes, version) => {
          nativeReady = true;
          set('ready', version);
        });
        autoUpdater.setFeedURL({ url: new URL(channel + '.json', root).href, serverType: 'json' });
      }
      state.kind = kind;
      set('idle');
      timer = setInterval(automatic, 6 * 60 * 60 * 1000);
      timer.unref();
      automatic();
    } catch { config = undefined; set('disabled'); }
  }
  function automatic() {
    if (parts.settings.state.preferences.autoUpdates !== false) void check();
  }
  async function check() {
    if (!config || parts.lifecycle.state.quitting || !['idle', 'error', 'current'].includes(state.phase)) return;
    set('checking');
    try {
      if (config.kind === 'mac') { autoUpdater.checkForUpdates(); return; }
      controller = new AbortController();
      pending = await downloadUpdate(config, APP_VERSION, path.join(dataDir, 'updates'),
        AbortSignal.any([controller.signal, AbortSignal.timeout(30 * 60 * 1000)]));
      set(pending ? 'ready' : 'current', pending?.version);
    } catch { error(); }
  }
  function locked() {
    return parts.lifecycle.state.quitting || parts.answers.state.busy || parts.answers.state.requesting ||
      parts.recording.state.sessionRunning || parts.recording.state.audioBusy || parts.recording.pendingAudio() ||
      parts.live.liveStatus() || parts.attachments.state.capturing;
  }
  function launchSetup(file, restart) {
    return new Promise((resolve, reject) => {
      const flags = ['/S', '/ARTEMIOUPDATE'];
      if (!restart) flags.push('/NORESTART');
      const child = spawn(file, flags, { detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
  }

  // Capture eligibility before shutdown resets recording and answer state.
  function onExit() {
    if (state.phase !== 'ready' || config?.kind !== 'setup' || !pending ||
        parts.settings.state.preferences.autoUpdates === false || locked()) return;
    const { file, sha256 } = pending;
    return async () => {
      if (await digest(file) !== sha256) throw new Error('Damaged update.');
      await launchSetup(file, false);
    };
  }

  async function install() {
    if (state.phase !== 'ready' || locked()) return;
    set('installing', state.next);
    try {
      if (nativeReady) {
        if (!await parts.persistence.flush()) throw new Error();
        if (locked()) return set('ready', state.next);
        parts.lifecycle.state.installUpdate = true;
        app.quit();
        return;
      }
      if (!pending || await digest(pending.file) !== pending.sha256) throw new Error();
      if (locked()) return set('ready', state.next);
      if (config.kind === 'setup') {
        if (!await parts.persistence.flush()) throw new Error();
        if (locked()) return set('ready', state.next);
        await launchSetup(pending.file, true);
        app.quit();
      } else {
        if (config.kind === 'deb') {
          if (await shell.openPath(pending.file)) throw new Error();
        } else shell.showItemInFolder(pending.file);
        set('ready', pending.version);
      }
    } catch { error(); }
  }
  return {
    state, start, onExit, stop() { clearInterval(timer); controller?.abort(); },
    restart: () => autoUpdater.quitAndInstall(),
    actions: { 'check-updates': check, 'install-update': install },
  };
}

module.exports = { createUpdates };
