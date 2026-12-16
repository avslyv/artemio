const { app, BrowserWindow, ipcMain, screen, dialog, nativeTheme, shell } = require('electron');
const path = require('node:path');
const { URL } = require('node:url');
const { APP_NAME, APP_VERSION } = require('../shared/branding.cjs');
const { createWindowMenus } = require('./window-menus.cjs');
const { bindAbout } = require('./about.cjs');
const { DisplayHighlight } = require('./windows/display-highlight.cjs');

const { WindowPrivacy } = require('./windows/privacy.cjs');
const { WindowHealthMonitor } = require('./windows/window-health.cjs');
const { PanelMovement } = require('./windows/panel-movement.cjs');

function createWindows(environment, parts) {
  const { captureBinary, dataDir, linux, macOS, rendererDir, wayland, webPreferences } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;

  Object.assign(windowsState, {
    win: undefined,
    dashboard: undefined,
    about: undefined,
    aboutLoad: undefined,
    privacy: undefined,
    windowHealth: undefined,
    movement: undefined,
    windowsHiddenByShortcut: [],
  });

  const displayHighlight = new DisplayHighlight(BrowserWindow, path.join(rendererDir, 'display-highlight', 'index.html'));
  const menus = createWindowMenus(environment, parts, { showAbout, openDashboard, toggleWindow });
  const { updateApplicationMenu, updateTray } = menus;

  function showWindow(options) {
    if (recordingState.permissionsOnboarding) return openDashboard();
    hideDashboard();
    if (windowsState.privacy) windowsState.privacy.show(options);
    else {windowsState.win.show();if(options?.focus!==false)windowsState.win.focus();}
  }

  function navigateToChat() {
    parts.panelLayout.setCompact(false);
    windowsState.win.webContents.send('navigate', 'chat');
  }

  function toggleWindow() {
    if (recordingState.permissionsOnboarding) return openDashboard();
    if(!windowsState.win.isVisible())hideDashboard();if(windowsState.privacy)windowsState.privacy.toggle();else showWindow();
  }

  function toggleAllWindows() {
    const visibleWindows = [windowsState.win, windowsState.dashboard, windowsState.about].filter(window => window && !window.isDestroyed() && window.isVisible());
    if (attachmentsState.restorePanelAfterCapture && !visibleWindows.includes(windowsState.win) && !visibleWindows.includes(windowsState.dashboard)) {
      visibleWindows.unshift(windowsState.win);
    }
    if (visibleWindows.length) {
      windowsState.windowsHiddenByShortcut = visibleWindows;
      attachmentsState.restorePanelAfterCapture = false;
      displayHighlight.hide();
      for (const window of visibleWindows.toReversed()) window.hide();
      return;
    }

    const windowsToShow = windowsState.windowsHiddenByShortcut.filter(window => !window.isDestroyed());
    windowsState.windowsHiddenByShortcut = [];
    if (windowsToShow.includes(windowsState.dashboard)) openDashboard();
    else if (windowsToShow.includes(windowsState.win) || !windowsToShow.length) {
      if (attachmentsState.capturing && !recordingState.permissionsOnboarding) attachmentsState.restorePanelAfterCapture = true;
      else showWindow();
    }
    if (windowsToShow.includes(windowsState.about)) windowsState.about.show();
  }

  function applyWindowPrivacy(window) {
    if (linux || !window || window.isDestroyed()) return;
    window.setContentProtection(!!settingsState.preferences.contentProtection);
    if (macOS) window.setHiddenInMissionControl(!!settingsState.preferences.contentProtection);
  }

  function applyPrivacy() {
    windowsState.privacy?.apply(settingsState.preferences);
    applyWindowPrivacy(windowsState.dashboard);
    applyWindowPrivacy(windowsState.about);
  }

  function applyAppearance(opacity = settingsState.preferences.panelOpacity) {
    const window = windowsState.win;
    if (!linux && window && !window.isDestroyed()) window.setOpacity(Math.max(35, Math.min(100, opacity)) / 100);
  }

  const windowBackground = () => nativeTheme.shouldUseDarkColors ? '#090c0d' : '#f6f7f8';

  function updateWindowBackground() {
    for (const window of [windowsState.dashboard, windowsState.about]) {
      if (window && !window.isDestroyed()) window.setBackgroundColor(windowBackground());
    }
  }

  async function openWebLink(url) {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || !URL.canParse(url)) return;
    try {
      await shell.openExternal(url);
    } catch (error) {
      parts.presentation.report(error, 'Could not open the link in your default browser.');
    }
  }

  function bindNavigation(contents) {
    contents.setWindowOpenHandler(({ url }) => {
      void openWebLink(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url = event.url) => {
      if (url === contents.getURL()) return;
      event.preventDefault();
      void openWebLink(url);
    });
  }

  function createDashboard() {
    const window = new BrowserWindow({
      show: false, title: APP_NAME, fullscreenable: false, backgroundColor: windowBackground(),
      width: 920, height: 670, minWidth: 760, minHeight: 560,
      titleBarStyle: linux ? 'default' : 'hiddenInset', trafficLightPosition: { x: 16, y: 14 },
      webPreferences,
    });
    window.on('close', event => {
      if (lifecycleState.quitting) return;
      event.preventDefault();
      if (recordingState.permissionsOnboarding) window.hide();
      else void parts.actions.action('start').catch(e => parts.presentation.report(e));
    });
    window.on('blur', () => parts.shortcuts.finishShortcutRecording());
    window.on('hide', () => parts.shortcuts.finishShortcutRecording());
    window.webContents.on('did-start-loading', () => parts.shortcuts.finishShortcutRecording());
    window.webContents.on('render-process-gone', () => parts.shortcuts.finishShortcutRecording());
    window.webContents.on('before-input-event', parts.shortcuts.handleShortcutRecording);
    bindNavigation(window.webContents);
    return window;
  }

  function openDashboard(page) {
    if (lifecycleState.quitting || !windowsState.win || windowsState.win.isDestroyed() || !windowsState.dashboard || windowsState.dashboard.isDestroyed()) return;
    if (page && !recordingState.permissionsOnboarding) windowsState.dashboard.webContents.send('navigate', page);
    windowsState.win.hide(); windowsState.dashboard.show();
    if (macOS) app.focus({ steal: true });
    windowsState.dashboard.focus(); parts.presentation.update();
    void parts.providers.refreshCodexProfiles();
    if (providersState.selectedProvider==='claude') void parts.providers.refreshClaudeProfiles();
  }

  function hideDashboard() { if (windowsState.dashboard && !windowsState.dashboard.isDestroyed() && windowsState.dashboard.isVisible()) windowsState.dashboard.hide(); }

  const dialogParent = () => windowsState.dashboard && !windowsState.dashboard.isDestroyed() && windowsState.dashboard.isVisible() ? windowsState.dashboard : windowsState.win;

  const chooseFiles = title => dialog.showOpenDialog(dialogParent(), {
    title: parts.presentation.ui(title), properties: ['openFile', 'multiSelections'],
  });

  function showAbout() {
    if (lifecycleState.quitting) return;
    const owner = dialogParent();
    const parent = owner && !owner.isDestroyed() && owner.isVisible() ? owner : null;
    if (windowsState.about) {
      if (windowsState.about.getParentWindow() !== parent) windowsState.about.setParentWindow(parent);
      if (!windowsState.about.webContents.isLoading()) windowsState.about.show();
      return;
    }
    const window = new BrowserWindow({
      show: false,
      parent: parent || undefined,
      width: 448,
      height: 572,
      useContentSize: true,
      title: parts.presentation.ui('About {app}', {app:APP_NAME}),
      backgroundColor: windowBackground(),
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        preload: path.join(__dirname, 'about-preload.cjs'),
      },
    });
    windowsState.about = window;
    if (!macOS) window.removeMenu();
    applyWindowPrivacy(window);
    bindNavigation(window.webContents);
    bindAbout(window.webContents, environment.root, app.isPackaged, shell);
    window.on('closed', () => { windowsState.about = null; });
    window.once('ready-to-show', () => window.show());
    loadAbout(window);
  }

  function loadAbout(window) {
    const loading = window.loadFile(path.join(rendererDir, 'about', 'index.html'), {
      query: { app: APP_NAME, version: APP_VERSION, locale: settingsState.preferences.uiLocale },
    });
    windowsState.aboutLoad = loading;
    void loading.catch(error => {
      if (window.isDestroyed() || windowsState.aboutLoad !== loading) return;
      window.destroy();
      parts.presentation.report(error, 'Could not open the About window.');
    });
  }

  function move(dx, dy) {
    if (wayland) return;
    const panel = windowsState.win;
    const bounds = panel.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    function constrain(target, origin, available, size) {
      const edge = origin + available - size;
      return Math.max(origin, Math.min(edge, target));
    }
    const x = constrain(bounds.x + dx, area.x, area.width, bounds.width);
    const y = constrain(bounds.y + dy, area.y, area.height, bounds.height);
    panel.setPosition(x, y);
  }

  const actions = {
    ...menus.actions,
    'compact': async (payload) => { parts.panelLayout.setCompact(Boolean(payload)); return parts.presentation.snapshot(); },
    'quick-settings': async (payload) => { return parts.panelLayout.setQuickSettings(payload); },
    'preview-panel-opacity': async (opacity) => {
      if (Number.isFinite(opacity)) applyAppearance(Math.round(opacity));
    },
    'toggle-window': async () => { toggleWindow(); return parts.presentation.snapshot(); },
    'hide-windows': async () => { toggleAllWindows(); return parts.presentation.snapshot(); },
    'quit': async () => { app.quit(); return; },
    'toggle-privacy': async () => {
      settingsState.preferences.contentProtection = !settingsState.preferences.contentProtection;
      applyPrivacy();updateTray();parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'type-question': async () => {
      settingsState.preferences.noFocusWhenPrivate=false;applyPrivacy();updateTray();parts.persistence.save();parts.presentation.update();showWindow();
      windowsState.win.webContents.send('command','focus-question');return parts.presentation.snapshot();
    },
    'open-settings': async () => { openDashboard('settings'); return parts.presentation.snapshot(); },
    'open-dashboard': async (payload) => { openDashboard(typeof payload==='string'?payload:undefined); return parts.presentation.snapshot(); },
    'open-about': async () => { showAbout(); return parts.presentation.snapshot(); },
    'preview-display': async (payload) => {
      if (payload === null) displayHighlight.hide();
      else if (!wayland && !lifecycleState.quitting && !attachmentsState.capturing && windowsState.win.isVisible() && typeof payload === 'string') {
        const display = parts.attachments.screenshotDisplay(payload);
        if (display) displayHighlight.show(display);
        else displayHighlight.hide();
      }
      return;
    },
    'minimize': async () => { windowsState.win.minimize(); return parts.presentation.snapshot(); },
    'hide': async () => { await recordingState.audio.stop(); windowsState.win.hide(); return parts.presentation.snapshot(); },
  };

  async function initializeWindows() {
    const dimensions = parts.panelLayout.initialSize();
    windowsState.win = new BrowserWindow({ show:false, ...(macOS?{type:'panel'}:{}), acceptFirstMouse:true, fullscreenable:false, hiddenInMissionControl:settingsState.preferences.contentProtection, skipTaskbar:settingsState.preferences.contentProtection, ...dimensions, title: APP_NAME, backgroundColor: '#00000000', transparent: true, frame: false, roundedCorners: true, hasShadow: false, alwaysOnTop: true, webPreferences });
    for (const event of ['blur', 'hide', 'closed']) windowsState.win.on(event, () => displayHighlight.hide());
    windowsState.win.on('hide', parts.attachments.clearFileMentionSearch);
    const stopLive = () => void parts.live.endLive();
    for (const event of ['hide', 'minimize', 'closed']) windowsState.win.on(event, stopLive);
    for (const event of ['did-start-loading', 'render-process-gone']) windowsState.win.webContents.on(event, stopLive);
    for (const event of ['hide', 'closed']) windowsState.win.on(event, () => void parts.recording.stopAudioCheck());
    for (const event of ['did-start-loading', 'render-process-gone']) windowsState.win.webContents.on(event, () => void parts.recording.stopAudioCheck());
    windowsState.win.on('resize', () => {
      // Publish during the native drag, which can delay the timer used by update().
      if (!lifecycleState.quitting && parts.panelLayout.syncPanelLayout(windowsState.win.getBounds().height)) windowsState.win.webContents.send('state', parts.presentation.snapshot());
    });
    if (macOS) {
      windowsState.movement=new PanelMovement({helper:captureBinary,move: move,canMove:()=>!lifecycleState.quitting && !windowsState.win.isDestroyed() && windowsState.win.isVisible(),onError:error=>parts.presentation.report(error, 'Could not register movement shortcuts. Choose another combination.')});
      windowsState.win.on('hide',()=>windowsState.movement.stop());windowsState.win.on('closed',()=>windowsState.movement.stop());
      for (const event of ['focus', 'blur', 'show', 'hide']) {
        windowsState.win.on(event, () => void parts.shortcuts.updateShortcutRegistration(parts.shortcuts.syncBackgroundScrollShortcuts).catch(error => parts.presentation.report(error)));
      }
    }
    windowsState.windowHealth=new WindowHealthMonitor({win: windowsState.win,ipcMain,directory:path.join(dataDir,'diagnostics'),
      getContext:()=>({busy: answersState.busy,requesting: answersState.requesting,capturing: attachmentsState.capturing,listening: recordingState.listening,audioBusy: recordingState.audioBusy,private:settingsState.preferences.contentProtection,noFocus:settingsState.preferences.noFocusWhenPrivate})});
    if (macOS) windowsState.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    windowsState.win.webContents.on('before-input-event', (event, input) => {
      if(windowsState.movement?.handleInput(input))event.preventDefault();
      else parts.shortcuts.runPanelShortcut(event,input);
    });
    bindNavigation(windowsState.win.webContents);
    await windowsState.win.loadFile(path.join(rendererDir, 'panel', 'index.html'));
    menus.initialize();
    windowsState.privacy = new WindowPrivacy({app,win: windowsState.win,onError:error=>parts.presentation.report(error, 'Could not update Dock visibility.'),onChange:parts.presentation.update});
    windowsState.dashboard = createDashboard(); await windowsState.dashboard.loadFile(path.join(rendererDir, 'dashboard', 'index.html'));
    applyPrivacy();applyAppearance();
    windowsState.dashboard.on('focus',()=>{
      parts.presentation.update();
      if (!lifecycleState.quitting) parts.providers.refreshOnDashboardFocus();
    });
    for (const event of ['display-added','display-removed','display-metrics-changed']) screen.on(event, () => {
      displayHighlight.hide();
      parts.presentation.update();
    });
    windowsState.win.setAlwaysOnTop(true,'modal-panel');
  }

  function initializeTheme() {
    nativeTheme.themeSource = settingsState.preferences.theme;
    nativeTheme.on('updated', updateWindowBackground);
  }

  function closeWindowResources() {
    parts.panelLayout.clearQuickSettingsResize();
    displayHighlight.hide();
    void windowsState.movement?.dispose();
    windowsState.privacy?.dispose();
    menus.dispose();
    return windowsState.windowHealth?.dispose();
  }

  return {
    initializeWindows, initializeTheme, closeWindowResources,
    showWindow, navigateToChat, openDashboard, move,
    chooseFiles, dialogParent, displayHighlight, toggleWindow,
    toggleAllWindows, updateApplicationMenu, updateTray, loadAbout, applyAppearance,
    applyPrivacy, updateWindowBackground,
    createDashboard, actions,
  };
}

module.exports = { createWindows };
