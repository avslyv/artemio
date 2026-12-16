const { app, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { APP_NAME } = require('../shared/branding.cjs');
const { importLegacyHistory } = require('./history-migration.cjs');
const { resolveLocale } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');

function createLifecycle(environment, parts) {
  const { applicationAudio, dataDir, importFrom, root, uiFixture } = environment;
  const lifecycleState = parts.lifecycle.state;
  const settingsState = parts.settings.state;
  let historyReady = false;

  Object.assign(lifecycleState, {
    quitting: false,
    readyToQuit: false,
  });

  function bindEvents() {
    parts.answers.bindProviderEvents();
    parts.recording.bindRecordingEvents();
  }

  async function startReady() {
    const systemLocale = resolveLocale(...(app.getPreferredSystemLanguages?.() || []), app.getLocale?.());
    settingsState.preferences.uiLocale = systemLocale;
    if (!app.isPackaged) app.dock?.setIcon(path.join(root, 'assets', 'artemio.png'));
    if (importFrom) await importLegacyHistory(path.resolve(importFrom), dataDir);
    for (const folder of ['images', 'workspace']) {
      await fs.mkdir(path.join(dataDir, folder), { recursive: true });
    }
    await parts.providers.loadApiSettings();
    await parts.persistence.restoreHistory({ applicationAudio, systemLocale });
    if (lifecycleState.quitting) return;
    historyReady = true;
    parts.recording.preparePermissionOnboarding();
    await parts.materials.loadMaterials();
    parts.windows.initializeTheme();
    parts.providers.initializeProvider(parts.sessions.restoreActiveSession());
    parts.recording.initializeAudio();
    bindEvents();
    await parts.windows.initializeWindows();
    if (uiFixture) parts.windows.showWindow();
    else parts.windows.openDashboard();
    await parts.shortcuts.initializeShortcuts();

    if (uiFixture) {
      parts.providers.usePreviewConnection();
      parts.sessions.seedPreview();
      parts.presentation.update();
    } else if (!parts.recording.state.permissionsOnboarding) activateServices();
  }

  function activateServices() {
    if (!historyReady || uiFixture || lifecycleState.quitting || lifecycleState.activated) return;
    lifecycleState.activated = true;
    parts.updates.start();
    if (settingsState.preferences.speechToText !== 'codex') void parts.actions.action('download-speech-model');
    void parts.providers.connect();
  }

  function beforeQuit(event) {
    if (lifecycleState.readyToQuit) return;
    event.preventDefault();
    if (lifecycleState.quitting) return;
    const installOnExit = parts.updates.onExit();
    lifecycleState.quitting = true;

    parts.updates.stop();
    parts.presentation.cancelPendingUpdate();
    parts.attachments.clearFileMentionSearch();
    parts.answers.closeAnswerWork();
    const live = parts.live.endLive();
    parts.shortcuts.closeShortcuts();
    const windowLog = parts.windows.closeWindowResources();
    const audio = parts.recording.closeRecording();
    parts.materials.closeMaterials();
    const finishChat = async () => {
      let timeout;
      try {
        await Promise.race([live, new Promise(resolve => { timeout = setTimeout(resolve, 2000); })]);
      } finally {
        clearTimeout(timeout);
        parts.providers.disconnectProvider();
      }
      return historyReady && await parts.persistence.flush();
    };
    void Promise.allSettled([finishChat(), windowLog, audio]).then(async results => {
      if (installOnExit && results[0].value && results.every(result => result.status === 'fulfilled')) {
        // On failure the original app stays installed and the next check retries.
        await installOnExit().catch(() => {});
      }
    }).finally(() => {
      lifecycleState.readyToQuit = true;
      if (lifecycleState.installUpdate) parts.updates.restart();
      else app.quit();
    });
  }

  function start() {
    const open = () => parts.windows.openDashboard();
    if (app.requestSingleInstanceLock()) {
      app.on('second-instance', open);
      app.whenReady().then(startReady).catch(error => {
        dialog.showErrorBox(APP_NAME, parts.presentation.ui('Could not open Artёmio. {detail}', { detail: errorNotice(error) }));
        app.quit();
      });
    } else app.quit();

    parts.ipc.registerHandlers();
    app.on('activate', open);
    app.on('before-quit', beforeQuit);
    app.on('window-all-closed', () => app.quit());
  }

  return {
    bindEvents, start, activateServices,
  };
}

module.exports = { createLifecycle };
