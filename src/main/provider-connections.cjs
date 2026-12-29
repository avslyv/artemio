const { Menu, dialog, shell, safeStorage } = require('electron');
const { isDeepStrictEqual } = require('node:util');
const fs = require('node:fs/promises');
const { ApiConnections } = require('./api-connections.cjs');
const path = require('node:path');
const { ProviderClient } = require('../providers/index.cjs');
const { PROVIDERS, findProvider, providerName, isDirectProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider, chatProvider } = require('../providers/chat-routing.cjs');
const { canonicalHome } = require('../providers/cli-paths.cjs');
const { codexLaunches } = require('../providers/codex/profiles.cjs');
const { textMessage } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');

const { createProviderChats } = require('./provider-chats.cjs');
const { createProviderModels, normalizeServiceTier, normalizeEffort, smartEffort } = require('./provider-models.cjs');
const { createProviderProfiles } = require('./provider-profiles.cjs');
const { createProviderDesktop } = require('./provider-desktop.cjs');

function createProviders(environment, parts) {
  const { captureBinary, dataDir, linux, windows } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const presentationState = parts.presentation.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;

  Object.assign(providersState, {
    codex: undefined,
    connecting: undefined,
    models: [],
    selectedProvider: 'codex',
    providerSelections: {},
    connectedClaudeHome: undefined,
    connectedAntigravityHome: undefined,
    codexConnection: undefined,
    connectionAuth: '',
    account: undefined,
    accountSignInRequired: false,
    pendingAccountRefresh: undefined,
    connected: false,
    selectedServiceTier: 'default',
    selectedModel: '',
    selectedEffort: 'low',
  });

  const apiConnections = new ApiConnections(dataDir, fs, safeStorage, process.platform);

  async function confirmLocalHTTP(address) {
    const { ui } = parts.presentation;
    const { response } = await dialog.showMessageBox(parts.windows.dialogParent(), {
      type: 'warning',
      message: ui('Allow an unencrypted connection to {address}?', { address }),
      detail: ui('HTTP sends your API key, messages and images without encryption. Anyone who can monitor the connection can read them. Only continue on a trusted network. Artёmio will remember this address.'),
      buttons: [ui('Cancel'), ui('Allow HTTP')], defaultId: 0, cancelId: 0, noLink: true,
    });
    return response === 1 && !lifecycleState.quitting;
  }

  function configuredProviderIds() {
    return PROVIDERS.filter(({ id, requiresKey, baseURL }) => {
      if (providersState.connected && providersState.selectedProvider === id) return true;
      const connectedBefore = settingsState.preferences.connectedProviders.includes(id) || Boolean(providersState.providerSelections[id]?.selectedModel);
      if (!isDirectProvider(id)) return connectedBefore;
      return apiConnections.isConfigured(id) || (!requiresKey && Boolean(baseURL) && connectedBefore);
    }).map(({ id }) => id);
  }

  const profiles = createProviderProfiles({
    captureBinary,
    activeSession: () => parts.sessions.active(),
    preferences: () => settingsState.preferences,
    connectedClaudeHome: () => providersState.connectedClaudeHome,
    onChange: () => parts.presentation.update(),
  });
  const {
    pinnedCodexHome, pinnedClaudeHome, profileChoice, defaultClaudeHome,
    selectedCodexProfile, selectedClaudeProfile, refreshCodexProfiles, refreshClaudeProfiles, profileSnapshot,
    refreshAntigravityProfiles, selectedAntigravityProfile, pinnedProfileHome,
  } = profiles;
  const desktop = createProviderDesktop(environment, defaultClaudeHome);
  let terminalLogin;

  async function loadApiSettings() {
    try { await apiConnections.load(); }
    catch { presentationState.problem = 'Could not load API connection settings.'; }
  }

  let modelTimer;
  function initializeProvider(session) {
    const savedProvider = chatProvider(session);
    if (savedProvider && savedProvider !== providersState.selectedProvider) restoreProviderSelection(savedProvider);
    providersState.codex = new ProviderClient(path.join(dataDir, 'workspace'));
    // Other Codex clients can spend or regain quota without notifying this process.
    modelTimer = setInterval(() => {
      if (!providersState.codexConnection?.chatgpt || lifecycleState.quitting) return;
      if (windowsState.win?.isVisible() || windowsState.dashboard?.isVisible()) void refreshCodexModels();
    }, 60_000);
    modelTimer.unref();
  }

  function refreshOnDashboardFocus() {
    const pending = providersState.pendingAccountRefresh;
    if (pending && !sameAccountProfile(pending)) providersState.pendingAccountRefresh = undefined;
    if (providersState.pendingAccountRefresh && !profileChangeLocked()) {
      void connect(pending.profile);
      return;
    }
    void refreshCodexModels();
    void refreshCodexProfiles();
    if (providersState.selectedProvider === 'claude') void refreshClaudeProfiles();
    if (providersState.selectedProvider === 'antigravity') void refreshAntigravityProfiles();
  }

  function disconnectProvider() {
    clearInterval(modelTimer);
    if (terminalLogin) closeTerminalLogin(terminalLogin);
    return providersState.codex?.disconnect();
  }

  function usePreviewConnection() {
    providersState.connected = true;
    presentationState.status = ['Previewing a sample chat'];
    providersState.selectedModel = 'gpt-6.1-sol';
    providersState.models = [{
      model: providersState.selectedModel, displayName: 'GPT-6.1 Sol',
      supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
    }];
  }

  const backendName = () => parts.presentation.ui(providerName(providersState.selectedProvider));

  const connectionStatus = () => parts.presentation.ui(providersState.connected ? '{provider} connected' : '{provider} disconnected', {provider:backendName()})
    + (providersState.connected && providersState.selectedProvider==='claude' && /api|third_party/.test(providersState.connectionAuth) ? ' · '+parts.presentation.ui('API billing') : '');

  const providerLabel = id => textMessage(providerName(id));
  const models = createProviderModels(parts);
  const chats = createProviderChats(parts, { profiles, desktop, providerLabel });

  const providerChangeLocked = () => answersState.busy || answersState.requesting || providersState.connecting;
  const profileChangeLocked = () => providerChangeLocked() || attachmentsState.capturing || recordingState.listening || recordingState.audioBusy || recordingState.audio?.pending.size;

  function checkProfileChange() {
    if (profileChangeLocked()) throw new Error('Finish the answer and stop recording before changing profiles.');
  }

  function startChatForProfileChange() {
    parts.sessions.newSession();
    recordingState.sessionRunning = false;
    parts.windows.navigateToChat();
  }

  async function changeProfile(provider, value, session = parts.sessions.active()) {
    checkProfileChange();
    const home = canonicalHome(value);
    if (value !== '' && (!home || !(await fs.stat(home).catch(()=>null))?.isDirectory())) {
      throw new UiError('The selected {provider} profile folder is unavailable.', { provider: providerLabel(provider) });
    }
    checkProfileChange();
    if (parts.sessions.active() !== session) throw new Error('The active chat changed. Choose the profile again.');
    if (provider === providersState.selectedProvider) {
      if (linkedChatProvider(session) === provider) {
        if (home === profileChoice(provider, session)) return connect();
        startChatForProfileChange();
      } else if (session && !parts.sessions.isFreshChat()) {
        session.profileChoices ||= {};
        session.profileChoices[provider] = home;
      } else if (session?.profileChoices) {
        delete session.profileChoices[provider];
      }
    }
    settingsState.preferences[`${provider}ProfileHome`] = home;
    const savedHomes = settingsState.preferences[`${provider}Profiles`];
    if (home && !savedHomes.includes(home)) savedHomes.push(home);
    parts.answers.clearAutoReply(); parts.persistence.save(); parts.presentation.update();
    if (provider === providersState.selectedProvider) await connect();
  }

  async function connectProfile(provider, preferredProfile) {
    const candidates = preferredProfile ? [preferredProfile] : await profiles.connectionCandidates(provider);
    let signInError;
    for (const profile of candidates) {
      if (lifecycleState.quitting) return;
      try { return { profile, result: await providersState.codex.connect(provider, profile) }; }
      catch (error) {
        if (error.code !== 'PROVIDER_SIGN_IN_REQUIRED') throw error;
        signInError ||= error;
      }
    }
    throw signInError;
  }

  async function connect(preferredProfile) {
    if (providersState.connecting) return providersState.connecting;
    if (answersState.busy) throw new Error('Stop the current answer first, then reconnect.');
    parts.tracker.reset();
    parts.backgroundTasks.cancelAll();
    providersState.connecting = (async () => {
      const provider = providersState.selectedProvider;
      providersState.pendingAccountRefresh = undefined;
      presentationState.problem = ''; presentationState.status = ['Connecting to {provider}…', {provider:providerLabel(provider)}]; providersState.connected = false; providersState.connectionAuth='';providersState.account=undefined;providersState.accountSignInRequired=false;providersState.models = [];providersState.codexConnection=undefined;providersState.connectedClaudeHome=undefined;providersState.connectedAntigravityHome=undefined; parts.presentation.update();
      try {
        const connection = isDirectProvider(provider)
          ? { result: await providersState.codex.connect(provider, await apiConnections.credentials(provider)) }
          : await connectProfile(provider, preferredProfile);
        if (lifecycleState.quitting || !connection) return;
        const {profile, result} = connection;
        providersState.models = result.models;
        if (provider==='codex') {
          const { launch, restricted, chatgpt } = result;
          providersState.codexConnection = { profile, launch, restricted, chatgpt, checkedAt: Date.now() };
          await chats.refreshCodexChatModel(parts.sessions.active());
          if (lifecycleState.quitting) return;
        } else if (provider === 'claude') providersState.connectedClaudeHome=profile;
        else if (provider === 'antigravity') providersState.connectedAntigravityHome=profile;
        if (!result.restricted && !providersState.models.some(m => m.model === providersState.selectedModel)) {
          const previousAlias=providersState.selectedProvider==='claude' && ['fable','opus','sonnet','haiku'].includes(providersState.selectedModel);
          const equivalent=previousAlias && providersState.models.find(m=>m.model.startsWith(`claude-${providersState.selectedModel}-`));
          const manualModel = isDirectProvider(provider) && apiConnections.settings(provider).manualModel;
          // Gemini rotation chain starts with the cheapest high-quota model.
          // Gemini /models ids carry a `models/` prefix; match on the suffix.
          const geminiDefault = provider === 'gemini' && providersState.models.find(m => m.model === 'gemini-3.5-flash-lite' || m.model.endsWith('/gemini-3.5-flash-lite'))?.model;
          providersState.selectedModel=equivalent?.model || manualModel || geminiDefault || providersState.models.find(m=>m.isDefault)?.model || providersState.models[0]?.model;
        }
        const model = providersState.models.find(m => m.model === providersState.selectedModel);
        if (!result.restricted) {
          providersState.selectedServiceTier=normalizeServiceTier(model,providersState.selectedServiceTier);
          providersState.selectedEffort=normalizeEffort(model,providersState.selectedEffort);
        }
        if (!isDirectProvider(provider) && !settingsState.preferences.connectedProviders.includes(provider)) {
          settingsState.preferences.connectedProviders.push(provider);
        }
        providersState.connected = true;providersState.connectionAuth=result.auth || '';providersState.account=result.account;presentationState.status = null; parts.persistence.save();
      } catch (e) { providersState.accountSignInRequired = e.code === 'PROVIDER_SIGN_IN_REQUIRED'; presentationState.status = null;
        if (e.serverMessage) {
          parts.presentation.report(new UiError('Could not connect to {provider}. Server: {detail}', { provider: providerLabel(provider), detail: e.serverMessage }));
        } else {
          parts.presentation.report(e, textMessage('Could not connect to {provider}. Check the connection settings and try again.', { provider: providerLabel(provider) }));
        }
      }
      finally { providersState.connecting = null; parts.presentation.update(); }
    })();
    return providersState.connecting;
  }

  function restoreProviderSelection(provider) {
    if (terminalLogin && provider !== terminalLogin.provider) closeTerminalLogin(terminalLogin);
    if (providersState.pendingAccountRefresh?.provider !== provider) providersState.pendingAccountRefresh = undefined;
    providersState.selectedProvider=provider;
    ({selectedModel: providersState.selectedModel='',selectedEffort: providersState.selectedEffort='',selectedServiceTier: providersState.selectedServiceTier='default'}=providersState.providerSelections[provider] || {});
  }

  async function switchProvider(provider, { background = false } = {}) {
    if(provider!==providersState.selectedProvider) {
      providersState.providerSelections[providersState.selectedProvider]={selectedModel: providersState.selectedModel,selectedEffort: providersState.selectedEffort,selectedServiceTier: providersState.selectedServiceTier};
      parts.answers.clearAutoReply();
      restoreProviderSelection(provider);
      providersState.models=[];providersState.connected=false;parts.persistence.save();parts.presentation.update();
    }
    if (!providersState.connected) {
      const attempt = connect();
      if (!background) await attempt;
    }
  }

  async function reconnectForChat(previousChoice) {
    if (isDirectProvider(providersState.selectedProvider)) {
      if (!providersState.connected) void connect();
      return false;
    }
    const wantedHome = profileChoice(providersState.selectedProvider);
    const currentHome = connectedProfileHome();
    const automaticHome = profiles.automaticHome(providersState.selectedProvider);
    if (currentHome ? currentHome !== (wantedHome || automaticHome) : !providersState.connected && (wantedHome || previousChoice)) {
      await connect();
      return true;
    }
    return false;
  }

  function connectedProfileHome(provider = providersState.selectedProvider) {
    if (provider === 'codex') return providersState.codexConnection?.profile.home;
    if (provider === 'claude') return providersState.connectedClaudeHome;
    if (provider === 'antigravity') return providersState.connectedAntigravityHome;
  }

  function refreshStaleCodexModels() {
    const connection = providersState.codexConnection;
    if (!connection || providersState.selectedProvider !== 'codex') return;
    if (connection.pending) return connection.pending;
    if (!providersState.models.length || Date.now() - connection.checkedAt >= 60_000) return refreshCodexModels();
  }

  function refreshCodexModels(invalidated = false) {
    const { codex, codexConnection: connection, selectedProvider, connected } = providersState;
    if (selectedProvider !== 'codex' || !connected || !connection || lifecycleState.quitting) return;
    // Share reads across windows. A notification during a read needs a newer snapshot.
    if (connection.pending) {
      if (invalidated) connection.invalidated = true;
      return connection.pending;
    }
    connection.pending = (async () => {
      let catalog;
      do {
        connection.invalidated = false;
        try { catalog = await codex.refreshCodexModels(); }
        catch { catalog = null; }
        if (connection !== providersState.codexConnection || !providersState.connected || lifecycleState.quitting) return [];
      } while (connection.invalidated);
      if (!catalog) return null;
      const { models: entries, restricted, limits } = catalog;
      connection.checkedAt = Date.now();
      if (restricted !== connection.restricted || !isDeepStrictEqual(entries, providersState.models)) {
        const previous = models.answerSettings().selectedModel;
        providersState.models = entries;
        connection.restricted = restricted;
        if (!restricted) delete connection.temporarySettings;
        if (models.answerSettings().selectedModel !== previous) parts.tracker.reset();
        parts.presentation.update();
      }
      return limits;
    })().finally(() => { delete connection.pending; });
    return connection.pending;
  }

  // The panel and dashboard can request the same limits concurrently. A reconnect
  // replaces the account object even when the profile folder stays the same.
  let pendingLimits;
  async function readUsageLimits() {
    const { selectedProvider, account, connectionAuth, codex } = providersState;
    if (!account || !providersState.connected || providersState.connecting || lifecycleState.quitting) return [];
    const auth = account.type || connectionAuth;
    if (!(selectedProvider === 'codex' && auth === 'chatgpt') &&
        !(selectedProvider === 'claude' && ['oauth', 'claude.ai'].includes(auth))) return [];
    try {
      if (selectedProvider === 'codex' && providersState.codexConnection?.chatgpt) return await refreshCodexModels();
      if (pendingLimits?.account !== account) pendingLimits = { account, request: codex.readUsageLimits() };
      const limits = await pendingLimits.request;
      return providersState.connected && account === providersState.account ? limits : [];
    } catch {
      // Older CLIs may not expose usage. Keep the active chat usable.
      return null;
    } finally {
      if (pendingLimits?.account === account) pendingLimits = undefined;
    }
  }

  function closeTerminalLogin(login) {
    if (terminalLogin === login) terminalLogin = undefined;
    clearTimeout(login.timer);
    return login.terminal?.close().catch(() => {});
  }

  function sameAccountProfile({ provider, choice, home }) {
    const currentChoice = profileChoice(provider);
    const connectedHome = connectedProfileHome(provider);
    return !lifecycleState.quitting && providersState.selectedProvider === provider
      && (currentChoice === choice || currentChoice === home) && (!connectedHome || !home || connectedHome === home);
  }

  function terminalLoginIsCurrent(login) {
    return terminalLogin === login && sameAccountProfile(login);
  }

  function scheduleTerminalLoginCheck(login) {
    login.timer = setTimeout(() => {
      void checkTerminalLogin(login).catch(error => {
        if (terminalLogin !== login) return;
        void closeTerminalLogin(login);
        parts.presentation.report(error);
      });
    }, 1000);
    login.timer.unref?.();
  }

  async function checkTerminalLogin(login) {
    if (!terminalLoginIsCurrent(login)) return closeTerminalLogin(login);
    login.outcome ||= await login.terminal.outcome();
    if (!terminalLoginIsCurrent(login) || login.outcome === 'failed' || (!login.outcome && Date.now() >= login.expiresAt)) {
      return closeTerminalLogin(login);
    }
    if (login.outcome === 'succeeded' && !profileChangeLocked()) {
      void closeTerminalLogin(login);
      return connect(login.profile);
    }
    scheduleTerminalLoginCheck(login);
  }

  async function accountProfile(provider) {
    if (provider === 'codex') return providersState.codexConnection?.profile || selectedCodexProfile();
    const connectedHome = connectedProfileHome(provider);
    return connectedHome || (provider === 'claude' ? selectedClaudeProfile() : selectedAntigravityProfile());
  }

  function signInInTerminal(provider, profile) {
    if (provider === 'claude') return desktop.signInClaude(profile);
    if (provider === 'antigravity') return desktop.signInAntigravity(profile);
    const launch = providersState.codexConnection?.launch || codexLaunches(profile)[0];
    if (!launch) throw new Error('No Codex CLI found. Install Codex or select a profile with an installed Codex app.');
    return desktop.signInCodex(launch);
  }

  async function startProviderLogin(provider) {
    if (providersState.selectedProvider !== provider || lifecycleState.quitting) return;
    checkProfileChange();
    if (terminalLogin) void closeTerminalLogin(terminalLogin);
    providersState.pendingAccountRefresh = undefined;
    const login = { provider, choice: profileChoice(provider) };
    terminalLogin = login;
    try {
      login.profile = await accountProfile(provider);
      login.home = provider === 'codex' ? login.profile.home : login.profile;
      if (!terminalLoginIsCurrent(login)) return closeTerminalLogin(login);
      checkProfileChange();
      login.terminal = await signInInTerminal(provider, login.profile);
      if (!terminalLoginIsCurrent(login)) return closeTerminalLogin(login);
      login.expiresAt = Date.now() + 60 * 60 * 1000;
      scheduleTerminalLoginCheck(login);
    } catch (error) {
      await closeTerminalLogin(login);
      throw error;
    }
  }

  async function openProviderApp() {
    const provider = providersState.selectedProvider;
    if (isDirectProvider(provider) || lifecycleState.quitting) return;
    checkProfileChange();
    const choice = profileChoice(provider);
    const profile = await accountProfile(provider).catch(() => undefined);
    const home = provider === 'codex' ? profile?.home : profile;
    const pending = { provider, choice, home, profile };
    if (!sameAccountProfile(pending)) return;
    checkProfileChange();
    if (terminalLogin) void closeTerminalLogin(terminalLogin);
    providersState.pendingAccountRefresh = pending;
    try { await desktop.openProviderApp(provider, profile); }
    catch {
      if (providersState.pendingAccountRefresh === pending) providersState.pendingAccountRefresh = undefined;
      throw new UiError(linux ? 'Could not open the {provider} desktop app on Linux.'
        : windows ? 'Could not open the {provider} app on Windows.' : 'Could not open the {provider} app on this Mac.',
      { provider: provider === 'claude' ? 'Claude' : providerLabel(provider) });
    }
  }

  async function chooseProfileFolder(provider) {
    checkProfileChange();
    const session = parts.sessions.active();
    const result=await dialog.showOpenDialog(parts.windows.dialogParent(),{title:parts.presentation.ui('Choose the {provider} profile folder', {provider:providerLabel(provider)}),properties:provider === 'codex' ? ['openDirectory'] : ['openDirectory','createDirectory']});
    if (!result.canceled && result.filePaths.length) await changeProfile(provider, result.filePaths[0], session);
    return parts.presentation.snapshot();
  }

  function providerMenu() {
    const enabled = !providerChangeLocked();
    const available = new Set(configuredProviderIds());
    const menu = [];
    for (const { id, name } of PROVIDERS) {
      if (!available.has(id)) continue;
      const select = () => {
        void parts.actions.action('provider', id).catch(error => parts.presentation.report(error));
      };
      menu.push({
        label: parts.presentation.ui(name), type: 'radio',
        checked: providersState.selectedProvider === id, enabled, click: select,
      });
    }
    if (available.size) menu.push({ type: 'separator' });
    menu.push({
      label: parts.presentation.ui('Connection settings…'),
      click: () => parts.windows.openDashboard('account'),
    });
    return Menu.buildFromTemplate(menu);
  }

  const actions = {
    ...chats.actions,
    ...models.actions,
    'usage-limits': readUsageLimits,
    'refresh-codex-models': () => refreshCodexModels(),
    'connect': async () => { checkProfileChange(); await connect(); return parts.presentation.snapshot(); },
    'save-api-settings': async ({ provider, baseURL, manualModel, apiKey }) => {
      // The user may already be viewing a different provider when autosave fires.
      // Only the explicit connection action can replace a live connection.
      if (!await apiConnections.configure(provider, { baseURL, manualModel, apiKey }, confirmLocalHTTP, true)) return null;
      if (providersState.selectedProvider === provider) parts.presentation.update();
      return apiConnections.settings(provider);
    },
    'configure-api': async (payload) => {
      checkProfileChange();
      const provider = providersState.selectedProvider;
      if (!isDirectProvider(provider) || payload?.provider !== provider) throw new Error('Choose an API provider.');
      const previousModel = apiConnections.settings(provider).manualModel;
      answersState.requesting = true; parts.presentation.update();
      try {
        if (!await apiConnections.configure(provider, payload, confirmLocalHTTP)) return null;
        const manualModel = apiConnections.settings(provider).manualModel;
        const session = parts.sessions.active();
        if (manualModel !== previousModel) {
          if (manualModel || providersState.selectedModel === previousModel) providersState.selectedModel = manualModel;
          if (manualModel || session.apiSelection?.model === previousModel) session.apiSelection = { provider, model: manualModel };
        }
        parts.answers.clearAutoReply();
        if (payload.removeKey) {
          parts.tracker.reset();
          providersState.codex.disconnect(provider);
          providersState.connected = false; providersState.models = []; providersState.connectionAuth = ''; presentationState.status = null; presentationState.problem = '';
        } else await connect();
      } finally { answersState.requesting = false; parts.persistence.save(); parts.presentation.update(); }
      return parts.presentation.snapshot();
    },
    'refresh-codex-profiles': async () => { await refreshCodexProfiles(); return parts.presentation.snapshot(); },
    'codex-profile': async (payload) => { await changeProfile('codex', payload); return parts.presentation.snapshot(); },
    'choose-codex-profile-folder': () => chooseProfileFolder('codex'),
    'choose-claude-profile-folder': () => chooseProfileFolder('claude'),
    'choose-antigravity-profile-folder': () => chooseProfileFolder('antigravity'),
    'claude-profile': async (payload) => { await changeProfile('claude', payload); return parts.presentation.snapshot(); },
    'refresh-claude-profiles': async () => { await refreshClaudeProfiles(); return parts.presentation.snapshot(); },
    'antigravity-profile': async payload => { await changeProfile('antigravity', payload); return parts.presentation.snapshot(); },
    'refresh-antigravity-profiles': async () => { await refreshAntigravityProfiles(); return parts.presentation.snapshot(); },
    'choose-provider': async () => {
      providerMenu().popup({ window: windowsState.win });
      return parts.presentation.snapshot();
    },
    'provider': async (payload) => {
      if (providerChangeLocked()) {
        throw new Error('Wait for the current answer or connection attempt to finish, then choose a provider.');
      }
      if (!findProvider(payload)) throw new Error('Unknown answer provider.');
      const linked=linkedChatProvider(parts.sessions.active());
      if(linked && payload!==linked) {
        checkProfileChange();
        startChatForProfileChange();
      }
      if (payload !== providersState.selectedProvider) {
        const session = parts.sessions.active();
        if (isDirectProvider(payload)) session.apiSelection = { provider: payload, model: providersState.providerSelections[payload]?.selectedModel || '' };
        else delete session.apiSelection;
        if (payload === 'antigravity') session.answerProvider = payload;
        else delete session.answerProvider;
      }
      await switchProvider(payload);return parts.presentation.snapshot();
    },
    'claude-setup': async () => {
      await shell.openExternal('https://code.claude.com/docs/en/quickstart');return parts.presentation.snapshot();
    },
    'open-provider-app': async () => { await openProviderApp(); return parts.presentation.snapshot(); },
    'codex-login': async () => { await startProviderLogin('codex'); return parts.presentation.snapshot(); },
    'claude-login': async () => { await startProviderLogin('claude'); return parts.presentation.snapshot(); },
    'antigravity-setup': async () => { await shell.openExternal('https://antigravity.google/docs/cli/getting-started/'); return parts.presentation.snapshot(); },
    'antigravity-login': async () => { await startProviderLogin('antigravity'); return parts.presentation.snapshot(); },
  };

  return {
    loadApiSettings, initializeProvider, refreshOnDashboardFocus, disconnectProvider, usePreviewConnection,
    connect, refreshCodexModels, refreshStaleCodexModels, answerSettings: models.answerSettings, canInheritModel: models.canInheritModel,
    pinnedCodexHome, profileChoice, profileSnapshot, apiConnections, configuredProviderIds,
    reasoningEfforts: models.reasoningEfforts, pinnedClaudeHome, defaultClaudeHome, connectionStatus, profileChangeLocked,
    reconnectForChat, refreshCodexProfiles, refreshClaudeProfiles, providerLabel, smartEffort,
    refreshAntigravityProfiles, connectedProfileHome, pinnedProfileHome,
    backendName, switchProvider, refreshCodexChatModel: chats.refreshCodexChatModel, restoreProviderSelection, selectedCodexProfile,
    actions,
  };
}

module.exports = { createProviders };
