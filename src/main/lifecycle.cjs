const { app, dialog, shell, systemPreferences } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { APP_NAME, BUNDLE_ID } = require('../shared/branding.cjs');
const { isCommand, createDesktopDispatcher, desktopActions, desktopPage, linkStartMenuShortcut } = require('./desktop-actions.cjs');
const { importLegacyHistory } = require('./history-migration.cjs');
const { resolveLocale } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');
const { startRestartMonitor } = require('./restart-monitor.cjs');
const { startRunner } = require('./krunner.cjs');
const { launchName, bindWindowTitle } = require('./process-name.cjs');
const { scheduleTokenizerWarmup } = require('../conversation/context-budget.cjs');

function createLifecycle(environment, parts) {
  const { applicationAudio, dataDir, importFrom, root, uiFixture } = environment;
  const lifecycleState = parts.lifecycle.state;
  const settingsState = parts.settings.state;
  let historyReady = false;
  let windowsReady = false;
  let stopMonitor;
  let stopRunner;
  let cliServer;
  let initialPage = desktopPage(process.argv);
  const dispatch = createDesktopDispatcher(parts, dialog);
  let intentSubscription;

  Object.assign(lifecycleState, {
    quitting: false,
    readyToQuit: false,
  });

  function bindEvents() {
    parts.answers.bindProviderEvents();
    parts.recording.bindRecordingEvents();
  }

  async function startReady() {
    if (environment.windows && app.isPackaged) linkStartMenuShortcut(shell, environment.appDataDir, environment.launcherPath);
    const systemLocale = resolveLocale(...(app.getPreferredSystemLanguages?.() || []), app.getLocale?.());
    settingsState.preferences.uiLocale = systemLocale;
    if (!app.isPackaged) app.dock?.setIcon(path.join(root, 'assets', 'artemio.png'));
    if (importFrom) await importLegacyHistory(path.resolve(importFrom), dataDir);
    for (const folder of ['images', 'workspace']) {
      await fs.mkdir(path.join(dataDir, folder), { recursive: true });
    }
    await parts.providers.loadApiSettings();
    await parts.mcp.load();
    if (!uiFixture) await parts.sync.loadSync();
    await parts.webhooks.load();
    await parts.persistence.restoreHistory({ applicationAudio, systemLocale });
    if (!uiFixture) await parts.backgroundTasks?.loadTasks().catch(parts.presentation.report);
    if (lifecycleState.quitting) return;
    const name = launchName(app, settingsState.preferences, process);
    if (name.relaunch) {
      lifecycleState.quitting = true;
      try { await parts.persistence.closeHistory(); }
      finally { app.exit(0); }
      return;
    }
    lifecycleState.launchName = name;
    if (name.title) app.on('browser-window-created', (_, window) => bindWindowTitle(window, name.title));
    historyReady = true;
    parts.recording.preparePermissionOnboarding();
    await parts.materials.loadMaterials();
    parts.windows.initializeTheme();
    const newChat = settingsState.preferences.startupView === 'new-chat' && !uiFixture && !initialPage &&
      !parts.recording.state.permissionsOnboarding && !parts.recovery.hasPendingRecovery();
    parts.providers.initializeProvider(parts.sessions.restoreActiveSession({ newChat }));
    parts.recording.initializeAudio();
    bindEvents();
    await parts.windows.initializeWindows();
    if (lifecycleState.quitting) return;
    windowsReady = true;
    if (!uiFixture) scheduleTokenizerWarmup(() =>
      !lifecycleState.quitting && !parts.recording.state.listening && !parts.recording.state.audioBusy &&
      !parts.recording.pendingAudio() && !parts.answers.state.busy && !parts.answers.state.requesting && !parts.live.liveStatus());
    parts.screenContext.initialize();
    if (uiFixture) parts.windows.showWindow();
    else {
      const restored = parts.recovery.startRecovery();
      if (isCommand(initialPage)) navigate(initialPage);
      else if (!restored) parts.windows.openInitialWindow(initialPage);
      else if (initialPage) parts.windows.openDashboard(initialPage);
      stopMonitor = startRestartMonitor({ app, environment, onShutdown: parts.recovery.finishRecovery });
      void parts.sessions.historyMeaning.start();
      parts.persistence.save();
    }
    await parts.shortcuts.initializeShortcuts();

    if (uiFixture) {
      parts.providers.usePreviewConnection();
      parts.sessions.seedPreview();
      parts.presentation.update();
    } else if (!parts.recording.state.permissionsOnboarding) activateServices();
    // Only the initial launch can opt in. A second instance cannot enable
    // terminal access to a running profile.
    if (!lifecycleState.quitting && process.argv.includes('--enable-cli')) {
      const { startServer } = require('../cli/connection.cjs');
      const { runCommand } = require('./cli-commands.cjs');
      cliServer = startServer(dataDir, (argv, signal) => runCommand(parts, argv, signal))
        .catch(error => { console.error('Could not start Artёmio CLI.', error.code); });
    }
  }

  function updateRunner() {
    if (environment.desktop !== 'kde' || uiFixture) return;
    if (settingsState.preferences.krunnerSearch && !lifecycleState.quitting) {
      stopRunner ??= startRunner(parts);
    } else {
      stopRunner?.();
      stopRunner = undefined;
    }
  }

  function activateServices() {
    if (!historyReady || uiFixture || lifecycleState.quitting || lifecycleState.activated) return;
    lifecycleState.activated = true;
    updateRunner();
    parts.updates.start();
    if (settingsState.preferences.speechToText !== 'codex') void parts.actions.action('download-speech-model');
    const connection = parts.providers.connect();
    void Promise.resolve(connection).then(parts.sync.startSync, parts.sync.startSync);
    void parts.recording.recoverPendingAudio();
    void parts.recovery.resumeMedia(connection).catch(parts.presentation.report);
  }

  let finishingEdits = false;
  async function requestQuit({ interactive = true, update } = {}) {
    if (lifecycleState.quitting || finishingEdits) return false;
    if (windowsReady) {
      finishingEdits = true;
      try {
        if (!await parts.ipc.flushEdits()) {
          if (!interactive) return false;
          const { ui } = parts.presentation;
          const { response } = await dialog.showMessageBox({
            type: 'warning', message: ui('Some changes could not be saved. Quit anyway?'),
            buttons: [ui('Cancel'), ui('Quit Artёmio')], defaultId: 0, cancelId: 0,
          });
          if (response !== 1) return false;
        }
      } finally {
        finishingEdits = false;
      }
    }
    // Editing and the quit dialog can outlast an idle period. Only this
    // accepted quit may use the installer supplied by the update action.
    if (update?.locked()) return false;
    stopMonitor?.();
    stopRunner?.();
    parts.recovery.finishRecovery();
    const installOnExit = update?.install ?? parts.updates.onExit();
    lifecycleState.quitting = true;
    if (intentSubscription !== undefined) systemPreferences.unsubscribeLocalNotification(intentSubscription);

    parts.updates.stop();
    parts.screenContext.reset();
    parts.presentation.cancelPendingUpdate();
    parts.attachments.clearFileMentionSearch();
    parts.tracker.reset();
    const tasks = parts.backgroundTasks.close();
    parts.mcp.close();
    const sync = parts.sync.stopSync();
    parts.webhooks.reset();
    parts.answers.closeAnswerWork();
    const live = parts.live.endLive();
    parts.shortcuts.closeShortcuts();
    const windowLog = parts.windows.closeWindowResources();
    const audio = parts.recording.closeRecording();
    // An interrupted download can still be rolling back staged knowledge files.
    const materials = Promise.resolve(sync).catch(() => {}).then(() => parts.materials.closeMaterials());
    const finishChat = async () => {
      let timeout;
      try {
        await Promise.race([Promise.allSettled([live, tasks, sync]), new Promise(resolve => { timeout = setTimeout(resolve, 2000); })]);
      } finally {
        clearTimeout(timeout);
        await parts.providers.disconnectProvider();
      }
      try { return historyReady && await parts.persistence.flush(); }
      finally { await parts.persistence.closeHistory(); }
    };
    void Promise.allSettled([finishChat(), windowLog, audio, materials]).then(async results => {
      // Keep the connection alive long enough to acknowledge a CLI quit.
      const closeCli = await cliServer;
      if (closeCli) await closeCli().catch(() => {});
      if (installOnExit) {
        const saved = Boolean(results[0].value && results.every(result => result.status === 'fulfilled'));
        // Even a failed shutdown must discard a staged Mac bundle.
        await installOnExit(saved).catch(() => {});
      }
    }).finally(() => {
      lifecycleState.readyToQuit = true;
      if (lifecycleState.installUpdate) parts.updates.restart();
      else app.quit();
    });
    return true;
  }

  function navigate(page) {
    if (lifecycleState.quitting) return;
    if (windowsReady && isCommand(page)) return dispatch(page).catch(parts.presentation.report);
    if (windowsReady) parts.windows.openDashboard(page);
    else if (page) initialPage = page;
  }

  function start() {
    if (app.requestSingleInstanceLock()) {
      if (environment.windows && app.isPackaged) app.setAppUserModelId(BUNDLE_ID);
      if (environment.macOS && app.isPackaged) {
        intentSubscription = systemPreferences.subscribeLocalNotification(BUNDLE_ID + '.open-dashboard', (_, info) => {
          if (desktopActions.some(action => action.page === info?.page)) navigate(info.page);
        });
      }
      app.on('second-instance', (_event, argv) => {
        if (argv.includes('--artemio-restarted')) return;
        navigate(desktopPage(argv));
      });
      app.whenReady().then(startReady).catch(error => {
        dialog.showErrorBox(APP_NAME, parts.presentation.ui('Could not open Artёmio. {detail}', { detail: errorNotice(error) }));
        app.quit();
      });
    } else app.quit();

    parts.ipc.registerHandlers();
    app.on('activate', () => { if (windowsReady) parts.windows.openDashboard(); });
    app.on('before-quit', event => {
      if (lifecycleState.readyToQuit) return;
      event.preventDefault();
      return requestQuit();
    });
    app.on('window-all-closed', () => app.quit());
  }

  return {
    bindEvents, start, activateServices, requestQuit, updateRunner, navigate,
  };
}

module.exports = { createLifecycle };
