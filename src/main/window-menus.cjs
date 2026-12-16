const { Menu, Tray, nativeImage } = require('electron');
const path = require('node:path');
const { APP_NAME } = require('../shared/branding.cjs');
const { providerName, findProvider, isDirectProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider, chatProvider } = require('../providers/chat-routing.cjs');
const { modeName, sessionTitle, formatShortcut, reasoningEffortLabel } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');

const RECENT_CHAT_LIMIT = 8;

function createWindowMenus({ linux, macOS, root, windows }, parts, { showAbout, openDashboard, toggleWindow }) {
  const answersState = parts.answers.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;
  let initialized = false;
  let tray;

  function updateApplicationMenu() {
    const command=(role,label)=>({role,label:parts.presentation.ui(label)});
    Menu?.setApplicationMenu(Menu.buildFromTemplate([
      {label:APP_NAME,submenu:[
        {label:parts.presentation.ui('About {app}', {app:APP_NAME}),click:showAbout},
        {type:'separator'},
        {label:parts.presentation.ui('Dashboard…'),accelerator:'CmdOrCtrl+,',click:()=>openDashboard()},
        {label:parts.presentation.ui('Materials'),click:()=>openDashboard('materials')},
        {label:parts.presentation.ui('Show / hide Artёmio'),accelerator:settingsState.preferences.shortcuts.visibility || undefined,registerAccelerator:false,click:toggleWindow},
        {label:parts.presentation.ui('New chat'),accelerator:'CmdOrCtrl+N',click:()=>parts.actions.action('new').catch(e=>parts.presentation.report(e))},
        {type:'separator'},command('quit','Quit Artёmio'),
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
      ['Show / hide Artёmio', toggleWindow],
      ['Type a question…', () => dispatch('type-question')],
    ];
    const items = commands.map(([caption, click]) => ({ label: ui(caption), click }));
    items.push({ type: 'separator' }, checkbox('contentProtection', 'Privacy mode'));
    const focus = checkbox('noFocusWhenPrivate', 'Keep focus in other apps');
    focus.enabled = preferences.contentProtection;
    items.push(focus, { type: 'separator' }, { role: 'quit', label: ui('Quit Artёmio') });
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

  const actions = {
    'choose-reply-pace': async () => {
      const { ui, report } = parts.presentation;
      const restart = parts.answers.briefRestartAction();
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
        { label: ui(linkedChatProvider(parts.sessions.active())
          ? 'Linked chats only use lower reasoning when available.'
          : 'Uses less reasoning when available. Keeps your speed setting.'), enabled: false },
      ]);
    },
    'more': async () => {
      const navigate=view=>windowsState.win.webContents.send('navigate',view);
      const findLabel = [parts.presentation.ui('Find in chat'), formatShortcut(settingsState.preferences.shortcuts.findChat, { windows, linux })].filter(Boolean).join(' · ');
      return popup([
        ...(settingsState.preferences.contentProtection && settingsState.preferences.noFocusWhenPrivate?[{label:parts.presentation.ui('Type a question…'),click:()=>parts.actions.action('type-question').catch(e=>parts.presentation.report(e))},{type:'separator'}]:[]),
        {label:parts.presentation.ui('Quick Assist · send screen and speech'),enabled:providersState.connected && !answersState.busy && !answersState.requesting && !recordingState.audioBusy,click:()=>windowsState.win.webContents.send('command','screen-transcript')},
        {label:parts.presentation.ui('Transcript'),click:()=>navigate('transcript')},
        {label:parts.presentation.ui('Notes'),click:()=>navigate('notes')},
        {label:parts.presentation.ui(recordingState.listening?'Pause':'Listen'),click:()=>parts.actions.action('listen').catch(e=>parts.presentation.report(e))},
        {type:'separator'},
        {label:findLabel,click:()=>windowsState.win.webContents.send('command','find-chat')},
        {label:parts.presentation.ui('New chat'),enabled:!answersState.busy && !answersState.requesting && !recordingState.audioBusy,click:()=>void parts.actions.action('new').catch(e=>parts.presentation.report(e))},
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
      if (target) {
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
