const $ = id => document.getElementById(id);
const { bindActions, escapeHtml: escape, setOptions } = window.ArtemioControls;
const { interfaceLocales, resolveLocale, renderMessage, translator, localizeDocument, modeName, sessionTitle, count, renderModelDownload, formatShortcut, reasoningEffortLabel } = ArtemioI18n;
const { SHORTCUT_LABELS } = window.ArtemioKeyboard;
let state, page = 'start';
let quickReplyFilePending = false;
let locale = 'en', t = translator(locale);
const languageOptions = interfaceLocales.map(({ id, name }) => [id, name]);
let languageLocale;
let replyOptions, speechOptions;

function renderLanguages(preferences) {
  if (languageLocale !== locale) {
    const names = new Intl.DisplayNames(locale, { type: 'language' });
    replyOptions = [['Auto', t('Auto')], ['Interface', t('Same as interface')]];
    speechOptions = [['auto', t('Auto')]];
    for (const { id, responseLanguage, whisper } of interfaceLocales) {
      const label = ArtemioI18n.hasMessage(responseLanguage) ? t(responseLanguage) : names.of(id);
      replyOptions.push([responseLanguage, label]);
      if (whisper) speechOptions.push([id, label]);
    }
    languageLocale = locale;
  }
  setOptions($('ui-locale'), languageOptions, locale);
  setOptions($('language'), replyOptions, preferences.language || 'Auto');
  setOptions($('whisper-language'), speechOptions, preferences.whisperLanguage || 'auto');
}

async function act(name, value) {
  if (name === 'dismiss-error') renderProblem('');
  if (['start', 'export-json', 'import-json', 'ui-locale'].includes(name) && autosave.pending()) {
    const saved = await autosave.flush();
    if (!saved && (name === 'export-json' || name === 'import-json')) return { ok: false, error: t('Changes not saved') };
  }
  try { return await window.artemio.action(name, value); }
  catch {
    const error = 'Could not reach Artёmio. Try again.';
    renderProblem(t(error));
    return { ok: false, error: t(error) };
  }
}

function renderProblem(value) {
  $('error').hidden = !value;
  $('error').querySelector('span').textContent = value || '';
}
let microphones = [], applications = [], microphoneBrowsers = [];
let voiceOutputs = null;
let exportingBrowserExtension = false;
let shortcutRecording;
let finishingPermissions = false;
const defaultProviders = [{ id: 'codex', name: 'Codex', externalChats: true }, { id: 'claude', name: 'Claude Code', externalChats: true }];
const providerId = s => s.selectedProvider || 'codex';
const providersFor = s => s?.providers || defaultProviders;
const providerDetails = (s, id = providerId(s)) => providersFor(s).find(provider => provider.id === id);
const providerName = id => t(providerDetails(state, id)?.name || id);
const connectionInfo = window.createArtemioConnectionInfo({
  $, act, t: (key, values) => t(key, values), providerName,
  openSettings: () => showPage('account'),
});
const profileLocked = (s, busy) => !!(busy || s.connecting || s.capturing || s.audioBusy || s.listening || s.pendingAudio);
let apiFormSignature;

const number = n => Number(n || 0).toLocaleString(locale);
const chars = n => count(locale, n, 'characters');
const idleOnlyEditors = new Set(['mode', 'shared-prompts', 'shortcuts', 'quick-replies', 'custom-window-title']);
let savedFade;
const autosave = window.createArtemioAutosave({
  savedDuration: 2000,
  paused: key => idleOnlyEditors.has(key) && (state?.busy || state?.requesting),
  status(label) {
    const status = $('autosave-status');
    const text = label ? t(label) : '';
    if ($('theme-editor').open) $('theme-status').textContent = $('theme-form').dataset.edited ? text : '';
    function update() {
      if (savedFade) {
        savedFade.onfinish = null;
        savedFade.cancel();
        savedFade = undefined;
      }
      status.hidden = !label;
      status.classList.toggle('saved', label === 'Saved');
      status.classList.toggle('failed', label === 'Changes not saved');
      if (status.textContent !== text) status.textContent = text;
    }
    const entering = label && status.hidden;
    const leaving = !label && status.classList.contains('saved');
    if (!entering && !leaving) return update();
    if (!status.animate || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return update();
    if (savedFade) return;
    if (entering) update();
    const height = status.getBoundingClientRect().height + 'px';
    const animation = status.animate([
      { opacity: 1, height },
      { opacity: 0.15, height, offset: 0.45 },
      { opacity: 0, height: '0px', paddingBlock: '0px' },
    ], {
      duration: 300, easing: 'ease-in-out',
      direction: entering ? 'reverse' : 'normal', fill: leaving ? 'forwards' : 'none',
    });
    if (leaving) {
      savedFade = animation;
      savedFade.onfinish = update;
    }
  },
});
const appearanceView = window.createArtemioAppearanceView({ $, act, autosave, t: (key, values) => t(key, values) });
const historyView = window.createArtemioHistoryView({
  $, act, escape, getLocale: () => locale, t: (key, values) => t(key, values), providerName, number, onChange: render,
});
const modeEditor = window.createArtemioModeEditor({
  $, act, autosave, setOptions, modeName, t: (key, values) => t(key, values),
  getState: () => state, getLocale: () => locale, isVisible: () => page === 'modes', onChange: render,
});
const materialsView = window.createArtemioMaterialsView({
  $, act, autosave, setOptions, escape, chars, t: (key, values) => t(key, values),
  getState: () => state, getLocale: () => locale, isVisible: () => page === 'materials', onChange: render,
});
const chatPicker = window.createArtemioChatPicker({
  $, act, setOptions, escape, t: (key, values) => t(key, values), providerId, providerName,
  getLocale: () => locale, isVisible: () => page === 'start', onChange: render,
});
const syncSettings = window.createSyncSettings({ $, act, t: (key, values) => t(key, values) });
const mcpSettings = window.createMcpSettings({ $, act, t: key => t(key) });
const settingsSearch = window.createSettingsSearch({ $, showSettings });
const settingsSections = ['general', 'appearance', 'account', 'mcp', 'shortcuts', 'guide'];
const dashboardMain = document.querySelector('main');
let workspaceTimer;
function saveWorkspace() {
  if (!state || state.session?.incognito || state.permissionsOnboarding || page === 'permissions') return;
  const section = page === 'settings' ? document.querySelector('[data-settings][aria-current]')?.dataset.settings : page;
  window.artemio.saveWorkspace?.({ page: section, top: dashboardMain.scrollTop });
}
dashboardMain.addEventListener('scroll', () => {
  if (!window.artemio.saveWorkspace || workspaceTimer) return;
  workspaceTimer = setTimeout(() => { workspaceTimer = undefined; saveWorkspace(); }, 100);
});
const pageEntry = {
  start: '#start', history: '#history-search', materials: '#materials-select', modes: '#mode-select',
  settings: '[data-settings][aria-current]',
};
function showPage(name, focusPage = true, top = 0) {
  if (state?.permissionsOnboarding) return;
  void autosave.flush();
  cancelShortcutRecording();
  if (name === 'provider-chats' && state?.apiConnection) name = 'account';
  const chooseProviderChat = name === 'provider-chats';
  if (chooseProviderChat) name = 'start';
  const settingsPage = settingsSections.includes(name);
  const section = settingsPage ? name : 'general';
  if (settingsPage) name = 'settings';
  if (name === 'materials') void act('reload-context');
  selectPage(name);
  if (name === 'settings') showSettings(section);
  if (chooseProviderChat) chatPicker.open();
  if (state) render(state);
  if (name === 'history' && state) historyView.refresh();
  if (name === 'permissions') return setupStep('access');
  dashboardMain.scrollTop = top;
  saveWorkspace();
  if (chooseProviderChat) {
    $('provider-chats').scrollIntoView?.({ block: 'nearest' });
    const search = $('provider-chat-search');
    (search.disabled ? $('provider-chat-heading') : search).focus();
  } else if (focusPage) {
    const section = $('page-' + name);
    const entry = section.querySelector(pageEntry[name]);
    (entry && !entry.disabled ? entry : section.querySelector('h1'))?.focus({ preventScroll: true });
  }
}
function selectPage(name) {
  if (name !== 'settings') mcpSettings.clearSecret();
  if (name !== 'settings') syncSettings.clearSecret();
  settingsSearch.close();
  page = name;
  const destination = 'page-' + name;
  const selectedTab = name === 'permissions' ? 'settings' : name;
  for (const section of document.querySelectorAll('.page')) {
    section.hidden = section.id !== destination;
  }
  for (const link of document.querySelectorAll('[data-page]')) {
    const active = selectedTab === link.dataset.page;
    link.classList.toggle('selected', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.querySelector('main').scrollTop = 0;
}
function showSettings(section) {
  void autosave.flush();
  if (section !== 'general') syncSettings.clearSecret();
  if (section !== 'shortcuts') cancelShortcutRecording();
  for (const pane of document.querySelectorAll('[data-settings-page]')) pane.hidden=pane.dataset.settingsPage!==section;
  for (const tab of document.querySelectorAll('[data-settings]')) {
    const active=tab.dataset.settings===section;
    tab.classList.toggle('selected', active);
    if(active) tab.setAttribute('aria-current','page'); else tab.removeAttribute('aria-current');
  }
  if(section==='general') void loadSources();
  if (section === 'account' && state?.selectedProvider === 'codex' && state.connected && state.account) {
    void act('refresh-codex-models');
  }
  if (section === 'mcp') void mcpSettings.open();
  else mcpSettings.clearSecret();
}
async function loadSources() {
  const result = await act('sources', { includeBrowsers: true });
  if (result.ok) {
    microphones = result.value.microphones;
    voiceOutputs = result.value.voiceOutputs || [];
    microphoneBrowsers = result.value.browsers || [];
    if (state) renderSettings(state, state.busy || state.requesting);
  }
}

function setupStep(step) {
  $('setup-permissions').hidden = step !== 'access';
  $('setup-provider').hidden = step !== 'connection';
  for (const name of ['access', 'connection']) {
    const control = $('setup-' + name);
    if (name === step) control.setAttribute('aria-current', 'step');
    else control.removeAttribute('aria-current');
  }
  if (step === 'connection') {
    const model = $('setup-model');
    const providers = providersFor(state);
    const selected = providers.some(item => item.id === model.value) ? model.value : state.selectedProvider;
    setOptions(model, providers.map(item => [item.id, t(item.name)]), selected);
    model.onchange();
  }
  document.querySelector('main').scrollTop = 0;
  const title = step === 'access' ? 'permissions-title' : 'setup-provider-title';
  $('page-permissions').setAttribute('aria-labelledby', title);
  $(title).focus();
}

$('setup-model').onchange = () => {
  const id = $('setup-model').value;
  $('setup-help').textContent = t(['ollama', 'lmstudio'].includes(id)
    ? 'Start your local server and download a model first. You can check the connection on the next screen.'
    : chatPicker.supports(id) ? 'Use the existing CLI login on this computer.'
    : 'Enter the server address or API key in the next step.');
};
$('setup-access').onclick = () => setupStep('access');
$('setup-connection').onclick = $('permissions-next').onclick = () => setupStep('connection');

function render(s) {
  const wasOnboarding = state?.permissionsOnboarding;
  const wasBusy = state?.busy || state?.requesting;
  const previousLocale = locale;
  state = s;
  locale = resolveLocale(s.preferences?.uiLocale);
  t = translator(locale);
  document.documentElement.toggleAttribute('data-fluent', !!s.windows);
  desktopTools.render();
  mcpSettings.render(locale, s);
  syncSettings.render(s.historySync, locale);
  if (previousLocale !== locale) autosave.refresh();
  if (wasBusy && !s.busy && !s.requesting) void autosave.flush();
  localizeDocument(document, locale);
  window.ArtemioControls.renderHideWindowsButton(s);
  appearanceView.render(s.preferences, locale);
  $('system-backdrop').hidden = !s.supportsBackdrop && !s.supportsKdeBlur;
  $('kde-blur-row').hidden = !s.supportsKdeBlur;
  $('kde-blur').checked = !!s.preferences.kdeBlur;
  $('windows-backdrop-row').hidden = !s.supportsBackdrop;
  $('windows-backdrop').value = s.preferences.windowsBackdrop;
  document.documentElement.toggleAttribute('data-windows-backdrop', !!s.backdropActive);
  const onboarding = !!s.permissionsOnboarding;
  const commandKey = formatShortcut(s.preferences.shortcuts?.commandPalette, s);
  $('dashboard-commands').hidden = onboarding;
  $('setup-github-star').hidden = !onboarding;
  $('dashboard-commands').title = [t('Command palette'), commandKey].filter(Boolean).join(' · ');
  $('dashboard-commands').querySelector('kbd').textContent = commandKey;
  document.body.hidden = false;
  $('dashboard-layout').classList.toggle('onboarding', onboarding);
  $('dashboard-sidebar').hidden = onboarding;
  if (onboarding && page !== 'permissions') {
    selectPage('permissions');
    setupStep('access');
  } else if (wasOnboarding && !onboarding) {
    selectPage('start');
    $('start-title').focus();
  }
  renderProblem(s.problem);
  renderPermissions(s, onboarding);
  if (onboarding) {
    $('model-download').hidden = true;
    return;
  }
  const shortcut = formatShortcut('CommandOrControl+,', s);
  const hint = t(s.windows || s.linux
    ? 'Open the dashboard from ··· → Dashboard, the system tray icon, or {shortcut}.'
    : s.preferences.contentProtection
    ? 'Open the dashboard from ··· → Dashboard or press {shortcut}.'
    : 'Open the dashboard from ··· → Dashboard, the menu-bar icon, or {shortcut}.',
  { shortcut });
  if ($('dashboard-return').textContent !== hint) {
    const key = document.createElement('kbd');
    key.textContent = shortcut;
    const [before, after] = hint.split(shortcut);
    $('dashboard-return').replaceChildren(before, key, after);
  }
  const findKey = formatShortcut('CommandOrControl+F', s);
  for (const key of document.querySelectorAll('.search-field > kbd')) {
    if (key.textContent !== findKey) key.textContent = findKey;
  }
  const busy = s.busy || s.requesting;
  connectionInfo.render(s);
  renderModelDownload($('model-download'), s.speechModelDownload, locale);
  renderStart(s, busy);
  materialsView.render(s);
  modeEditor.render(s);
  historyView.render(s);
  renderSettings(s, busy);
  settingsSearch.refresh();
}
function renderPermissions(s, onboarding) {
  const { microphone, screen } = s.permissions || {};
  const ready = status => ['granted', 'available', 'checked'].includes(status);
  const labels = {
    granted: 'Allowed', denied: 'Access denied', restricted: 'Restricted', 'not-determined': 'Not requested',
    available: 'Available', checked: 'Checked', 'not-checked': 'Not checked', checking: 'Checking…',
    'check-failed': 'Could not verify', 'no-device': 'No microphone found', unavailable: 'Unavailable',
  };
  const macOS = !s.windows && !s.linux;
  const micHelp = s.linux
    ? ({ unavailable: 'Check the microphone and the PulseAudio or PipeWire connection. Linux audio capture needs pactl and parec.', 'no-device': 'Connect a microphone and check again.' })[microphone]
    : s.windows && ['denied', 'restricted'].includes(microphone)
      ? 'In Windows settings, allow desktop apps to access the microphone.' : '';
  let screenHelp = '';
  if (macOS && !ready(screen)) {
    screenHelp = 'Enable Artёmio in Screen & System Audio Recording. Reopen the app if macOS asks.';
  } else if (s.wayland) {
    screenHelp = screen === 'check-failed'
      ? 'Try selecting a screen again. If the picker does not appear, check your Linux screen-sharing settings.'
      : 'Wayland will ask you to select a screen when you capture it.';
  } else if (screen === 'check-failed') {
    screenHelp = s.windows ? 'Unlock your Windows session and check again.'
      : 'Check your Linux screen-sharing settings and try again.';
  }

  const micAction = s.linux ? 'Test microphone'
    : macOS && microphone === 'not-determined' ? 'Allow microphone' : 'Microphone settings…';
  const screenAction = macOS ? 'Screen recording settings…' : s.wayland ? 'Select screen…' : 'Test screen capture';
  for (const [status, labelId, buttonId, helpId, help, buttonLabel] of [
    [microphone, 'mic-state', 'microphone-permission', 'mic-permission-help', micHelp, micAction],
    [screen, 'screen-state', 'permissions', 'screen-permission-help', screenHelp, screenAction],
  ]) {
    const label = $(labelId);
    const text = t(labels[status] || 'Unknown');
    if (label.textContent !== text) label.textContent = text;
    label.dataset.granted = String(ready(status));
    label.dataset.blocked = String(['denied', 'restricted', 'check-failed', 'no-device', 'unavailable'].includes(status));
    const button = $(buttonId);
    button.textContent = t(buttonLabel);
    button.disabled = status === 'checking';
    $(helpId).textContent = help ? t(help) : '';
    $(helpId).hidden = !help;
  }
  $('mac-audio-permission').hidden = !macOS;
  $('setup-steps').hidden = !onboarding;
  $('permissions-intro').hidden = !onboarding && ready(microphone) && ready(screen);
  $('permissions-onboarding-actions').hidden = !onboarding;
  $('permissions-settings-actions').hidden = onboarding;
  $('finish-permissions').disabled = finishingPermissions;
}
function renderStart(s, busy) {
  renderProfiles(s, busy, 'codex', 'Codex');
  renderProfiles(s, busy, 'claude', 'Claude');
  renderProfiles(s, busy, 'antigravity', 'Antigravity');
  const id = providerId(s);
  const target = s.session?.[`${id}Target`];
  $('start-options').hidden = !s.supportsModes;
  $('start-provider').parentElement.hidden = !!target;
  $('start-context-card').hidden = !s.supportsModes;
  const modes = s.modes.map(m => [m.id, modeName(t, m)]);
  setOptions($('start-mode'), modes, s.modeId);
  $('start-mode').title = modes.find(([id]) => id === s.modeId)?.[1] || '';
  $('start-mode').disabled = busy;
  const configured = s.configuredProviderIds || (s.connected ? [id] : []);
  const providerOptions = providersFor(s).filter(item => configured.includes(item.id)).map(item => [item.id, t(item.name)]);
  if (!configured.includes(id)) providerOptions.unshift(['', t('Choose a connection in Settings')]);
  const selectedProvider = configured.includes(id) ? id : '';
  setOptions($('start-provider'), providerOptions, selectedProvider);
  $('start-provider').title = providerOptions.find(([key]) => key === selectedProvider)?.[1] || '';
  $('start-provider').querySelector('option[value=""]')?.setAttribute('disabled', '');
  $('start-provider').disabled = busy || s.connecting || !configured.length;
  $('start-api-address').textContent = s.apiConnection?.baseURL || '';
  materialsView.renderStart(s);
  const incognito = !!s.session?.incognito;
  const continuing = !!(incognito || target || s.session?.messages?.length || s.session?.transcript?.length || s.session?.notes || s.session?.noteCount || s.session?.agenda?.length || s.session?.codexProject || s.sessionRunning);
  $('start').className = continuing ? 'secondary' : 'primary';
  $('start').querySelector('span').textContent = t(incognito ? 'Continue incognito chat' : continuing ? 'Continue current chat' : 'New meeting');
  $('start').title = incognito ? $('start-incognito').title : continuing ? t('Return to “{title}”', {title:sessionTitle(t, s.session)}) : '';
  const title = continuing && !incognito ? sessionTitle(t, s.session) : '';
  const current = $('current-chat-title');
  current.hidden = !title;
  if (current.textContent !== title) current.textContent = current.title = title;
  const canClose = s.session && (continuing || s.sessions.some(chat => chat.id === s.session.id) || s.sessionRunning || s.listening || s.pendingAudio);
  const locked = busy || s.audioBusy;
  $('start-incognito').hidden = incognito;
  $('start-description').hidden = incognito;
  $('start-incognito-info').hidden = !incognito;
  $('start-incognito').disabled = !!(locked || s.sessionSwitchLocked);
  const closeButton = $('close-chat');
  closeButton.textContent = t(incognito ? 'Close incognito chat' : 'Close current chat');
  closeButton.hidden = !canClose;
  closeButton.disabled = Boolean(locked || s.capturing || s.connecting);
  const newButton = $('start-new');
  newButton.disabled = locked;
  newButton.hidden = !continuing;
  const externalChats = chatPicker.supports(id) && s.connected && !s.connecting;
  const project = $('project-chat');
  project.disabled = !!locked;
  project.textContent = externalChats ? t('Choose {provider} chat…', { provider: providerName(id) }) : t('Project history…');
  project.setAttribute('aria-controls', externalChats ? 'provider-chats' : 'page-history');
  project.onclick = () => {
    if (externalChats) return showPage('provider-chats');
    showPage('history');
    $('history-search').focus();
    return historyView.openProject(s.materialProfileId);
  };
  chatPicker.render(s);
}
function renderProfiles(s, busy, id, provider) {
  const profiles = s[`${id}Profiles`] || [];
  const pinned = s[`${id}ProfilePinned`];
  const connected = s[`connected${provider}Profile`];
  const chosen = s[`${id}ProfileChoice`] ?? (pinned || s.preferences[`${id}ProfileHome`] || '');
  const names = connectionInfo.profileNames(s, id, provider);
  const options = [['', t('Automatic profile')], ...profiles.map(profile => [
    profile.home, profile.running || !profile.available
      ? t(profile.running ? '{name} · running' : '{name} · unavailable', {name:names.get(profile.home)})
      : names.get(profile.home),
  ])];
  if (chosen && !names.has(chosen)) options.push([chosen, chosen]);
  const guidance = s.session?.[`${id}Target`] ? t('Changing the profile opens a new Artёmio chat. You can reopen this chat from History.')
    : pinned && s.session?.messages.length ? t('If you change profiles, your next message will include this chat’s earlier messages and images.') : '';
  const connectedProfile = connected && !chosen ? t('Connected to profile {name}.', {name:names.get(connected) || connected}) : '';
  const status = [connectedProfile, guidance].filter(Boolean).join(' ');
  const locked = profileLocked(s, busy);
  for (const prefix of ['start','account']) {
    $(`${prefix}-${id}-profiles`).hidden=providerId(s)!==id;
    const select=$(`${prefix}-${id}-profile`);
    setOptions(select,options,chosen);
    select.disabled=locked;select.title=chosen || connected || '';
    $(`${prefix}-${id}-profile-status`).textContent=status;
    $(`${prefix}-${id}-profile-status`).hidden=!status;
    $(`refresh-${prefix}-${id}-profiles`).disabled=!!s[`refreshing${provider}Profiles`];
    $(prefix === 'account' && id === 'codex' ? 'choose-codex-profile-folder' : `choose-${prefix}-${id}-profile-folder`).disabled=locked;
  }
}
let postponedUpdate, historyKey;
$('update-later').onclick = () => {
  postponedUpdate = state.updates.next;
  $('update-banner').hidden = true;
};
$('install-update').onclick = () => act('install-update', state.updates.next);

function renderReleases(update) {
  const box = $('release-history');
  const list = $('release-list');
  const history = update.history || [];
  box.hidden = !history.length;
  const key = JSON.stringify([locale, history]);
  if (key === historyKey) return;
  historyKey = key;
  const first = history[0]?.version;
  const showLatest = first && first === update.next;
  if (showLatest) box.open = true;
  list.replaceChildren();
  for (const { version, notes, published } of history) {
    const [, minor, patch] = version.split('.').map(Number);
    const entry = document.createElement('details');
    entry.open = showLatest && version === first;
    const heading = document.createElement('summary');
    const label = document.createElement('strong');
    label.textContent = version;
    const type = document.createElement('span');
    type.textContent = t(patch ? 'Fixes' : minor ? 'New features' : 'Major update');
    const date = document.createElement('time');
    date.dateTime = published;
    date.textContent = new Date(published).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    heading.append(label, type, date);
    const description = document.createElement('p');
    description.textContent = notes || t('No release notes.');
    entry.append(heading, description);
    list.append(entry);
  }
}

function renderUpdates(s, busy) {
  const update = s.updates || { phase: 'disabled' };
  const { phase, github, kind, next, size } = update;
  const ready = phase === 'ready';
  const available = phase === 'available';
  const portable = ['zip', 'tar'].includes(kind);
  const locked = !!(busy || s.audioBusy || s.sessionRunning || s.pendingAudio || s.live || s.capturing);
  const banner = ready || available || phase === 'manual';
  $('update-banner').hidden = !banner || page === 'settings' || (!!next && postponedUpdate === next);
  $('update-ready').textContent = ready ? t('Update ready · Open settings')
    : t('Version {version} available · See changes', { version: next });
  $('installed-version').textContent = update.version ? t('Installed {version}', { version: update.version }) : '';
  $('auto-updates').parentElement.hidden = phase === 'disabled' || update.manualChecks;
  $('auto-updates-label').textContent = t(github ? 'Automatically check GitHub for updates' : 'Automatically check and download updates');
  $('open-releases').hidden = !github;
  $('check-updates').disabled = !['idle', 'current', 'error', 'install-error', 'available', 'manual'].includes(phase) && !(github && ready);
  $('install-update').hidden = !ready && !available;
  $('install-update').disabled = locked;
  $('install-update').textContent = available
    ? t(portable ? 'Download archive' : kind === 'deb' ? 'Download and open installer' : 'Update to {version} and restart', { version: next })
    : t(portable ? 'Show verified archive' : kind === 'deb' ? 'Open installer' : 'Restart and install');
  const phases = { disabled: 'No update feed configured for this build.', checking: 'Checking for updates…',
    current: 'Up to date', error: 'Update failed. Check your connection and try again.',
    'install-error': 'Could not install the update. Try again or install manually from GitHub.',
    available: 'Version {version} is available', manual: 'Version {version} is available on GitHub for manual installation.',
    downloading: 'Downloading update…', ready: 'Update ready. Finish active sessions before installing.', installing: 'Installing update…' };
  const staged = ready && !github && (kind === 'mac' || (kind === 'setup' && s.preferences.autoUpdates !== false));
  const status = staged ? 'Ready for the next launch. You can also restart now after finishing your session.' : phases[phase];
  const progress = $('update-progress');
  progress.hidden = !github || phase !== 'downloading';
  progress.value = update.progress || 0;
  $('update-status').textContent = [
    ready && next, t(status || '', { version: next }),
    available && size && t('{size} MB', { size: Math.ceil(size / 1024 ** 2) }),
    available && locked && t('Finish your session before installing.'),
    !progress.hidden && progress.value + '%',
  ].filter(Boolean).join(' · ');
  $('update-status').hidden = !$('update-status').textContent;
  renderReleases(update);
}

function renderSettings(s, busy) {
  renderUpdates(s, busy);
  const p = s.preferences || {};
  const id = providerId(s), claude = id === 'claude', provider = providerName(id);
  const antigravity = id === 'antigravity';
  const target = s.session?.[`${id}Target`];
  renderLanguages(p);
  const locked = profileLocked(s, busy);
  const api = s.apiConnection;
  const definition = providerDetails(s);
  $('smart-row').hidden = Boolean(api) || antigravity;
  setOptions($('provider'), providersFor(s).map(item => [item.id, t(item.name)]), id);
  $('provider').disabled = target ? locked : busy || s.connecting;
  $('provider-help').textContent = t(target ? 'Switching providers opens a new Artёmio chat.'
    : 'The provider you choose will receive earlier messages and images from this chat.');
  const supportsDesktop = id === 'codex' || claude || antigravity;
  $('account-help').hidden = !supportsDesktop;
  $('account-help').textContent = t('Artёmio reconnects after Terminal sign-in and checks the selected profile when you return from the desktop app.');
  $('open-provider-app').textContent = claude ? t('Open Claude app') : t('Open {provider} app', {provider});
  $('open-provider-app').hidden = !supportsDesktop;
  $('reconnect').textContent = t('Reconnect {provider}',{provider});
  $('reconnect').hidden = Boolean(api);
  for (const id of ['reconnect', 'open-provider-app', 'codex-login', 'claude-login', 'antigravity-login']) $(id).disabled = locked;
  $('codex-login').hidden = id !== 'codex';
  $('claude-setup').hidden = !claude || s.connected;
  $('claude-login').hidden = !claude;
  $('antigravity-setup').hidden = !antigravity || s.connected;
  $('antigravity-login').hidden = !antigravity;
  const account = s.account || {};
  const details = [
    ['Connection', s.connecting ? t('Connecting…') : t(s.connected ? '{provider} connected' : '{provider} disconnected',{provider})],
    ...(s.connected ? [['Sign-in method', connectionInfo.signInMethod(s)]] : []),
    ...(account.email ? [['Email',account.email]] : []),
    ...(account.planType ? [['Plan',account.planType]] : []),
  ];
  $('account-details').innerHTML=details.map(([label,value])=>`<dt>${t(label)}</dt><dd>${escape(value)}</dd>`).join('');
  renderApiConnection(api, definition, locked);
  const modelOptions=s.models.map(m=>[m.model, m.model ? m.displayName || m.model : t('Profile default')]);
  if(target && s.canInheritModel) modelOptions.unshift(['',t('Use {provider} chat settings',{provider})]);
  if(!modelOptions.length) modelOptions.push(['',t('No models loaded')]);
  if(s.selectedModel && !modelOptions.some(([id])=>id===s.selectedModel)) modelOptions.unshift([s.selectedModel,t('{model} · unavailable',{model:s.selectedModel})]);
  setOptions($('answer-model'),modelOptions,s.selectedModel || '');
  $('answer-model').disabled=busy || s.connecting || !s.models.length;
  const selected=s.models.find(m=>m.model===s.selectedModel);
  const efforts=s.reasoningEfforts;
  const effortOptions=efforts.map(e=>[e.reasoningEffort,reasoningEffortLabel(t, e)]);
  if (target && s.canInheritModel && id === 'codex' && !s.selectedModel) effortOptions.unshift(['',t('Use {provider} chat settings',{provider})]);
  setOptions($('answer-effort'),effortOptions,s.selectedEffort);
  $('answer-effort').disabled=busy || s.connecting || !efforts.length;
  $('answer-effort-row').hidden=(Boolean(api) || antigravity) && !efforts.length;
  const tiers=(selected?.serviceTiers || []).filter(tier=>tier.id!=='default');
  setOptions($('answer-speed'),[['default',t('Standard')],...tiers.map(tier=>[tier.id,[t(tier.name),tier.description && t(tier.description)].filter(Boolean).join(' · ')])],s.selectedServiceTier || 'default');
  $('answer-speed').disabled=busy || s.connecting || !tiers.length;
  $('answer-speed-row').hidden=(Boolean(api) || antigravity) && !tiers.length;
  $('model-description').textContent=claude ? selected?.description || '' : '';
  $('model-description').hidden=!$('model-description').textContent;
  $('model-help').textContent=t(api ? 'Models are loaded from the API server.' : target ? 'The model choice applies to this {provider} chat.' : claude ? 'Models and options come from your Claude Code CLI.' : antigravity ? 'Models come from your Antigravity CLI profile.' : 'Codex CLI lists the models available to your account.',{provider});
  const audioLocked = busy || s.listening || s.audioBusy;
  const sourceControls = [$('microphone'), $('audio-source'), $('refresh-apps')];
  for (const control of sourceControls) control.disabled = audioLocked;
  const browser = p.microphoneBrowser || '';
  $('microphone').parentElement.hidden = !!browser;
  $('microphone-browser-settings').hidden = s.windows || s.linux;
  if (!$('microphone-browser-settings').hidden) {
    const browsers = [['', t('Use Artёmio microphone')], ...microphoneBrowsers.map(({ id, name }) =>
      [id, id === 'ru.yandex.desktop.yandex-browser' ? t('Yandex Browser') : name])];
    if (browser && !browsers.some(([id]) => id === browser)) browsers.push([browser, t('Selected browser unavailable')]);
    setOptions($('microphone-browser'), browsers, browser);
    $('microphone-browser').disabled = audioLocked || !!s.pendingAudio || browsers.length === 1;
    $('setup-browser-microphone').hidden = !browser;
    $('setup-browser-microphone').disabled = audioLocked;
    const usesYandexPackage = browser === 'ru.yandex.desktop.yandex-browser';
    $('export-browser-microphone').textContent = t(usesYandexPackage ? 'Save extension package…' : 'Save extension folder…');
    $('export-browser-microphone').disabled = exportingBrowserExtension;
    $('browser-extension-saved').hidden = !s.browserExtensionPath;
    $('browser-extension-saved').textContent = s.browserExtensionPath
      ? t('Extension saved to {folder}', { folder: s.browserExtensionPath }) : '';
    $('browser-extension-folder-guide').hidden = usesYandexPackage;
    $('browser-extension-yandex-guide').hidden = !usesYandexPackage;
    $('browser-extension-yandex-note').hidden = !usesYandexPackage;
    const help = browser && !s.browserMicrophoneReady
      ? 'Install the Artёmio extension and allow microphone access in the selected browser. If it is already installed, restart the browser after updating Artёmio.'
      : 'After one-time setup, recording starts in Artёmio and uses the installed GigaAM model.';
    $('microphone-browser-help').textContent = t(microphoneBrowsers.length || browser ? help
      : 'Install a browser from the list in the extension setup guide.');
  }
  $('audio-source').disabled ||= s.applicationAudio === false;
  $('refresh-apps').hidden = s.applicationAudio === false;
  $('audio-locked').hidden = !(s.listening || s.audioBusy);
  setOptions($('microphone'), [['',t('System default microphone')],...microphones.map(d=>[d.id,d.name])], s.microphone || '');
  setOptions($('audio-source'), [['',t(s.linux ? 'Default output device' : 'All applications')],...applications.map(a=>[String(a.pid),a.name])], s.audioPid || '');
  for (const { control, field, audio } of preferenceSwitches) {
    control.checked = Boolean(p[field]);
    control.disabled = audio ? audioLocked || !!s.pendingAudio : busy;
  }
  for (const option of startupViews) {
    option.checked = option.value === p.startupView;
    option.disabled = busy;
  }
  $('echo-suppression').parentElement.hidden = $('echo-suppression-help').hidden = !!browser;
  $('diarization').parentElement.hidden = $('diarization-help').hidden = !!browser;
  $('diarization-options').hidden = !!browser || !p.diarization;
  const speakerModels = {
    'community-1': ['Pyannote Community-1', 'Uses several overlapping windows to identify speakers. About 34 MB.'],
    sherpa: ['Sherpa-ONNX', 'Fast CPU processing. About 33 MB.'],
    fluidaudio: ['FluidAudio / Core ML', 'Uses Core ML on Apple silicon. About 14 MB.'],
  };
  const engines = s.diarizationEngines || ['community-1', 'sherpa'];
  const engine = engines.includes(p.diarizationEngine) ? p.diarizationEngine : 'community-1';
  setOptions($('diarization-engine'), engines.map(key => [key, speakerModels[key][0]]), engine);
  $('diarization-engine').disabled = audioLocked || !!s.pendingAudio;
  const speakerProvider = { coreml: 'Core ML', dml: 'DirectML', webgpu: 'WebGPU', cuda: 'CUDA', cpu: 'CPU' }[s.speakerProvider];
  $('diarization-engine-help').textContent = t(speakerModels[engine][1]) +
    (engine === 'community-1' && speakerProvider ? ' ' + t('Voice matching uses {provider}.', { provider: speakerProvider }) : '');
  $('auto-reply').checked = !!p.autoReply;
  $('question-filter').value = p.questionFilter || 'mode';
  $('mic-questions').checked = !!p.micQuestions;
  for (const id of ['mic-questions','question-sensitivity','question-context','ignore-logistics']) $(id).disabled = p.questionFilter === 'all';
  $('question-context').checked = p.questionContext !== false;
  $('auto-suggestions').checked = p.autoSuggestions !== false;
  $('ignore-logistics').checked = p.ignoreLogistics !== false;
  $('question-sensitivity').value = p.questionSensitivity ?? 50;
  $('question-value').textContent = String(p.questionSensitivity ?? 50);
  window.ArtemioCaptureSources.render($('screenshot-source'), s, 'screenshot', t, act);
  window.ArtemioControls.renderScreenControls(s, t, act, 'row');
  if (s.screenContext) $('screen-use').disabled = true;
  $('screen-use-help').textContent = t(s.screenContext ? 'Selected monitors already provide context for typed questions.'
    : 'Artёmio adds a screenshot to typed questions without attachments if the model accepts images.');
  $('speech-completion').checked = !!p.speechCompletion;
  $('speech-completion-audio').hidden = p.speechToText !== 'codex' || !!browser;
  $('speech-completion-paused').hidden = !p.previewRequests;
  $('speech-completion-repair').checked = p.speechCompletionRepair !== false;
  $('speech-completion-repair').parentElement.hidden = $('speech-completion-repair-help').hidden = !p.speechCompletion;
  $('speech-completion-repair').disabled = !!p.previewRequests;
  $('speech-completion-question').checked = !!p.speechCompletionQuestion;
  $('speech-completion-question').parentElement.hidden = $('speech-completion-question-help').hidden = !p.speechCompletion;
  $('speech-completion-question').disabled = !!p.previewRequests;
  $('voice-output-settings').hidden = !!(s.windows || s.linux);
  if (!$('voice-output-settings').hidden) {
    $('voice-enabled').checked = !!p.speakAnswers;
    $('voice-first-two').checked = !!p.speakFirstTwo;
    setOptions($('voice-output'), ArtemioAnswerVoice.voiceOutputOptions(t, voiceOutputs ?? [], p.voiceOutput), p.voiceOutput || '');
    const voiceOutputHelp = $('voice-output-help');
    const voiceOutputHint = t(voiceOutputs?.length === 0
      ? 'Connect an audio output and click “Refresh audio outputs”.'
      : 'Voice playback stops when the other speaker resumes.');
    if (voiceOutputHelp.textContent !== voiceOutputHint) voiceOutputHelp.textContent = voiceOutputHint;
  }
  $('audio-processing-status').textContent = s.audioProcessingStatus || '';
  $('audio-processing-status').hidden = !!browser || !s.audioProcessingStatus;
  $('no-focus').disabled = busy || !p.contentProtection;
  $('protection-warning').hidden = !!p.contentProtection || !!s.linux;
  $('content-protection').setAttribute('aria-describedby', $('protection-warning').hidden
    ? 'privacy-help' : 'protection-warning privacy-help');
  $('language').disabled = busy;
  const speechEngine = browser ? 'gigaam' : p.speechToText || 'gigaam';
  const speechLocked = audioLocked || !!s.pendingAudio;
  // The tinyASR worker is built for macOS and Windows only.
  const tinyAsrOption = $('speech-to-text').querySelector('option[value="tinyasr"]');
  if (tinyAsrOption) tinyAsrOption.hidden = !!s.linux;
  $('speech-to-text').value = speechEngine;
  $('speech-to-text').disabled = speechLocked || !!browser;
  $('whisper-language-row').hidden = speechEngine !== 'whisper';
  $('whisper-language').disabled = speechLocked;
  $('speech-to-text-help').textContent = t(browser ? 'The browser microphone uses GigaAM. To choose another model, select “Use Artёmio microphone” below.' : {
    codex: 'Sends each speech segment to OpenAI through your Codex account. This undocumented service may stop working. If a request fails, Artёmio uses local Parakeet until you end this Listen session.',
    whisper: 'Choose the main language of the recording or Auto for mixed languages. Whisper runs on this device after its first download.',
    parakeet: 'Artёmio downloads Parakeet when it opens if the model is missing. Speech recognition runs on this device.',
    tinyasr: 'tinyASR recognizes English, Russian and Ukrainian on this device after a 39 MB download. The language is detected per segment.',
    gigaam: 'GigaAM recognizes Russian and English on this device after a 242 MB download.',
  }[speechEngine]);
  const privacy = s.privacyStatus;
  $('privacy-status').textContent = privacy ? t(s.linux ? 'Keyboard: {keyboard}'
    : s.windows ? 'Capture exclusion requested: {capture} · Keyboard: {keyboard}' : 'Capture exclusion requested: {capture} · Dock: {dock} · Keyboard: {keyboard}',{capture:t(privacy.contentProtection?'yes':'no'),dock:t(privacy.dockVisible?'visible':'hidden'),keyboard:t(privacy.keyboardFocus?'enabled':'shortcuts only')}) : '';
  if (s.linux) $('privacy-help').textContent = t('The window can appear in screenshots and screen sharing.');
  else if (s.windows) $('privacy-help').textContent = t('Hides the taskbar button and requests screen-capture exclusion from Windows.');
  renderProcessName(s, busy);
  renderShortcuts(p.shortcuts || {});
  renderQuickReplies(s, busy);
  localizeDocument(document, locale);
}

function renderProcessName({ preferences, launchName, windows }, busy) {
  const mode = preferences.processNameMode || 'default';
  const input = $('custom-window-title');
  $('process-name-mode').value = mode;
  $('process-name-mode').disabled = input.disabled = busy;
  $('custom-window-title-row').hidden = mode !== 'custom';
  if (!autosave.pending(input.id) && document.activeElement !== input) input.value = preferences.customWindowTitle || '';
  const help = mode === 'random' ? t('Each launch gives the main process and windows a new random name.')
    : mode === 'custom' ? t('On the next launch, only the window title will change.')
    : t('Artёmio will use its standard names on the next launch.');
  $('process-name-help').textContent = help + (mode === 'random' && windows
    ? ' ' + t('Windows requires a packaged app in a writable folder that supports hard links.') : '');
  const status = $('process-name-status');
  status.hidden = !launchName?.failed && !launchName?.processName;
  status.classList.toggle('warning', !!launchName?.failed);
  status.textContent = launchName?.failed ? t('The process name could not be changed. Only the window title changed.')
    : launchName?.processName ? t('The current process name is {name}.', { name: launchName.processName }) : '';
}

const apiEdits = new Map();
let applyingApi;

function renderApiEditError(pending) {
  const failure = pending?.failure;
  const error = $('api-edit-error');
  error.hidden = $('api-discard').hidden = !failure;
  error.textContent = !failure ? '' : failure.notice
    ? renderMessage(t, failure.notice) : failure.error || t('Changes not saved');
}

function renderApiConnection(api, definition, locked) {
  const form = $('api-connection-form');
  form.hidden = !api;
  const provider = api ? definition.id : '';
  const changed = form.dataset.provider !== provider;
  form.dataset.provider = provider;
  const saved = api?.draft || api;
  const pending = apiEdits.get(provider);
  const edit = pending?.fields;
  const signature = api ? JSON.stringify([provider, saved.baseURL, saved.manualModel]) : '';
  if (changed || (!edit && signature !== apiFormSignature)) {
    apiFormSignature = signature;
    // Keep the cursor and the exact text while a user is still editing.
    if (changed || document.activeElement !== $('api-base-url')) $('api-base-url').value = (edit || saved)?.baseURL || '';
    if (changed || document.activeElement !== $('api-model-id')) $('api-model-id').value = (edit || saved)?.manualModel || '';
    if (changed) $('api-key').value = edit?.apiKey || '';
  }
  if (!api) return;
  renderApiEditError(pending);
  $('custom-api-help').hidden = definition.id !== 'custom';
  $('api-base-url').readOnly = !definition.editableURL;
  $('api-transport-help').hidden = !definition.editableURL;
  $('api-key-label').textContent = t(definition.requiresKey ? 'API key' : 'API key (optional)');
  $('api-key-status').textContent = t(saved.sessionOnly ? 'The key is available until you quit Artёmio.'
    : saved.hasKey ? 'An API key is saved. Enter a new key to replace it.' : '');
  $('remove-api-key').hidden = !saved.hasKey && !api.hasKey;
  for (const id of ['api-base-url','api-key','api-model-id','connect-api','remove-api-key','api-discard']) $(id).disabled = locked || applyingApi === provider;
  if (provider === 'custom' && !$('api-base-url').value.trim()) $('api-key').disabled = true;
}
function renderQuickReplies(s, busy) {
  const defaults = s.quickReplyDefaults || [];
  const prompts = s.preferences.quickReplies || [];
  const fields = $('quick-reply-fields');
  // Keep the focused input (including its caret and undo stack) across saves.
  if (fields.children.length !== defaults.length) {
    fields.innerHTML = defaults.map((_, index) => `<div class="quick-reply" data-quick-reply-row="${index}">
      <label for="quick-reply-${index}"></label>
      <div class="quick-reply-input">
        <input id="quick-reply-${index}" data-quick-reply="${index}" value="${escape(prompts[index])}" maxlength="2000">
        <button class="secondary" data-quick-reply-add type="button"></button>
      </div>
      <ul class="quick-reply-files" hidden></ul>
      <p class="quick-reply-error hint" role="alert" hidden></p>
    </div>`).join('');
  }
  const locked = busy || quickReplyFilePending;
  for (const row of fields.children) {
    const index = Number(row.dataset.quickReplyRow);
    const label = t('Quick reply {index}', {index:index+1});
    row.querySelector('label').textContent = label;
    const input = row.querySelector('input');
    input.placeholder = defaults[index];
    const value = prompts[index] ?? '';
    if (!autosave.pending('quick-replies') && input.value.trim() !== value) input.value = value;
    const add = row.querySelector('[data-quick-reply-add]');
    add.textContent = t('Attach files…');
    add.setAttribute('aria-label', t('Attach files to quick reply {index}', {index:index+1}));
    add.disabled = locked;
    const files = s.quickReplyAttachments?.[index] || [];
    const list = row.querySelector('ul');
    const error = row.querySelector('[role="alert"]');
    if (!error.hidden && error.dataset.notice) error.textContent = renderMessage(t, JSON.parse(error.dataset.notice));
    const key = JSON.stringify([files, locale]);
    if (list.dataset.key !== key) {
      list.innerHTML = files.map(({id,name,preview}) => `<li title="${escape(name)}">
        ${preview ? `<img src="${escape(preview)}" alt="">` : ''}
        <span>${window.ArtemioFileIcon(name, preview ? 'image' : 'document')}${escape(name)}</span>
        <button data-quick-reply-remove="${escape(id)}" type="button" aria-label="${escape(t('Remove “{name}”', {name}))}">×</button>
      </li>`).join('');
      list.dataset.key = key;
      list.hidden = !files.length;
    }
    for (const button of list.querySelectorAll('button')) button.disabled = locked;
  }
  updateReplyStatus();
}
function showUnsaved(status, changed, field) {
  const appearing = status.hidden && changed;
  status.hidden = !changed;
  // The new sticky save row can cover the field at the bottom of the window.
  if (appearing) field?.scrollIntoView?.({ block: 'nearest' });
}
function updateReplyStatus(field) {
  const saved = state.preferences.quickReplies || [];
  const changed = Array.from($('quick-reply-fields').querySelectorAll('[data-quick-reply]'))
    .some(input => input.value.trim() !== (saved[input.dataset.quickReply] || ''));
  showUnsaved($('replies-dirty'), changed, field);
}
// Read and write the same property for every switch. Only audio processing
// switches use the stricter lock while a recording is running.
function bindSetting(id, field, property, action = 'preferences') {
  const control = $(id);
  control.onchange = () => act(action, { [field]: control[property] });
  return control;
}

function bindSwitch(id, field, audio = false) {
  return { control: bindSetting(id, field, 'checked'), field, audio };
}

const preferenceSwitches = [
  bindSwitch('auto-updates', 'autoUpdates'),
  bindSwitch('screen-use', 'screenUse'),
  bindSwitch('smart', 'smart'),
  bindSwitch('auto-notes', 'autoNotes'),
  bindSwitch('start-in-stealth-mode', 'startInStealthMode'),
  bindSwitch('start-in-mini-mode', 'startInMiniMode'),
  bindSwitch('content-protection', 'contentProtection'),
  bindSwitch('no-focus', 'noFocusWhenPrivate'),
  bindSwitch('preview-requests', 'previewRequests'),
  bindSwitch('request-details', 'showRequestDetails'),
  bindSwitch('hardware-acceleration', 'hardwareAcceleration'),
  bindSwitch('echo-suppression', 'echoSuppression', true),
  bindSwitch('diarization', 'diarization', true),
  bindSwitch('refine-speakers', 'refineSpeakers', true),
];

const startupViews = document.querySelectorAll('#startup-view input');
for (const option of startupViews) {
  option.onchange = () => act('preferences', { startupView: option.value });
}

function renderShortcuts(shortcuts) {
  const fields = $('shortcut-fields');
  const saved = JSON.stringify(shortcuts);
  let focusedShortcut;
  if (!autosave.pending('shortcuts') && fields.dataset.key !== saved) {
    focusedShortcut = document.activeElement?.dataset?.shortcut;
    cancelShortcutRecording();
    fields.innerHTML = Object.entries(shortcuts).map(([key, value]) => {
      const id = `shortcut-${escape(key)}`;
      return `<div class="row"><span id="${id}-label"></span><button type="button" class="shortcut-button" data-shortcut="${escape(key)}" data-accelerator="${escape(value)}" aria-labelledby="${id}-label ${id}-value"><span id="${id}-value" aria-live="polite"></span></button></div>`;
    }).join('');
    fields.dataset.key = saved;
    $('shortcuts-dirty').hidden = true;
  }
  for (const button of fields.querySelectorAll('[data-shortcut]')) {
    const key = button.dataset.shortcut;
    button.previousElementSibling.textContent = key.startsWith('quickReply')
      ? t('Quick reply {index}', {index:key.slice(10)})
      : t(SHORTCUT_LABELS[key] || key);
    renderShortcutButton(button);
    if (key === focusedShortcut) button.focus();
  }
}

function renderShortcutButton(button) {
  const recording = shortcutRecording?.button === button ? shortcutRecording : null;
  button.toggleAttribute('data-recording', !!recording);
  const text = recording
    ? (recording.modifiers ? `${formatShortcut(recording.modifiers, state)}+…` : t('Press a shortcut…'))
    : formatShortcut(button.dataset.accelerator, state) || t('Disabled');
  if (button.firstElementChild.textContent !== text) button.firstElementChild.textContent = text;
}

window.artemio.onShortcutModifiers(modifiers => {
  if (!shortcutRecording) return;
  shortcutRecording.modifiers = modifiers;
  renderShortcutButton(shortcutRecording.button);
});

function cancelShortcutRecording() {
  if (!shortcutRecording) return;
  const { button } = shortcutRecording;
  shortcutRecording = null;
  renderShortcutButton(button);
  void window.artemio.cancelShortcutRecording().catch(console.error);
}

$('shortcut-fields').addEventListener('focusout', event => {
  if (event.target === shortcutRecording?.button) cancelShortcutRecording();
});
$('shortcut-fields').addEventListener('click', async event => {
  const button = event.target.closest('[data-shortcut]');
  if (!button) return;
  const wasRecording = shortcutRecording?.button === button;
  cancelShortcutRecording();
  if (wasRecording) return;
  button.focus({ preventScroll: true });
  const recording = { button };
  shortcutRecording = recording;
  renderShortcutButton(button);
  try {
    const value = await window.artemio.recordShortcut();
    if (shortcutRecording === recording && typeof value === 'string' && value !== button.dataset.accelerator) {
      button.dataset.accelerator = value;
      const shortcuts = Object.fromEntries([...document.querySelectorAll('[data-shortcut]')]
        .map(({ dataset }) => [dataset.shortcut, dataset.accelerator]));
      showUnsaved($('shortcuts-dirty'), true, button);
      autosave.schedule('shortcuts', async () => {
        const result = await act('preferences', { shortcuts });
        if (result.ok) {
          $('shortcuts-dirty').hidden = true;
          $('shortcut-fields').dataset.key = JSON.stringify(shortcuts);
          if (result.value) render(result.value);
        }
        return result.ok;
      });
      void autosave.flush('shortcuts');
    }
  } catch {
    renderProblem(t('Could not record the shortcut. Try again.'));
  } finally {
    if (shortcutRecording === recording) {
      shortcutRecording = null;
      renderShortcutButton(button);
    }
  }
});

function navigateDashboard({ target, detail }) {
  const pageLink = target.closest('[data-page],[data-goto]');
  if (pageLink) {
    const { page, goto } = pageLink.dataset;
    if (goto === 'materials' && pageLink.closest('#start-context-card')) materialsView.resetEditor();
    // Links inside a page disappear on navigation. Keyboard activation also
    // moves directly into the page, while a mouse can stay on the sidebar.
    showPage(page || goto, !!goto || detail === 0);
    if (pageLink.dataset.section) {
      const section = $(pageLink.dataset.section);
      section.querySelector('h2').focus({ preventScroll: true });
      section.scrollIntoView?.({ block: 'start' });
    }
  }
  const tab = target.closest('[data-settings]');
  if (!tab) return;
  showSettings(tab.dataset.settings);
  document.querySelector('main').scrollTop = 0;
  saveWorkspace();
}

document.addEventListener('click', navigateDashboard);
window.installArtemioDashboardNavigation({
  $, t: (key, values) => t(key, values), getState: () => state, showPage, settingsSearch,
  blocked: () => !!shortcutRecording || connectionInfo.open,
});
bindActions(act, {
  'hide-windows': 'hide-windows',
  'check-updates': 'check-updates',
  'open-releases': 'open-releases',
  'dismiss-error': 'dismiss-error',
  'download-speech-model': 'download-speech-model',
  start: 'start',
});

$('kde-blur').onchange = () => act('kde-blur', $('kde-blur').checked);
$('windows-backdrop').onchange = () => act('windows-backdrop', $('windows-backdrop').value);
const desktopTools = window.createArtemioDesktopTools({
  act, t: key => t(key), getState: () => state, saveWorkspace, menu: $('dashboard-menu'),
});
const commandPalette = window.createArtemioCommandPalette({
  t: key => t(key), getState: () => state, navigate: showPage,
  commands() {
    const commands = [
      ...desktopTools.commands(),
      [state.session?.incognito ? 'Continue incognito chat' : $('start-new').hidden ? 'New meeting' : 'Continue current chat', () => $('start').click()],
      ['Open widget', () => $('start-mini').click()],
    ];
    if (!$('start-new').hidden && !$('start-new').disabled) commands.push(['New meeting', () => $('start-new').click()]);
    if (!$('start-incognito').hidden && !$('start-incognito').disabled) commands.push(['New incognito chat', () => $('start-incognito').click()]);
    if (!$('project-chat').disabled) commands.push(['Continue project chat', () => $('project-chat').click()]);
    if (!$('provider-chats').hidden) commands.push(['Continue in an existing chat', () => showPage('provider-chats')]);
    commands.push(['Permissions', () => showPage('permissions')]);
    if (!$('connect-obsidian').disabled) commands.push(['Connect Obsidian…', () => { showPage('materials'); $('connect-obsidian').click(); }]);
    commands.push(['Create theme', () => { showPage('appearance'); $('create-theme').click(); }]);
    for (const [label, id] of [
      ['New profile', 'new-material-profile'], ['Paste text…', 'add-text'],
      ['Add note…', 'add-knowledge-note'], ['Add memory…', 'add-memory'],
    ]) {
      const button = $(id);
      if ($(button.getAttribute('aria-controls')).hidden) commands.push([label, () => { showPage('materials'); button.click(); }]);
    }
    return commands;
  },
});
$('dashboard-commands').onclick = commandPalette.open;
window.artemio.onCommand?.(name => {
  if ((name === 'tasks' || name === 'workspaces') && !shortcutRecording) desktopTools.open(name);
  if (name === 'command-palette' && !shortcutRecording) commandPalette.open();
});
const dashboardMenu = $('dashboard-menu');
dashboardMenu.onclick = () => {
  // Keep the anchor under the dots even when the native menu opens to the left.
  const { left, right, bottom } = dashboardMenu.getBoundingClientRect();
  return act('dashboard-menu', { x: (left + right) / 2, y: bottom });
};

const startMode = $('start-mode');
const startProvider = $('start-provider');
startMode.onchange = () => act('mode', startMode.value);
startProvider.onchange = () => {
  const selection = startProvider.value;
  if (selection) return act('provider', selection);
};
$('close-chat').onclick = async () => {
  const result = await act('close-chat', state.session.id);
  if (result.ok && result.value) {
    render(result.value);
    if ($('close-chat').hidden && page === 'start') $('start').focus();
  }
};
$('start-new').onclick = () => act('start', { newChat: true });
$('start-incognito').onclick = () => act('start', { incognito: true });
$('start-mini').onclick = () => act('start', { mini: true });
for (const provider of ['codex', 'claude', 'antigravity']) {
  for (const prefix of ['start', 'account']) {
    const select = $(`${prefix}-${provider}-profile`);
    select.onchange = async () => {
      const result = await act(`${provider}-profile`, select.value);
      if (result.ok && result.value) render(result.value);
      else if (state) render(state);
    };
    const choose = prefix === 'account' && provider === 'codex' ? 'choose-codex-profile-folder' : `choose-${prefix}-${provider}-profile-folder`;
    $(choose).onclick = () => act(`choose-${provider}-profile-folder`);
    $(`refresh-${prefix}-${provider}-profiles`).onclick = () => act(`refresh-${provider}-profiles`);
  }
}
const providerSelect = $('provider');
providerSelect.onchange = async () => {
  const provider = providerSelect.value;
  if (state?.apiConnection && !await autosave.flush('api:' + providerId(state))) {
    providerSelect.value = providerId(state);
    return;
  }
  return act('provider', provider);
};
function refreshApiForm() {
  if (state) renderApiConnection(state.apiConnection, providerDetails(state), profileLocked(state, state.busy || state.requesting));
}
function queueApiSettings() {
  if (!state?.apiConnection) return;
  const provider = providerId(state);
  const fields = {
    provider, baseURL: $('api-base-url').value, manualModel: $('api-model-id').value, apiKey: $('api-key').value,
  };
  const pending = { fields };
  apiEdits.set(provider, pending);
  renderApiEditError();
  autosave.schedule('api:' + provider, async () => {
    // A dismissed HTTP warning must not reopen on every blur or navigation.
    if (pending.failure?.ok && applyingApi !== provider) return false;
    const result = await act('save-api-settings', fields);
    if (apiEdits.get(provider) !== pending) return true;
    if (!result.ok || result.value === null) {
      pending.failure = result;
      if (providerId(state) === provider) renderApiEditError(pending);
      return false;
    }
    apiEdits.delete(provider);
    if (providerId(state) === provider) {
      if (result.value) state = { ...state, apiConnection: result.value };
      if (document.activeElement !== $('api-key')) $('api-key').value = '';
      refreshApiForm();
    }
    return true;
  });
}
$('api-discard').onclick = () => {
  const provider = providerId(state);
  if (!apiEdits.get(provider)?.failure) return;
  autosave.cancel('api:' + provider);
  apiEdits.delete(provider);
  $('api-key').value = '';
  apiFormSignature = undefined;
  refreshApiForm();
};
$('api-model-id').oninput = $('api-key').oninput = queueApiSettings;
$('api-key').onblur = () => {
  if (!apiEdits.has(providerId(state))) $('api-key').value = '';
};
$('api-base-url').oninput = () => {
  // Never carry a typed secret over to a different destination.
  $('api-key').value = '';
  if (providerId(state) === 'custom') $('api-key').disabled = !$('api-base-url').value.trim();
  queueApiSettings();
};
async function applyApiConnection(removeKey = false) {
  if (!state?.apiConnection || $('connect-api').disabled) return;
  const provider = providerId(state);
  applyingApi = provider;
  refreshApiForm();
  try {
    if (removeKey && apiEdits.has(provider)) {
      $('api-key').value = '';
      queueApiSettings();
    }
    const saved = await autosave.flush('api:' + provider);
    if ((!saved && !removeKey) || providerId(state) !== provider) return;
    $('api-key').value = '';
    const result = await act('configure-api', removeKey ? { provider, removeKey } : { provider });
    if (result.ok && result.value) render(result.value);
  } finally {
    applyingApi = undefined;
    refreshApiForm();
  }
}
$('api-connection-form').onsubmit = event => { event.preventDefault(); return applyApiConnection(); };
$('remove-api-key').onclick = () => applyApiConnection(true);
window.ArtemioControls.bindSelections(act, 'answer-model', {
  'answer-model': 'model', 'answer-effort': 'effort', 'answer-speed': 'serviceTier',
});
bindActions(act, { 'close-settings': 'start', 'open-about': 'open-about' });
$('ui-locale').onchange = async () => {
  const result = await act('ui-locale', $('ui-locale').value);
  if (result.ok && result.value) render(result.value);
};
bindActions(act, {
  reconnect: 'connect',
  'open-provider-app': 'open-provider-app',
  'codex-login': 'codex-login',
  'claude-setup': 'claude-setup',
  'claude-login': 'claude-login',
  'antigravity-setup': 'antigravity-setup',
  'antigravity-login': 'antigravity-login',
});

for (const id of ['permissions', 'microphone-permission']) $(id).onclick = async () => {
  const result = await act(id);
  if (result.ok && result.value) render(result.value);
};
$('finish-permissions').onclick = () => completeSetup();
$('setup-complete').onclick = () => completeSetup($('setup-model').value);
async function completeSetup(provider) {
  if (finishingPermissions) return;
  finishingPermissions = true;
  $('setup-complete').disabled = $('finish-permissions').disabled = true;
  try {
    const result = await act('finish-permissions-onboarding', provider);
    if (result.ok && result.value) {
      render(result.value);
      if (provider && !result.value.permissionsOnboarding) showPage('account');
    }
  } finally {
    finishingPermissions = false;
    $('setup-complete').disabled = $('finish-permissions').disabled = false;
  }
}
const audioInputs = { microphone: $('microphone'), audioPid: $('audio-source') };
function saveAudioInputs() {
  const { microphone, audioPid } = audioInputs;
  return act('settings', { microphone: microphone.value, audioPid: audioPid.value });
}
for (const control of Object.values(audioInputs)) control.onchange = saveAudioInputs;
$('microphone-browser').onchange = async () => {
  const result = await act('preferences', { microphoneBrowser: $('microphone-browser').value });
  if (result.ok && result.value) render(result.value);
  else if (state) render(state);
};
$('setup-browser-microphone').onclick = () => act('setup-browser-microphone');
$('export-browser-microphone').onclick = async () => {
  if (exportingBrowserExtension) return;
  exportingBrowserExtension = true;
  $('export-browser-microphone').disabled = true;
  try {
    const result = await act('export-browser-microphone');
    if (result.ok && result.value) render(result.value);
  } finally {
    exportingBrowserExtension = false;
    $('export-browser-microphone').disabled = false;
  }
};
const refreshApplications = $('refresh-apps');
refreshApplications.onclick = async () => {
  refreshApplications.disabled = true;
  const { ok, value } = await act('applications');
  if (ok) {
    applications = value.applications.sort((left, right) => left.name.localeCompare(right.name, locale));
    renderSettings(state, state.busy || state.requesting);
  }
  refreshApplications.disabled = false;
};
bindSetting('question-filter', 'questionFilter', 'value', 'widget-preferences');
bindSetting('mic-questions', 'micQuestions', 'checked', 'widget-preferences');
bindSetting('question-context', 'questionContext', 'checked', 'widget-preferences');
bindSetting('auto-suggestions', 'autoSuggestions', 'checked', 'widget-preferences');
bindSetting('ignore-logistics', 'ignoreLogistics', 'checked', 'widget-preferences');
$('question-sensitivity').oninput = () => { $('question-value').textContent = $('question-sensitivity').value; };
$('question-sensitivity').onchange = () => act('widget-preferences', { questionSensitivity: Number($('question-sensitivity').value) });
bindSetting('auto-reply', 'autoReply', 'checked', 'widget-preferences');
bindSetting('voice-first-two', 'speakFirstTwo', 'checked', 'widget-preferences');
bindSetting('speech-completion', 'speechCompletion', 'checked', 'widget-preferences');
bindSetting('speech-completion-repair', 'speechCompletionRepair', 'checked', 'widget-preferences');
bindSetting('speech-completion-question', 'speechCompletionQuestion', 'checked', 'widget-preferences');
bindSetting('voice-enabled', 'speakAnswers', 'checked', 'widget-preferences');
bindSetting('voice-output', 'voiceOutput', 'value', 'widget-preferences');
$('refresh-voice-outputs').onclick = loadSources;
bindSetting('language', 'language', 'value');
bindSetting('process-name-mode', 'processNameMode', 'value');
$('custom-window-title').oninput = event => {
  const customWindowTitle = event.target.value;
  autosave.schedule('custom-window-title', async () => {
    const result = await act('preferences', { customWindowTitle });
    return result.ok;
  });
};
$('custom-window-title').onchange = () => autosave.flush('custom-window-title');
bindSetting('speech-to-text', 'speechToText', 'value');
bindSetting('diarization-engine', 'diarizationEngine', 'value');
bindSetting('whisper-language', 'whisperLanguage', 'value');

$('reset-shortcuts').onclick = async () => {
  cancelShortcutRecording();
  autosave.cancel('shortcuts');
  await autosave.flush('shortcuts');
  const result=await act('reset-shortcuts');
  if(result.ok && result.value) {
    delete $('shortcut-fields').dataset.key;
    render(result.value);
  }
};
$('save-quick-replies').onclick = () => autosave.flush('quick-replies');
$('save-shortcuts').onclick = () => autosave.flush('shortcuts');
$('quick-reply-fields').oninput = event => {
  updateReplyStatus(event?.target);
  const quickReplies = [...document.querySelectorAll('[data-quick-reply]')].map(input => input.value);
  autosave.schedule('quick-replies', async () => {
    const result = await act('preferences', { quickReplies });
    if (result.ok && result.value) render(result.value);
    return result.ok;
  });
};
$('quick-reply-fields').onclick = async event => {
  const button = event.target.closest('[data-quick-reply-add],[data-quick-reply-remove]');
  if (!button || button.disabled || quickReplyFilePending) return;
  const row = button.closest('[data-quick-reply-row]');
  const index = Number(row.dataset.quickReplyRow);
  const id = button.dataset.quickReplyRemove;
  const error = row.querySelector('[role="alert"]');
  error.hidden = true;
  quickReplyFilePending = true;
  renderQuickReplies(state, state.busy || state.requesting);
  try {
    const result = id ? await act('remove-quick-reply-file', {index,id}) : await act('add-quick-reply-files', index);
    if (result.ok && result.value) render(result.value);
    if (!result.ok) {
      error.dataset.notice = result.notice ? JSON.stringify(result.notice) : '';
      error.textContent = result.notice ? renderMessage(t, result.notice) : result.error;
      error.hidden = false;
    }
  } finally {
    quickReplyFilePending = false;
    renderQuickReplies(state, state.busy || state.requesting);
    if (button.isConnected) button.focus();
    else row.querySelector('[data-quick-reply-add]').focus();
  }
};

window.artemio.onNavigate?.(name => {
  if (name?.workspace) {
    const { page, top } = name.workspace;
    if (settingsSections.includes(page) || ['start', 'history', 'materials', 'modes'].includes(page)) {
      showPage(page, false, top);
    }
    return;
  }
  if (name === 'materials') materialsView.resetEditor();
  if (name === 'provider-chats' || settingsSections.includes(name) || document.getElementById(`page-${name}`)) showPage(name);
});
window.artemio.onState(render);
window.artemio.snapshot().then(s => { if (!state && s.modes) render(s); });
