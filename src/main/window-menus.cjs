const { app, Menu, Tray, nativeImage, dialog } = require('electron');
const path = require('node:path');
const { APP_NAME } = require('../shared/branding.cjs');
const { providerName, findProvider, isDirectProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider, chatProvider } = require('../providers/chat-routing.cjs');
const { quickModel } = require('./provider-models.cjs');
const { modeName, sessionTitle, formatShortcut, reasoningEffortLabel } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { desktopActions, windowsTasks, isCommand } = require('./desktop-actions.cjs');

const RECENT_CHAT_LIMIT = 8;

function createWindowMenus({ linux, macOS, root, windows, launcherPath, desktop }, parts, { showAbout, openDashboard, toggleWindow }) {
  const answersState = parts.answers.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;
  let initialized = false;
  let tray;

  const aboutItem = () => ({ label: parts.presentation.ui('About {app}', { app: APP_NAME }), click: showAbout });
  const quitItem = () => ({ role: 'quit', label: parts.presentation.ui('Quit Artёmio') });

  function updateApplicationMenu() {
    if (windows && app?.isPackaged) app.setUserTasks(windowsTasks(launcherPath, parts.presentation.ui));
    const command=(role,label)=>({role,label:parts.presentation.ui(label)});
    Menu?.setApplicationMenu(Menu.buildFromTemplate([
      {label:APP_NAME,submenu:[
        aboutItem(),
        {type:'separator'},
        {label:parts.presentation.ui('Dashboard…'),accelerator:'CmdOrCtrl+,',click:()=>openDashboard()},
        {label:parts.presentation.ui('Materials'),click:()=>openDashboard('materials')},
        {label:parts.presentation.ui('Show / hide Artёmio'),accelerator:settingsState.preferences.shortcuts.visibility || undefined,registerAccelerator:false,click:toggleWindow},
        {label:parts.presentation.ui('New chat'),accelerator:'CmdOrCtrl+N',click:()=>parts.actions.action('new').catch(e=>parts.presentation.report(e))},
        {label:parts.presentation.ui('New incognito chat'),click:()=>parts.actions.action('start', { incognito: true }).catch(e=>parts.presentation.report(e))},
        {type:'separator'},quitItem(),
      ]},
      {role:'editMenu',label:parts.presentation.ui('Edit menu'),submenu:[
        command('undo','Undo'),command('redo','Redo'),{type:'separator'},
        command('cut','Cut'),command('copy','Copy'),command('paste','Paste'),
        command('pasteAndMatchStyle','Paste and match style'),command('delete','Delete'),command('selectAll','Select all'),
        {type:'separator'},{label:parts.presentation.ui('Speech'),submenu:[command('startSpeaking','Start speaking'),command('stopSpeaking','Stop speaking')]},
      ]},
      {role:'windowMenu',label:parts.presentation.ui('Window'),submenu:[command('minimize','Minimize'),command('zoom','Zoom'),{type:'separator'},command('front','Bring all to front'),{type:'separator'},command('window','Window')]},
    ]));
  }

  function destroyTray() {
    tray?.destroy();
    tray = undefined;
  }

  function updateTray() {
    if (!initialized) return;
    const { preferences } = settingsState;
    if (macOS && app?.dock) {
      const actions = preferences.contentProtection ? [] : desktopActions.map(({ page, label }) => ({
        label: parts.presentation.ui(label), click: () => isCommand(page) ? parts.lifecycle.navigate(page) : openDashboard(page),
      }));
      app.dock.setMenu(Menu.buildFromTemplate(actions));
    }
    if (macOS && preferences.contentProtection) {
      destroyTray();
      return;
    }
    if (!tray) {
      const trayIcon = macOS ? 'artemioTrayTemplate.png' : windows ? 'artemio.ico' : 'artemio.png';
      const trayImage = nativeImage.createFromPath(path.join(root, 'assets', trayIcon));
      tray = new Tray(linux ? trayImage.resize({ width: 32 }) : trayImage);
      tray.setToolTip(APP_NAME);
    }
    const { ui } = parts.presentation;
    const dispatch = (name, value) => parts.actions.action(name, value).catch(error => parts.presentation.report(error));
    function checkbox(key, caption) {
      return {
        label: ui(caption), type: 'checkbox', checked: preferences[key],
        click: item => dispatch('preferences', { [key]: item.checked }),
      };
    }
    const commands = [
      ['Open Dashboard', () => openDashboard()],
      ['Open widget', () => dispatch('start', { mini: true })],
      ['Show / hide Artёmio', toggleWindow],
      ['Type a question…', () => dispatch('type-question')],
    ];
    for (const { page, label } of desktopActions) {
      if (isCommand(page)) commands.push([label, () => parts.lifecycle.navigate(page)]);
    }
    const items = commands.map(([caption, click]) => ({ label: ui(caption), click }));
    if (preferences.contextTarget || preferences.contextDisplays?.length) items.push({
      label: ui('Stop screen context'), click: () => dispatch('widget-preferences', { contextDisplays: [] }),
    });
    items.push({ type: 'separator' }, checkbox('contentProtection', 'Privacy mode'));
    const focus = checkbox('noFocusWhenPrivate', 'Keep focus in other apps');
    focus.enabled = preferences.contentProtection;
    items.push(focus, { type: 'separator' }, quitItem());
    tray.setContextMenu(Menu.buildFromTemplate(items));
  }

  function recentChatsMenu() {
    const canSwitch = !parts.sessions.sessionSwitchLocked();
    const recent = sessionsState.sessions.filter(parts.sessions.hasHistory).slice(0, RECENT_CHAT_LIMIT).map(session => {
      const title = sessionTitle(parts.presentation.ui, session);
      const provider = chatProvider(session);
      const current = session.id === sessionsState.activeId;
      return {
        label: provider ? `${parts.presentation.ui(providerName(provider))} · ${title}` : title,
        type: 'checkbox', checked: current, enabled: canSwitch && !current,
        click: () => parts.actions.action('session', session.id).then(() => parts.actions.action('start')).catch(error => parts.presentation.report(error)),
      };
    });
    return { label: parts.presentation.ui('Recent chats'), submenu: [
      ...(recent.length ? recent : [{ label: parts.presentation.ui('No saved chats.'), enabled: false }]),
      { type: 'separator' },
      { label: parts.presentation.ui('Full history…'), click: () => openDashboard('history') },
    ] };
  }

  function initialize() {
    updateApplicationMenu();
    initialized = true;
    updateTray();
  }

  function dispose() {
    initialized = false;
    destroyTray();
  }

  function popup(template) {
    Menu.buildFromTemplate(template).popup({ window: windowsState.win });
    return parts.presentation.snapshot();
  }

  function speedMenu(model, selectedTier, choose) {
    const provider = providersState.selectedProvider;
    if (isDirectProvider(provider) || provider === 'antigravity') return [];
    const { ui } = parts.presentation;
    function option(id, label) {
      return { label, type: 'radio', checked: selectedTier === id, click: () => choose({ serviceTier: id }) };
    }
    const submenu = [option('default', ui('Standard'))];
    for (const tier of model?.serviceTiers || []) {
      if (tier.id === 'default') continue;
      const label = [ui(tier.name), ui(tier.description || 'Faster answers')];
      if (!/usage/i.test(tier.description || '')) label.push(ui('increased usage'));
      submenu.push(option(tier.id, label.join(' · ')));
    }
    return [{ label: ui('Answer speed'), enabled: Boolean(model), submenu }];
  }

  function desktopTools(window) {
    if (parts.sessions.active()?.incognito || recordingState.permissionsOnboarding) return [];
    return [
      { label: parts.presentation.ui('Workspaces'), click: () => window.webContents.send('command', 'workspaces') },
      { label: parts.presentation.ui('Background tasks'), click: () => window.webContents.send('command', 'tasks') },
    ];
  }

  function runnerMenu(dashboard) {
    if (desktop !== 'kde' || recordingState.permissionsOnboarding) return [];
    const { ui } = parts.presentation;
    const label = ui('Search chats in KRunner');
    return [{
      label, type: 'checkbox', checked: !!settingsState.preferences.krunnerSearch,
      click: async item => {
        if (item.checked) {
          const { response } = await dialog.showMessageBox(dashboard, {
            type: 'question', message: label,
            detail: ui('Other apps on this desktop can search your saved chats and see matching titles.'),
            buttons: [ui('Continue'), ui('Cancel')], defaultId: 1, cancelId: 1,
          });
          if (response !== 0 || parts.lifecycle.state.quitting) return;
        }
        settingsState.preferences.krunnerSearch = item.checked;
        parts.lifecycle.updateRunner();
        parts.persistence.save();
        parts.presentation.update();
      },
    }];
  }

  const actions = {
    'dashboard-menu': async anchor => {
      const { dashboard } = windowsState;
      if (!anchor) anchor = { x: dashboard.getContentBounds().width - 44, y: 34 };
      if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return;
      // Menu.popup uses window-relative points. macOS draws the menu slightly above its anchor.
      const zoom = dashboard.webContents?.getZoomFactor() ?? 1;
      Menu.buildFromTemplate([aboutItem(), ...desktopTools(dashboard), ...runnerMenu(dashboard), { type: 'separator' }, quitItem()]).popup({
        window: dashboard,
        x: Math.round(anchor.x * zoom),
        y: Math.ceil(anchor.y * zoom) + 8,
      });
    },
    'choose-reply-pace': async () => {
      const { ui, report } = parts.presentation;
      const restart = parts.answers.briefRestartAction();
      const quick = !linkedChatProvider(parts.sessions.active()) && quickModel(providersState, parts.providers.answerSettings());
      const option = (replyPace, label) => ({
        label: ui(label), type: 'radio', checked: settingsState.preferences.replyPace === replyPace,
        click: () => parts.actions.action('widget-preferences', { replyPace }).catch(report),
      });
      return popup([
        ...(restart ? [{ label: ui('Stop and retry with a brief answer'), click: restart }, { type: 'separator' }] : []),
        { label: ui(answersState.busy ? 'Brief answers for future messages' : 'Brief answers'), enabled: false },
        option('off', 'Off'),
        option('auto', 'Auto · During rapid exchanges or after a long wait'),
        option('always', 'Always answer briefly'),
        { type: 'separator' },
        ...(quick ? [{ label: ui('Auto may use {model} for simple questions.', { model: quick.model }), enabled: false }] : []),
        { label: ui(linkedChatProvider(parts.sessions.active())
          ? 'Linked chats only use lower reasoning when available.'
          : 'Uses less reasoning when available. Keeps your speed setting.'), enabled: false },
      ]);
    },
    'more': async () => {
      const session = parts.sessions.active();
      const navigate=view=>windowsState.win.webContents.send('navigate',view);
      const paletteLabel = [parts.presentation.ui('Command palette'), formatShortcut(settingsState.preferences.shortcuts.commandPalette, { windows, linux })].filter(Boolean).join(' · ');
      const findLabel = [parts.presentation.ui('Find in chat'), formatShortcut(settingsState.preferences.shortcuts.findChat, { windows, linux })].filter(Boolean).join(' · ');
      return popup([
        ...(settingsState.preferences.contentProtection && settingsState.preferences.noFocusWhenPrivate?[{label:parts.presentation.ui('Type a question…'),click:()=>parts.actions.action('type-question').catch(e=>parts.presentation.report(e))},{type:'separator'}]:[]),
        {label:paletteLabel,click:()=>windowsState.win.webContents.send('command','command-palette')},
        ...desktopTools(windowsState.win),
        {label:parts.presentation.ui('Floating toolbar'), type:'checkbox', checked:windowsState.detachedTabs.has('toolbar'),
          click: item => void parts.actions.action(item.checked ? 'detach-view' : 'dock-view', 'toolbar').catch(parts.presentation.report)},
        {label:parts.presentation.ui('Quick Assist · send screen and speech'),enabled:providersState.connected && !answersState.busy && !answersState.requesting && !recordingState.audioBusy,click:()=>windowsState.win.webContents.send('command','screen-transcript')},
        {label:parts.presentation.ui('Transcript'),click:()=>navigate('transcript')},
        {label:parts.presentation.ui('Notes'),click:()=>navigate('notes')},
        {label:parts.presentation.ui(recordingState.listening?'Pause':'Listen'),click:()=>parts.actions.action('listen').catch(e=>parts.presentation.report(e))},
        {type:'separator'},
        {label:findLabel,click:()=>windowsState.win.webContents.send('command','find-chat')},
        {label:parts.presentation.ui('New chat'),enabled:!answersState.busy && !answersState.requesting && !recordingState.audioBusy,click:()=>void parts.actions.action('new').catch(e=>parts.presentation.report(e))},
        {
          label: parts.presentation.ui(session?.incognito ? 'Close incognito chat' : 'New incognito chat'),
          enabled: !parts.sessions.sessionSwitchLocked({ allowPendingAudio: session?.incognito }),
          click: () => parts.actions.action(session?.incognito ? 'close-chat' : 'new-incognito', session?.id).catch(parts.presentation.report),
        },
        recentChatsMenu(),
        ...(providersState.selectedProvider === 'codex' ? [{
          label: parts.presentation.ui('Project folders…'),
          enabled: !answersState.busy && !answersState.requesting && !parts.attachments.state.capturing,
          click: () => windowsState.win.webContents.send('command', 'codex-project'),
        }] : []),
        ...(findProvider(providersState.selectedProvider)?.externalChats ? [{label:parts.presentation.ui('Choose {provider} chat…',{provider:parts.providers.backendName()}),click:()=>openDashboard('provider-chats')}]
          : [{label:parts.presentation.ui('Connection settings…'),click:()=>openDashboard('account')}]),
        ...(linkedChatProvider(parts.sessions.active())?[{label:parts.presentation.ui('Transcribe screenshots'),type:'checkbox',checked:!!settingsState.preferences.transcribeMode,enabled:!answersState.busy && !answersState.requesting,click:item=>void parts.actions.action('preferences',{transcribeMode:item.checked}).catch(e=>parts.presentation.report(e))}]:[]),
        {label:parts.presentation.ui('Dashboard…'),click:()=>openDashboard()},
        {type:'separator'},quitItem(),
      ]);
    },
    'choose-mode': async () => {
      const preferred = [
        'interview', 'behavioral', 'coding', 'assessment', 'exam', 'exam-practice', 'system-design', 'case',
        'recruiter', 'project-defense', 'negotiations', 'troubleshooting', 'interpreter', 'general', 'plain',
      ];
      const session = parts.sessions.active();
      const current = parts.settings.currentMode();
      const entry = mode => ({
        label: modeName(parts.presentation.ui, { ...mode, defaultName: parts.settings.modeDefaultName(mode) }),
        type: 'radio', checked: current === mode, enabled: !answersState.busy && !answersState.requesting,
        click: () => {
          if (parts.sessions.active() === session) void parts.actions.action('mode', mode.id).catch(error => parts.presentation.report(error));
        },
      });
      const primary=preferred.map(id=>settingsState.modes.find(m=>m.id===id)).filter(Boolean);
      const others=settingsState.modes.filter(m=>!preferred.includes(m.id));
      return popup([...primary.map(entry),...(others.length?[{label:parts.presentation.ui('Other modes'),submenu:others.map(entry)}]:[]),{type:'separator'},{label:parts.presentation.ui('Transcribe screenshots'),type:'checkbox',checked:!!settingsState.preferences.transcribeMode,enabled:!answersState.busy && !answersState.requesting,click:item=>void parts.actions.action('preferences',{transcribeMode:item.checked}).catch(e=>parts.presentation.report(e))},{type:'separator'},{label:parts.presentation.ui('Edit modes…'),click:()=>openDashboard('modes')}]);
    },
    'choose-material-profile': async () => {
      const session = parts.sessions.active();
      const selected = parts.materials.activeMaterialProfileId(session);
      const enabled = !answersState.busy && !answersState.requesting && parts.settings.currentMode().id !== 'plain';
      const profiles = parts.materials.displayMaterialProfiles().map(({ id, name }) => ({
        label: name, type: 'radio', checked: id === selected, enabled,
        click: () => {
          if (parts.sessions.active() === session) void parts.actions.action('material-profile', id).catch(error => parts.presentation.report(error));
        },
      }));
      return popup([
        ...profiles,
        { type: 'separator' },
        { label: parts.materials.contextSummary(), enabled: false },
        { label: parts.presentation.ui('Manage materials…'), click: () => openDashboard('materials') },
      ]);
    },
    'choose-model': async () => {
      await parts.providers.refreshCodexModels();
      if(answersState.busy || answersState.requesting) throw new Error('Wait for the answer to finish before selecting another model.');
      if(!providersState.models.length) throw new UiError('Connect to {provider} to load your models.', { provider: parts.providers.backendName() });
      const session=parts.sessions.active();
      const target=linkedChatProvider(session);
      const selection=parts.providers.answerSettings(session);
      const model=providersState.models.find(m=>m.model===selection.selectedModel);
      const inheritCodexModel = target === 'codex' && !selection.selectedModel;
      const efforts = parts.providers.reasoningEfforts(selection.selectedModel || session.codexTarget?.model);
      const choose = payload => {
        void parts.actions.action('answer-model', payload).catch(error => parts.presentation.report(error));
      };
      const choices = providersState.models.map(({ model: id, displayName }) => {
        const label = id ? displayName || id : parts.presentation.ui('Profile default');
        return { label, type: 'radio', checked: id === selection.selectedModel, click: () => choose({ model: id }) };
      });
      if (target && parts.providers.canInheritModel(session)) {
        const label = parts.presentation.ui('Use {provider} chat settings', { provider: parts.providers.backendName() });
        choices.unshift({ label, type: 'radio', checked: !selection.selectedModel, click: () => choose({ model: '' }) });
      }
      return popup([
        ...choices,
        {type:'separator'},
        ...speedMenu(model, selection.selectedServiceTier, choose),
        ...(efforts.length ? [{ label: parts.presentation.ui('Reasoning effort'), submenu: [
          ...(inheritCodexModel ? [{label:parts.presentation.ui('Use {provider} chat settings',{provider:'Codex'}),type:'radio',checked:!selection.selectedEffort,click:()=>choose({effort:''})}] : []),
          ...efforts.map(e=>({label:reasoningEffortLabel(parts.presentation.ui, e),type:'radio',checked:e.reasoningEffort===selection.selectedEffort,click:()=>choose({effort:e.reasoningEffort})})),
        ] }] : []),
        {label:parts.presentation.ui('Account and models…'),click:()=>openDashboard('account')},
      ]);
    },
  };

  return { initialize, dispose, updateApplicationMenu, updateTray, actions };
}

module.exports = { createWindowMenus };
