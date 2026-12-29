const { app, BrowserWindow, ipcMain, screen, dialog, nativeTheme, shell, systemPreferences } = require('electron');
const path = require('node:path');
const { URL } = require('node:url');
const { APP_NAME, APP_VERSION } = require('../shared/branding.cjs');
const { getTheme, stock, themeSource, themeVariables } = require('../shared/themes.js');
const { createWindowMenus } = require('./window-menus.cjs');
const { bindAbout } = require('./about.cjs');
const { DisplayHighlight } = require('./windows/display-highlight.cjs');
const { regionDisplay } = require('./capture-target.cjs');

const { WindowPrivacy } = require('./windows/privacy.cjs');
const { WindowHealthMonitor } = require('./windows/window-health.cjs');
const { PanelMovement } = require('./windows/panel-movement.cjs');
const { bindPanelResize } = require('./windows/panel-layout.cjs');
const { createBlur, watchAdwaita } = require('./windows/linux-desktop.cjs');
const { createDetachedTabs } = require('./windows/detached-tabs.cjs');
const { workspaceActions } = require('./windows/named-workspaces.cjs');
const { fitToDisplay, navigation, validBounds, watchRenderer } = require('./windows/workspace.cjs');

function createWindows(environment, parts) {
  const { captureBinary, dataDir, linux, macOS, rendererDir, nativeWayland, webPreferences } = environment;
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
    supportsBackdrop: environment.supportsBackdrop,
    backdrop: 'none',
    systemAccentColor: '',
  });

  let hiddenWindows = [];
  let dashboardDuringCapture;
  const views = {};
  const dialogs = new Set();
  const displayHighlight = new DisplayHighlight(BrowserWindow, path.join(rendererDir, 'display-highlight', 'index.html'), process.platform);
  const menus = createWindowMenus(environment, parts, { showAbout, openDashboard, toggleWindow });
  const { updateApplicationMenu, updateTray } = menus;
  const setBlur = createBlur(environment);
  let adwaita, stopAdwaita;
  const detached = createDetachedTabs(environment, parts, {
    BrowserWindow, screen, dialog, bindNavigation, bindDialogTheme, applyWindowPrivacy, showWindow, rememberFocus,
  });
  windowsState.detachedTabs = detached.tabs;

  function showWindow(options) {
    if (recordingState.permissionsOnboarding) return openDashboard();
    hideDashboard();
    if (windowsState.privacy) windowsState.privacy.show(options);
    else {windowsState.win.show();if(options?.focus!==false)windowsState.win.focus();}
  }

  function openInitialWindow(page) {
    const { widgetPlacement, startInMiniMode, startupView, contentProtection, noFocusWhenPrivate } = settingsState.preferences;
    const placed = parts.panelLayout.restoreWidgetPosition(widgetPlacement);
    if (page || recordingState.permissionsOnboarding) return openDashboard(page);
    if (startInMiniMode || (placed && widgetPlacement.open === true)) {
      parts.panelLayout.setMini(true);
      return showWindow({ focus: false });
    }
    const focus = !(contentProtection && noFocusWhenPrivate);
    if (startupView === 'last-chat' || startupView === 'new-chat') return showWindow({ focus });
    return openDashboard(undefined, { focus });
  }

  function rememberWidget() {
    const { win } = windowsState;
    if (environment.uiFixture || !win || win.isDestroyed()) return;
    const position = parts.panelLayout.widgetPosition();
    if (!position) return;
    const open = parts.panelLayout.state.mini && !parts.sessions.active()?.incognito &&
      (win.isVisible() || attachmentsState.restorePanelAfterCapture) && !win.isMinimized?.();
    settingsState.preferences.widgetPlacement = { ...position, open };
  }

  function navigateToChat() {
    parts.panelLayout.setCompact(false);
    windowsState.win.webContents.send('navigate', 'chat');
  }

  function toggleWindow() {
    if (recordingState.permissionsOnboarding) return openDashboard();
    if(!windowsState.win.isVisible())hideDashboard();if(windowsState.privacy)windowsState.privacy.toggle();else showWindow();
  }

  function hideAllWindows() {
    parts.attachments.cancelCapturePicker();
    const windows = new Set([windowsState.win, windowsState.dashboard, windowsState.about, ...dialogs]);
    const visibleWindows = [...windows].filter(window => window && !window.isDestroyed() && window.isVisible());
    visibleWindows.push(...detached.duringCapture);
    detached.duringCapture.clear();
    if (dashboardDuringCapture && !visibleWindows.includes(dashboardDuringCapture)) visibleWindows.push(dashboardDuringCapture);
    dashboardDuringCapture = undefined;
    if (attachmentsState.restorePanelAfterCapture && !visibleWindows.includes(windowsState.win) && !visibleWindows.includes(windowsState.dashboard)) {
      visibleWindows.unshift(windowsState.win);
    }
    if (!visibleWindows.length) return false;
    hiddenWindows = visibleWindows;
    attachmentsState.restorePanelAfterCapture = false;
    displayHighlight.hide();
    for (const window of visibleWindows.toReversed()) window.hide();
    return true;
  }

  function toggleAllWindows() {
    if (hideAllWindows()) return;
    const windowsToShow = hiddenWindows.filter(window => !window.isDestroyed());
    hiddenWindows = [];
    if (windowsToShow.includes(windowsState.dashboard)) openDashboard();
    else if (windowsToShow.includes(windowsState.win) || !windowsToShow.length) {
      if (attachmentsState.capturing && !recordingState.permissionsOnboarding) attachmentsState.restorePanelAfterCapture = true;
      else showWindow();
    }
    for (const window of windowsToShow) {
      if (window === windowsState.win || window === windowsState.dashboard) continue;
      if ([...detached.tabs.values()].some(tab => tab.window === window)) detached.show(window);
      else window.show();
    }
  }

  function applyWindowPrivacy(window, protect = false) {
    if (linux || !window || window.isDestroyed()) return;
    window.setContentProtection(protect || !!settingsState.preferences.contentProtection);
    if (macOS) window.setHiddenInMissionControl(!!settingsState.preferences.contentProtection);
  }

  function applyPrivacy() {
    if (settingsState.preferences.contentProtection) parts.materials.closePreview();
    windowsState.privacy?.apply(settingsState.preferences);
    if (windowsState.interactionLocked && !linux) windowsState.win.setFocusable(false);
    applyWindowPrivacy(windowsState.dashboard);
    applyWindowPrivacy(windowsState.about);
    for (const { window } of detached.tabs.values()) detached.applyPrivacy(window);
  }

  function applyAppearance(opacity = settingsState.preferences.panelOpacity) {
    const window = windowsState.win;
    if (!linux && window && !window.isDestroyed()) window.setOpacity(Math.max(35, Math.min(100, opacity)) / 100);
  }

  function windowBackground() {
    const { theme, customThemes } = settingsState.preferences;
    return getTheme(theme, customThemes)?.bg || stock[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].bg;
  }
  const dashboardBackground = () => windowsState.backdrop !== 'none'
    ? '#00000000' : windowBackground();

  function updateDashboardBackground(window) {
    const material = allowsBackdrop() ? settingsState.preferences.windowsBackdrop : 'none';
    if (windowsState.supportsBackdrop && windowsState.backdrop !== material) {
      try {
        window.setBackgroundMaterial(material);
        if (environment.snapLayouts && !windowsState.win?.isDestroyed()) windowsState.win?.setBackgroundMaterial(material);
        windowsState.backdrop = material;
      } catch {
        windowsState.supportsBackdrop = false;
        windowsState.backdrop = 'none';
      }
    }
    window.setBackgroundColor(dashboardBackground());
    if (environment.snapLayouts && !windowsState.win?.isDestroyed()) windowsState.win?.setBackgroundColor(dashboardBackground());
  }

  function readSystemAccent() {
    if (adwaita?.accent) return adwaita.accent;
    try {
      // Electron provides RGBA without a leading '#'. An unset accent can be transparent.
      const rgba = systemPreferences.getAccentColor?.();
      if (typeof rgba === 'string' && /^[a-f\d]{8}$/i.test(rgba) && !rgba.endsWith('00')) {
        return '#' + rgba.slice(0, 6).toLowerCase();
      }
    } catch {
      // Some desktops have no system accent provider.
    }
    return '';
  }

  function macWindowTools() {
    if (!macOS) return;
    try {
      return require(path.join(path.dirname(captureBinary), 'ArtemioWindowFocus.node'));
    } catch {
      // A source checkout can run without the optional AppKit module.
    }
  }

  function rememberFocus() {
    const previous = BrowserWindow.getFocusedWindow();
    if (!previous) return macWindowTools()?.rememberApplication?.();
    return () => {
      if (!previous.isDestroyed() && previous.isVisible() && !previous.isMinimized() && previous.isFocusable()) {
        previous.focus();
      }
    };
  }

  function allowsBackdrop() {
    const { theme, customThemes } = settingsState.preferences;
    const base = customThemes.find(item => item.id === theme)?.base ?? theme;
    return !adwaita?.highContrast && !base.startsWith('high-contrast-') &&
      !nativeTheme.prefersReducedTransparency && !nativeTheme.shouldUseHighContrastColors && !nativeTheme.inForcedColorsMode;
  }

  let blurEnabled = false;
  function updatePanelBlur() {
    const { win } = windowsState;
    if (environment.desktop !== 'kde' || !win || win.isDestroyed()) return;
    const enabled = settingsState.preferences.kdeBlur && allowsBackdrop();
    if (enabled === blurEnabled) return;
    blurEnabled = enabled;
    void setBlur(win, enabled);
  }

  // Auxiliary windows have isolated preloads and never receive the app snapshot.
  function updateDialogTheme(window) {
    window.setBackgroundColor(windowBackground());
    const { theme, customThemes, accentColor } = settingsState.preferences;
    window.webContents.send('appearance', themeVariables({
      theme, customThemes, accentColor, systemAccentColor: windowsState.systemAccentColor,
    }, nativeTheme.shouldUseDarkColors), environment.windows);
  }

  function bindDialogTheme(window) {
    window.webContents.on('dom-ready', () => {
      dialogs.add(window);
      updateDialogTheme(window);
    });
    window.once('closed', () => dialogs.delete(window));
  }

  function updateWindowBackground() {
    windowsState.systemAccentColor = readSystemAccent();
    updatePanelBlur();
    const { dashboard } = windowsState;
    if (dashboard && !dashboard.isDestroyed()) updateDashboardBackground(dashboard);
    for (const window of dialogs) if (!window.isDestroyed()) updateDialogTheme(window);
  }

  function applyTheme() {
    const { theme, customThemes } = settingsState.preferences;
    const source = theme === 'system' && typeof adwaita?.dark === 'boolean'
      ? (adwaita.dark ? 'dark' : 'light') : themeSource(theme, customThemes);
    if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
    // Two presets can share a native scheme, so Electron may not emit "updated".
    updateWindowBackground();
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

  function bindDisplayHighlight(window) {
    const hide = () => displayHighlight.hide();
    for (const event of ['blur', 'hide', 'minimize', 'closed']) window.on(event, hide);
    for (const event of ['did-start-loading', 'render-process-gone']) window.webContents.on(event, hide);
  }

  function createDashboard() {
    const window = new BrowserWindow({
      show: false, title: APP_NAME, fullscreenable: false, backgroundColor: dashboardBackground(),
      width: 920, height: 670, minWidth: 760, minHeight: 560,
      ...(macOS ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } } : { titleBarStyle: 'default' }),
      webPreferences,
    });
    if (windowsState.supportsBackdrop) updateDashboardBackground(window);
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
    if (macOS) {
      for (const event of ['hide', 'minimize', 'closed']) window.on(event, parts.materials.closePreview);
      for (const event of ['did-start-loading', 'render-process-gone']) window.webContents.on(event, parts.materials.closePreview);
    }
    window.webContents.on('before-input-event', parts.shortcuts.handleShortcutRecording);
    bindDisplayHighlight(window);
    bindNavigation(window.webContents);
    return window;
  }

  function openDashboard(page, { focus = true } = {}) {
    if (lifecycleState.quitting || !windowsState.win || windowsState.win.isDestroyed() || !windowsState.dashboard || windowsState.dashboard.isDestroyed()) return;
    if (page && !recordingState.permissionsOnboarding) windowsState.dashboard.webContents.send('navigate', page);
    windowsState.win.hide();
    if (focus) {
      windowsState.dashboard.show();
      if (macOS) app.focus({ steal: true });
      windowsState.dashboard.focus();
    } else windowsState.dashboard.showInactive();
    parts.presentation.update();
    void parts.providers.refreshCodexProfiles();
    if (providersState.selectedProvider==='claude') void parts.providers.refreshClaudeProfiles();
  }

  function hideDashboard() { if (windowsState.dashboard && !windowsState.dashboard.isDestroyed() && windowsState.dashboard.isVisible()) windowsState.dashboard.hide(); }

  // A global shortcut can run while the dashboard shows window previews.
  // X11 also leaves the native dashboard background visible under transparent HTML.
  function hideDashboardForCapture() {
    const { dashboard } = windowsState;
    if (!dashboard || dashboard.isDestroyed() || !dashboard.isVisible() || dashboard.isMinimized?.()) return;
    const focus = dashboard.isFocused();
    dashboardDuringCapture = dashboard;
    dashboard.hide();
    return () => {
      if (dashboardDuringCapture !== dashboard) return;
      dashboardDuringCapture = undefined;
      if (lifecycleState.quitting || dashboard.isDestroyed() || windowsState.win.isVisible()) return;
      if (focus) dashboard.show();
      else dashboard.showInactive();
    };
  }

  function rememberWorkspace(kind, value) {
    if (lifecycleState.quitting || parts.sessions.active()?.incognito) return;
    const view = navigation(kind, value);
    if (!view || JSON.stringify(view) === JSON.stringify(views[kind])) return;
    views[kind] = view;
    parts.persistence.save();
  }

  function recoverySnapshot() {
    const { win, dashboard } = windowsState;
    if (!win || win.isDestroyed() || !dashboard?.getBounds || dashboard.isDestroyed()) return;
    const opened = window => window.isVisible() || window.isMinimized?.();
    const visible = opened(dashboard) || dashboardDuringCapture ? 'dashboard' :
      opened(win) || attachmentsState.restorePanelAfterCapture ? 'panel' : 'hidden';
    return {
      visible, hiddenDashboard: hiddenWindows.includes(dashboard),
      minimized: (visible === 'dashboard' ? dashboard : win).isMinimized?.() === true,
      layout: parts.panelLayout.savedLayout(), panel: views.panel, dashboard: views.dashboard,
      dashboardBounds: dashboard.getNormalBounds?.() ?? dashboard.getBounds(),
      maximized: dashboard.isMaximized?.() === true,
    };
  }

  function restoreView(window, kind) {
    const snapshot = parts.presentation.snapshot({ includeHistory: kind === 'dashboard' });
    if (kind === 'panel' && answersState.requestPreview) snapshot.requestPreview = answersState.requestPreview;
    window.webContents.send('state', snapshot);
    if (views[kind]) window.webContents.send('navigate', { workspace: views[kind] });
  }

  let movementTimer;
  function watchWorkspace(window, kind) {
    const save = () => {
      if (!lifecycleState.quitting) parts.persistence.save();
    };
    for (const event of ['show', 'hide', 'minimize', 'restore', 'maximize', 'unmaximize']) window.on(event, save);
    for (const event of ['move', 'resize']) window.on(event, () => {
      if (lifecycleState.quitting) return;
      movementTimer ??= setTimeout(() => { movementTimer = undefined; save(); }, 150);
    });
    watchRenderer(window, path.join(rendererDir, kind, 'index.html'), {
      quitting: () => lifecycleState.quitting,
      onGone() { if (kind === 'panel') parts.recovery.rendererGone(); },
      onReady() {
        restoreView(window, kind);
        if (kind === 'panel') parts.recovery.rendererReady();
      },
      onFailure(error) {
        if (kind === 'panel') parts.recovery.cancelLiveResume();
        parts.presentation.report(error, 'Could not reach Artёmio. Try again.');
        if (!window.isVisible()) return;
        if (kind === 'panel') openDashboard();
        else if (!recordingState.permissionsOnboarding) showWindow();
      },
    });
  }

  function restoreWorkspace(saved) {
    if (!['panel', 'dashboard', 'hidden'].includes(saved?.visible) || recordingState.permissionsOnboarding ||
        lifecycleState.quitting || !parts.panelLayout.restoreLayout(saved.layout)) return false;
    const { win, dashboard } = windowsState;
    if (validBounds(saved.dashboardBounds)) {
      const bounds = fitToDisplay(dashboard, saved.dashboardBounds, screen.getDisplayMatching(saved.dashboardBounds).workArea);
      if (nativeWayland) dashboard.setSize(bounds.width, bounds.height);
      else dashboard.setBounds(bounds);
    }
    views.panel = navigation('panel', saved.panel);
    views.dashboard = navigation('dashboard', saved.dashboard);
    restoreView(win, 'panel');
    restoreView(dashboard, 'dashboard');
    if (saved.visible === 'hidden') {
      hiddenWindows = [saved.hiddenDashboard === true ? dashboard : win];
    } else {
      if (saved.visible === 'dashboard') {
        openDashboard();
        if (saved.maximized === true) dashboard.maximize();
      } else showWindow({ focus: false });
      if (saved.minimized === true) (saved.visible === 'dashboard' ? dashboard : win).minimize();
    }
    return true;
  }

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
    bindDialogTheme(window);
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
    if (nativeWayland) return;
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

  function applyTopLevel() {
    const enabled = settingsState.preferences.alwaysOnTop !== false;
    windowsState.win?.setAlwaysOnTop(enabled, 'modal-panel');
    for (const { window } of detached.tabs.values()) window.setAlwaysOnTop(enabled, 'modal-panel');
  }

  let ignoringClicks = false, pointerTimer;
  // Linux has no forwarded mousemove. Poll only while inside a pass-through region.
  function trackPointer() {
    const win = windowsState.win;
    if (!ignoringClicks || windowsState.interactionLocked || !win || win.isDestroyed()) return;
    if (!nativeWayland) {
      try {
        const { x, y, width, height } = win.getContentBounds();
        const point = screen.getCursorScreenPoint();
        if (point.x >= x && point.y >= y && point.x < x + width && point.y < y + height) {
          win.webContents.send('command', { pointerAt: [point.x - x, point.y - y] });
          pointerTimer = setTimeout(trackPointer, 32);
          return;
        }
      } catch { /* Restore input when the compositor cannot report the cursor. */ }
    }
    win.webContents.send('command', { pointerAt: null });
    setClickRegion(false);
  }

  function setClickRegion(pass) {
    const win = windowsState.win;
    const ignore = !!(windowsState.interactionLocked || (pass && windowsState.clickThrough && !parts.panelLayout.state.compact));
    if (!win || win.isDestroyed()) return;
    clearTimeout(pointerTimer);
    if (environment.panelSurface && !pass) environment.panelSurface.mask(win, null);
    if (ignore !== ignoringClicks) {
      if (ignore && !linux) win.setIgnoreMouseEvents(true, { forward: true });
      else win.setIgnoreMouseEvents(ignore);
      ignoringClicks = ignore;
    }
    // Native Wayland has no global cursor position. Wait for a real region
    // change or restore shortcut instead of toggling hit testing on a timer.
    if (linux && !nativeWayland && ignore && !windowsState.interactionLocked) {
      pointerTimer = setTimeout(trackPointer, 32);
    }
  }

  function resetClickRegion() {
    if (windowsState.interactionLocked) {
      windowsState.interactionLocked = false;
      if (!linux && !windowsState.win.isDestroyed()) windowsState.win.setFocusable(!windowsState.privacy?.noFocus);
    }
    windowsState.clickThrough = false;
    setClickRegion(false);
  }

  const actions = {
    ...menus.actions,
    ...workspaceActions(parts, { recoverySnapshot, restoreWorkspace, detached }),
    'detach-view': view => detached.detach(view),
    'dock-view': detached.close,
    'resize-widget': payload => parts.panelLayout.resizeWidget(payload),
    'mini': async (payload) => { parts.panelLayout.setMini(payload === true); return parts.presentation.snapshot(); },
    'lock-interaction': () => {
      if (!windowsState.canUnlock || parts.panelLayout.state.compact || answersState.requestPreview) return false;
      windowsState.interactionLocked = true;
      if (!linux) windowsState.win.setFocusable(false);
      setClickRegion(true);
      parts.presentation.update();
      return true;
    },
    'restore-interaction': () => {
      resetClickRegion();
      parts.presentation.update();
    },
    'toggle-click-through': enabled => {
      if (windowsState.interactionLocked || (nativeWayland && !windowsState.canUnlock && enabled !== false)) return false;
      windowsState.clickThrough = typeof enabled === 'boolean' ? enabled : !windowsState.clickThrough;
      if (!windowsState.clickThrough) setClickRegion(false);
      parts.presentation.update();
      return windowsState.clickThrough;
    },
    'pointer-region': pass => {
      if (!environment.panelSurface) return setClickRegion(pass === true);
      if (!windowsState.clickThrough || windowsState.interactionLocked || parts.panelLayout.state.compact) return;
      environment.panelSurface.mask(windowsState.win, pass);
    },
    'compact': async (payload) => { if (payload && windowsState.interactionLocked) resetClickRegion(); else if (payload) setClickRegion(false); parts.panelLayout.setCompact(Boolean(payload), true); return parts.presentation.snapshot(); },
    'quick-settings': async (payload) => { return parts.panelLayout.setQuickSettings(payload); },
    'preview-panel-opacity': async (opacity) => {
      if (Number.isFinite(opacity)) applyAppearance(Math.round(opacity));
    },
    'toggle-window': async () => { toggleWindow(); return parts.presentation.snapshot(); },
    'hide-windows': async () => { hideAllWindows(); return parts.presentation.snapshot(); },
    'quit': async () => { app.quit(); return; },
    'toggle-privacy': async () => {
      settingsState.preferences.contentProtection = !settingsState.preferences.contentProtection;
      applyPrivacy();updateTray();parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'type-question': async () => {
      settingsState.preferences.noFocusWhenPrivate=false;applyPrivacy();updateTray();parts.persistence.save();parts.presentation.update();showWindow();
      windowsState.win.webContents.send('command','focus-question');return parts.presentation.snapshot();
    },
    'focus-teleprompter': editing => {
      const { privacy, win } = windowsState;
      if (!privacy?.noFocus || win.isDestroyed()) return;
      // Borrow keyboard focus for an explicit edit without changing the saved privacy preference.
      privacy.updateFocus(editing === true);
      if (editing === true && win.isVisible()) win.focus();
    },
    'open-settings': async () => { openDashboard('settings'); return parts.presentation.snapshot(); },
    'open-dashboard': async (payload) => { openDashboard(typeof payload==='string'?payload:undefined); return parts.presentation.snapshot(); },
    'open-about': async () => { showAbout(); return parts.presentation.snapshot(); },
    'preview-display': async (payload) => {
      const hovering = typeof payload?.hover === 'string';
      const id = hovering ? payload.hover : payload;
      if (typeof id !== 'string' || environment.wayland || lifecycleState.quitting ||
          attachmentsState.capturing || !dialogParent()?.isVisible()) return displayHighlight.hide();
      if (id.startsWith('region:')) {
        const key = id.slice('region:'.length);
        const target = settingsState.preferences.savedRegions.find(region => region.id === key);
        const display = regionDisplay(target, screen.getAllDisplays(), parts.attachments.displayKey);
        if (!display) return displayHighlight.hide();
        return displayHighlight.show(display, hovering, target.rect);
      }
      const display = parts.attachments.screenshotDisplay(id);
      if (display) displayHighlight.show(display, hovering);
      else displayHighlight.hide();
    },
    'minimize': async () => { windowsState.win.minimize(); return parts.presentation.snapshot(); },
    'hide': async () => { await recordingState.audio.stop(); windowsState.win.hide(); return parts.presentation.snapshot(); },
  };

  async function initializeWindows() {
    const dimensions = parts.panelLayout.initialSize();
    // A native maximize button supplies HTMAXBUTTON for Windows 11 Snap Layouts.
    const chrome = environment.snapLayouts ? {
      titleBarStyle: 'hidden', maximizable: true, transparent: false, frame: true,
      titleBarOverlay: { height: 32, color: '#202328', symbolColor: '#ffffff' },
    } : { transparent: true, frame: false };
    windowsState.win = new BrowserWindow({ show:false, ...(macOS?{type:'panel'}:{}), acceptFirstMouse:true, fullscreenable:false, hiddenInMissionControl:settingsState.preferences.contentProtection, skipTaskbar:settingsState.preferences.contentProtection, ...dimensions, resizable: true, title: APP_NAME, backgroundColor: environment.snapLayouts ? windowBackground() : '#00000000', ...chrome, roundedCorners: true, hasShadow: false, alwaysOnTop: settingsState.preferences.alwaysOnTop !== false, webPreferences });
    if (environment.snapLayouts) windowsState.win.on('close', event => {
      if (lifecycleState.quitting) return;
      event.preventDefault();
      void parts.actions.action('hide').catch(parts.presentation.report);
    });
    if (environment.panelSurface) windowsState.win.on('show', () => environment.panelSurface.identify(windowsState.win));
    bindDisplayHighlight(windowsState.win);
    windowsState.win.on('hide', parts.attachments.clearFileMentionSearch);
    for (const event of ['hide', 'minimize']) windowsState.win.on(event, () => {
      if (windowsState.interactionLocked) resetClickRegion();
      else setClickRegion(false);
      parts.presentation.update();
    });
    for (const event of ['did-start-loading', 'render-process-gone']) windowsState.win.webContents.on(event, resetClickRegion);
    const stopLive = () => void parts.live.endLive();
    for (const event of ['hide', 'minimize', 'closed']) windowsState.win.on(event, () => {
      parts.recovery.cancelLiveResume();
      stopLive();
    });
    for (const event of ['did-start-loading', 'render-process-gone']) windowsState.win.webContents.on(event, stopLive);
    for (const event of ['hide', 'closed']) windowsState.win.on(event, () => void parts.recording.stopAudioCheck());
    for (const event of ['did-start-loading', 'render-process-gone']) windowsState.win.webContents.on(event, () => void parts.recording.stopAudioCheck());
    windowsState.win.on('resize', () => {
      // Publish during the native drag, which can delay the timer used by update().
      if (!lifecycleState.quitting && parts.panelLayout.syncPanelLayout(windowsState.win.getBounds().height)) windowsState.win.webContents.send('state', parts.presentation.snapshot());
    });
    if (macOS) {
      bindPanelResize(windowsState.win, macWindowTools()?.setPanelFooter,
        ({ y, height }) => !parts.panelLayout.state.mini && !views.panel?.zen &&
          !answersState.requestPreview && screen.getCursorScreenPoint().y < y + height / 2);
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
      if (windowsState.interactionLocked) return event.preventDefault();
      if(windowsState.movement?.handleInput(input))event.preventDefault();
      else parts.shortcuts.runPanelShortcut(event,input);
    });
    for (const event of ['display-added','display-removed','display-metrics-changed']) screen.on(event, async () => {
      displayHighlight.hide();
      parts.screenContext.reset();
      if (event !== 'display-metrics-changed') await parts.attachments.refreshDisplayIds();
      parts.screenContext.refresh();
      if (!lifecycleState.quitting) parts.presentation.update();
    });
    await parts.attachments.refreshDisplayIds();
    bindNavigation(windowsState.win.webContents);
    updatePanelBlur();
    await windowsState.win.loadFile(path.join(rendererDir, 'panel', 'index.html'));
    menus.initialize();
    windowsState.privacy = new WindowPrivacy({app,win: windowsState.win,onError:error=>parts.presentation.report(error, 'Could not update Dock visibility.'),onChange:parts.presentation.update});
    windowsState.dashboard = createDashboard(); await windowsState.dashboard.loadFile(path.join(rendererDir, 'dashboard', 'index.html'));
    applyPrivacy();applyAppearance();
    windowsState.dashboard.on('focus',()=>{
      parts.presentation.update();
      parts.updates.onFocus();
      if (!lifecycleState.quitting) parts.providers.refreshOnDashboardFocus();
    });
    applyTopLevel();
    watchWorkspace(windowsState.win, 'panel');
    watchWorkspace(windowsState.dashboard, 'dashboard');
  }

  let colorSubscription;
  function onSystemAppearanceChanged() {
    const { backdrop, systemAccentColor } = windowsState;
    updateWindowBackground();
    if (backdrop !== windowsState.backdrop || systemAccentColor !== windowsState.systemAccentColor) parts.presentation.update();
  }

  function initializeTheme() {
    applyTheme();
    if (environment.desktop === 'gnome') {
      stopAdwaita = watchAdwaita(style => {
        adwaita = style;
        applyTheme();
        parts.presentation.update();
      });
    }
    nativeTheme.on('updated', onSystemAppearanceChanged);
    if (macOS) {
      colorSubscription = systemPreferences.subscribeLocalNotification?.('NSSystemColorsDidChangeNotification', onSystemAppearanceChanged);
    } else systemPreferences.on?.('accent-color-changed', onSystemAppearanceChanged);
  }

  function closeWindowResources() {
    stopAdwaita?.();
    for (const view of detached.tabs.keys()) detached.close(view);
    clearTimeout(pointerTimer);
    // Capture the last drag before clearing temporary settings geometry and flushing preferences.
    rememberWidget();
    clearTimeout(movementTimer);
    parts.attachments.cancelCapturePicker();
    nativeTheme.off?.('updated', onSystemAppearanceChanged);
    if (colorSubscription !== undefined) systemPreferences.unsubscribeLocalNotification?.(colorSubscription);
    if (!macOS) systemPreferences.off?.('accent-color-changed', onSystemAppearanceChanged);
    parts.panelLayout.clearQuickSettingsResize();
    displayHighlight.hide();
    void windowsState.movement?.dispose();
    windowsState.privacy?.dispose();
    menus.dispose();
    return windowsState.windowHealth?.dispose();
  }

  return {
    initializeWindows, initializeTheme, openInitialWindow, closeWindowResources,
    recoverySnapshot, rememberWorkspace, restoreWorkspace,
    showWindow, navigateToChat, openDashboard, move,
    chooseFiles, dialogParent, displayHighlight, toggleWindow, hideDashboardForCapture,
    toggleAllWindows, updateApplicationMenu, updateTray, loadAbout, applyAppearance,
    applyPrivacy, applyTopLevel, updateWindowBackground, applyTheme, bindDialogTheme,
    createDashboard, detached, actions,
  };
}

module.exports = { createWindows };
