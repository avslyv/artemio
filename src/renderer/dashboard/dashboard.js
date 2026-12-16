const $ = id => document.getElementById(id);
const { bindActions, escapeHtml: escape, setOptions } = window.ArtemioControls;
const { interfaceLocales, resolveLocale, renderMessage, translator, localizeDocument, modeName, sessionTitle, count, renderModelDownload, formatShortcut, reasoningEffortLabel } = ArtemioI18n;
// Display order comes from the platform's shortcut preferences.
const SHORTCUT_LABELS = {
  // Window and session
  sessionToggle: 'Start or end a session',
  visibility: 'Show / hide Artёmio',
  hideWindows: 'Hide / show all windows',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  moveUp: 'Move up',
  moveDown: 'Move down',
  // Input
  focus: 'Type a question',
  listen: 'Listen / pause',
  screenshot: 'Queue screenshot',
  assist: 'Send',
  transcribeMode: 'Transcribe mode',
  screenTranscript: 'Quick Assist',
  // Conversation
  new: 'New chat',
  findChat: 'Find in chat',
  previousAnswer: 'Previous reply',
  nextAnswer: 'Next reply',
  replayAnswer: 'Replay latest answer',
  scrollUp: 'Scroll up',
  scrollDown: 'Scroll down',
};
let state, page = 'start';
let quickReplyFilePending = false;
let locale = 'en', t = translator(locale);
const languageOptions = interfaceLocales.map(({ id, name }) => [id, name]);

async function act(name, value) {
  if (name === 'dismiss-error') renderProblem('');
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
const recentChats = { codex: { chats: [] }, claude: { chats: [] }, antigravity: { chats: [] } };
const providerChatIds = {
  codex: { label: 'Codex chat ID or link', placeholder: 'codex://threads/…', home: 'connectedCodexProfile' },
  claude: { label: 'Claude chat ID', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', home: 'connectedClaudeProfile' },
  antigravity: { label: 'Antigravity chat ID', placeholder: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', home: 'connectedAntigravityProfile' },
};
const defaultProviders = [{ id: 'codex', name: 'Codex', externalChats: true }, { id: 'claude', name: 'Claude Code', externalChats: true }];
const providerId = s => s.selectedProvider || 'codex';
const providersFor = s => s?.providers || defaultProviders;
const providerDetails = (s, id = providerId(s)) => providersFor(s).find(provider => provider.id === id);
const providerName = id => t(providerDetails(state, id)?.name || id);
const profileLocked = (s, busy) => !!(busy || s.connecting || s.capturing || s.audioBusy || s.listening || s.pendingAudio);
let apiFormSignature;

function recentFor(s, id = providerId(s)) {
  const recent = recentChats[id];
  const home = s[providerChatIds[id].home];
  const account = s.account?.email;
  if (recent.home !== home || recent.account !== account) {
    recentChats[id] = { home, account, chats:[] };
  }
  return recentChats[id];
}

const number = n => Number(n || 0).toLocaleString(locale);
const chars = n => count(locale, n, 'characters');
const historyView = window.createArtemioHistoryView({
  $, act, escape, getLocale: () => locale, t: (key, values) => t(key, values), providerName, number, onChange: render,
});
const modeEditor = window.createArtemioModeEditor({
  $, act, setOptions, modeName, t: (key, values) => t(key, values),
  getState: () => state, getLocale: () => locale, isVisible: () => page === 'modes', onChange: render,
});
const materialsView = window.createArtemioMaterialsView({
  $, act, setOptions, escape, chars, t: (key, values) => t(key, values),
  getState: () => state, getLocale: () => locale, isVisible: () => page === 'materials', onChange: render,
});
const providerChatsDisabled = s => !s.connected || s.connecting || s.busy || s.requesting || s.capturing || s.audioBusy;
const providerChatSelection = () => ($('provider-chat-manual').open && $('provider-chat-id').value.trim()) || $('provider-chat-recent').value || '';
function showPage(name) {
  if (state?.permissionsOnboarding) return;
  cancelShortcutRecording();
  if (name === 'provider-chats' && state?.apiConnection) name = 'account';
  const chooseProviderChat = name === 'provider-chats';
  if (chooseProviderChat) name = 'start';
  const settingsPage = ['general','account','shortcuts','guide'].includes(name);
  const section = settingsPage ? name : 'general';
  if (settingsPage) name = 'settings';
  if (name === 'materials') void act('reload-context');
  selectPage(name);
  if (name === 'settings') showSettings(section);
  if (chooseProviderChat) $('provider-chats').open = true;
  if (state) render(state);
  if (name === 'history' && state) historyView.refresh();
  if (name === 'permissions') setupStep('access');
  if (chooseProviderChat) {
    $('provider-chats').scrollIntoView?.({ block: 'nearest' });
    const recent = $('provider-chat-recent');
    (recent.disabled ? $('provider-chat-heading') : recent).focus();
  }
}
function selectPage(name) {
  page = name;
  const destination = 'page-' + name;
  const selectedTab = name === 'permissions' ? 'settings' : name;
  for (const section of document.querySelectorAll('.page')) {
    section.hidden = section.id !== destination;
  }
  for (const link of document.querySelectorAll('[data-page]')) {
    link.classList.toggle('selected', selectedTab === link.dataset.page);
  }
  document.querySelector('main').scrollTop = 0;
}
function showSettings(section) {
  if (section !== 'shortcuts') cancelShortcutRecording();
  for (const pane of document.querySelectorAll('[data-settings-page]')) pane.hidden=pane.dataset.settingsPage!==section;
  for (const tab of document.querySelectorAll('[data-settings]')) {
    const active=tab.dataset.settings===section;
    tab.classList.toggle('selected', active);
    if(active) tab.setAttribute('aria-current','page'); else tab.removeAttribute('aria-current');
  }
  if(section==='general') void loadSources();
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
    setOptions($('setup-model'), providersFor(state).map(item => [item.id, t(item.name)]), state.selectedProvider);
    $('setup-model').onchange();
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
    : Object.hasOwn(recentChats, id) ? 'Use the existing CLI login on this computer.'
    : 'Enter the server address or API key in the next step.');
};
$('setup-access').onclick = () => setupStep('access');
$('setup-connection').onclick = $('permissions-next').onclick = () => setupStep('connection');

function render(s) {
  const wasOnboarding = state?.permissionsOnboarding;
  state = s;
  locale = resolveLocale(s.preferences?.uiLocale);
  t = translator(locale);
  localizeDocument(document, locale);
  const onboarding = !!s.permissionsOnboarding;
  $('dashboard-layout').hidden = false;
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
  $('dashboard-return').textContent = t(s.windows || s.linux
    ? 'Open the dashboard from ··· → Dashboard, the system tray icon, or {shortcut}.'
    : s.preferences.contentProtection
    ? 'Open the dashboard from ··· → Dashboard or press {shortcut}.'
    : 'Open the dashboard from ··· → Dashboard, the menu-bar icon, or {shortcut}.',
  { shortcut: formatShortcut('CommandOrControl+,', s) });
  const busy = s.busy || s.requesting;
  const { status, connected } = s;
  $('connection').textContent = status;
  $('connection-dot').classList.toggle('ready', connected);
  renderModelDownload($('model-download'), s.speechModelDownload, locale);
  renderStart(s, busy);
  materialsView.render(s);
  modeEditor.render(s);
  historyView.render(s);
  renderSettings(s, busy);
  if (page === 'start' && !$('provider-chats').hidden && $('provider-chats').open) void loadRecentChats(true);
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
  const id = providerId(s), provider = providerName(id);
  const target = s.session?.[`${id}Target`];
  $('start-options').hidden = !s.supportsModes;
  $('start-provider').parentElement.hidden = !!target;
  $('start-context-card').hidden = !s.supportsModes;
  setOptions($('start-mode'), s.modes.map(m => [m.id, modeName(t, m)]), s.modeId);
  $('start-mode').disabled = busy;
  const configured = s.configuredProviderIds || (s.connected ? [id] : []);
  const providerOptions = providersFor(s).filter(item => configured.includes(item.id)).map(item => [item.id, t(item.name)]);
  if (!configured.includes(id)) providerOptions.unshift(['', t('Choose a connection in Settings')]);
  setOptions($('start-provider'), providerOptions, configured.includes(id) ? id : '');
  $('start-provider').querySelector('option[value=""]')?.setAttribute('disabled', '');
  $('start-provider').disabled = busy || s.connecting || !configured.length;
  $('start-api-address').textContent = s.apiConnection?.baseURL || '';
  materialsView.renderStart(s);
  const continuing = !!(target || s.session?.messages?.length || s.session?.transcript?.length || s.session?.notes || s.sessionRunning);
  $('start').className = continuing ? 'secondary' : 'primary';
  $('start').querySelector('span').textContent = t(continuing ? 'Continue current chat' : 'New meeting');
  $('start').title = continuing ? t('Return to “{title}”', {title:sessionTitle(t, s.session)}) : '';
  const canClose = s.session && (continuing || s.sessions.some(chat => chat.id === s.session.id) || s.sessionRunning || s.listening || s.pendingAudio);
  const locked = busy || s.audioBusy;
  const closeButton = $('close-chat');
  closeButton.hidden = !canClose;
  closeButton.disabled = Boolean(locked || s.capturing || s.connecting);
  const newButton = $('start-new');
  newButton.disabled = locked;
  newButton.hidden = !continuing;
  const externalChats = Object.hasOwn(recentChats, id);
  $('project-chat').disabled = !!locked;
  $('project-chat').onclick = () => {
    if (externalChats && s.connected && !s.connecting) return showPage('provider-chats');
    showPage('history');
    return historyView.openProject(s.materialProfileId);
  };
  $('provider-chats').hidden = !externalChats;
  if (!externalChats) return;
  const available = s.connected && !s.connecting;
  const disabled = providerChatsDisabled(s);
  const recentState = recentFor(s, id);
  const { chats, loading, attempted, failed } = recentState;
  const input = $('provider-chat-id');
  const recent = $('provider-chat-recent');
  const scope = `${id}:${recentState.home || ''}`;
  const sameScope = input.dataset.scope === scope;
  if (!sameScope) { input.value = ''; input.dataset.scope = scope; }
  $('provider-chat-heading').textContent = t('Continue in an existing {provider} chat', {provider});
  const { label, placeholder } = providerChatIds[id];
  $('provider-chat-id-label').textContent = t(label);
  input.placeholder = placeholder;
  $('provider-chat-help').textContent = t(id === 'antigravity'
    ? 'Choose a chat from the connected profile. Artёmio imports Antigravity Desktop chats automatically when you open them.'
    : 'Choose a local chat on this Mac. Artёmio displays the messages you send from this window.');
  $('provider-chat-current').hidden = !target;
  $('provider-chat-current').textContent = target ? t('Sending to {provider}: {title}', {provider,title:target.title}) : '';
  $('provider-chat-unavailable').hidden = available;
  $('provider-chat-unavailable').textContent = t('Connect to {provider} to choose a chat.', {provider});
  const listStatus = loading ? 'Loading recent chats…' : failed ? 'Could not load recent chats.'
    : attempted && !chats.length ? 'No recent chats found.' : '';
  $('provider-chat-list-status').hidden = !listStatus;
  $('provider-chat-list-status').textContent = listStatus ? t(listStatus) : '';
  const options = chats.map(chat => [chat.id, chat.source === 'desktop' ? t('{title} (Antigravity Desktop)', { title: chat.title }) : chat.title]);
  setOptions(recent, [['', t('Choose a recent chat')], ...options], sameScope ? recent.value || '' : '');
  if (!recent.value) recent.selectedIndex = 0;
  recent.disabled = disabled || !chats.length;
  input.disabled = disabled;
  $('use-provider-chat').disabled = disabled || !providerChatSelection();
  $('load-provider-chats').hidden = !attempted;
  $('load-provider-chats').disabled = disabled || loading;
}
function renderProfiles(s, busy, id, provider) {
  const profiles = s[`${id}Profiles`] || [];
  const pinned = s[`${id}ProfilePinned`];
  const connected = s[`connected${provider}Profile`];
  const chosen = s[`${id}ProfileChoice`] ?? (pinned || s.preferences[`${id}ProfileHome`] || '');
  const names = new Map(profiles.map(profile => [profile.home, profile.home === s[`default${provider}Home`]
    ? t('Default profile') : profiles.some(p => p.home !== profile.home && p.name === profile.name) ? profile.home : profile.name]));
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
function renderSettings(s, busy) {
  const update = s.updates || { phase: 'disabled' };
  const ready = update.phase === 'ready';
  $('update-ready').hidden = !ready || page === 'settings';
  $('auto-updates').parentElement.hidden = update.phase === 'disabled';
  $('check-updates').disabled = !['idle', 'current', 'error'].includes(update.phase);
  $('install-update').hidden = !ready;
  $('install-update').disabled = !!(busy || s.audioBusy || s.sessionRunning || s.pendingAudio || s.live || s.capturing);
  $('install-update').textContent = t(['zip', 'tar'].includes(update.kind) ? 'Show verified archive'
    : update.kind === 'deb' ? 'Open installer' : 'Restart and install');
  const phases = { disabled: 'No update feed configured for this build.', checking: 'Checking for updates…',
    current: 'Up to date', error: 'Update failed. Check your connection and try again.',
    downloading: 'Downloading update…', ready: 'Update ready. Finish active sessions before installing.', installing: 'Installing update…' };
  const staged = ready && (update.kind === 'mac' || (update.kind === 'setup' && s.preferences.autoUpdates !== false));
  const status = staged ? 'Ready for the next launch. You can also restart now after finishing your session.' : phases[update.phase];
  $('update-status').textContent = [update.version, update.next, t(status || '')].filter(Boolean).join(' · ');
  const p = s.preferences || {};
  const id = providerId(s), claude = id === 'claude', provider = providerName(id);
  const antigravity = id === 'antigravity';
  const target = s.session?.[`${id}Target`];
  setOptions($('ui-locale'), languageOptions, locale);
  $('theme').value = p.theme || 'dark';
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
    ...(s.connected ? [['Sign-in method', t(({chatgpt:'ChatGPT',apiKey:'API key',api:'API key',oauth:'Subscription sign-in','claude.ai':'Subscription sign-in',bedrock:'Amazon Bedrock',local:'Without an API key',google:'Google account'})[account.type || s.connectionAuth] || 'Configured provider')]] : []),
    ...(account.email ? [['Email',account.email]] : []),
    ...(account.planType ? [['Plan',account.planType]] : []),
  ];
  $('account-details').innerHTML=details.map(([label,value])=>`<dt>${t(label)}</dt><dd>${escape(value)}</dd>`).join('');
  renderApiConnection(api, definition, locked);
  const modelOptions=s.models.map(m=>[m.model,m.hidden?t('{model} · hidden in Codex',{model:m.displayName||m.model}):m.model ? m.displayName || m.model : t('Profile default')]);
  if(target) modelOptions.unshift(['',t('Use {provider} chat settings',{provider})]);
  if(!modelOptions.length) modelOptions.push(['',t('No models loaded')]);
  if(s.selectedModel && !modelOptions.some(([id])=>id===s.selectedModel)) modelOptions.unshift([s.selectedModel,t('{model} · unavailable',{model:s.selectedModel})]);
  setOptions($('answer-model'),modelOptions,s.selectedModel || '');
  $('answer-model').disabled=busy || s.connecting || !s.models.length;
  const selected=s.models.find(m=>m.model===s.selectedModel);
  const efforts=s.reasoningEfforts;
  const effortOptions=efforts.map(e=>[e.reasoningEffort,reasoningEffortLabel(t, e)]);
  if (target && id === 'codex' && !s.selectedModel) effortOptions.unshift(['',t('Use {provider} chat settings',{provider})]);
  setOptions($('answer-effort'),effortOptions,s.selectedEffort);
  $('answer-effort').disabled=busy || s.connecting || !efforts.length;
  $('answer-effort-row').hidden=(Boolean(api) || antigravity) && !efforts.length;
  const tiers=(selected?.serviceTiers || []).filter(tier=>tier.id!=='default');
  setOptions($('answer-speed'),[['default',t('Standard')],...tiers.map(tier=>[tier.id,[t(tier.name),tier.description && t(tier.description)].filter(Boolean).join(' · ')])],s.selectedServiceTier || 'default');
  $('answer-speed').disabled=busy || s.connecting || !tiers.length;
  $('answer-speed-row').hidden=(Boolean(api) || antigravity) && !tiers.length;
  $('model-description').textContent=claude ? selected?.description || '' : '';
  $('model-description').hidden=!$('model-description').textContent;
  $('model-help').textContent=t(api ? 'Models are loaded from the API server.' : target ? 'The model choice applies to this {provider} chat.' : claude ? 'Models and options come from your Claude Code CLI.' : antigravity ? 'Models come from your Antigravity CLI profile.' : 'Models come from your Codex CLI, including entries hidden in its default picker.',{provider});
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
    control.disabled = audio ? audioLocked : busy;
  }
  $('echo-suppression').parentElement.hidden = $('echo-suppression-help').hidden = !!browser;
  $('diarization').parentElement.hidden = $('diarization-help').hidden = !!browser;
  $('auto-reply').checked = !!p.autoReply;
  $('voice-output-settings').hidden = !!(s.windows || s.linux);
  if (!$('voice-output-settings').hidden) {
    $('voice-enabled').checked = !!p.speakAnswers;
    setOptions($('voice-output'), ArtemioAnswerVoice.voiceOutputOptions(t, voiceOutputs ?? [], p.voiceOutput), p.voiceOutput || '');
    const voiceOutputHelp = $('voice-output-help');
    const voiceOutputHint = t(voiceOutputs?.length === 0
      ? 'Connect an audio output and click “Refresh audio outputs”.'
      : 'Voice playback stops when the other speaker resumes.');
    if (voiceOutputHelp.textContent !== voiceOutputHint) voiceOutputHelp.textContent = voiceOutputHint;
  }
  $('audio-processing-status').textContent = s.audioProcessingStatus || '';
  $('audio-processing-status').hidden = !s.listening || !s.audioProcessingStatus;
  $('no-focus').disabled = busy || !p.contentProtection;
  $('protection-warning').hidden = !!p.contentProtection || !!s.linux;
  const languageControl = $('language');
  languageControl.disabled = busy;
  languageControl.value = p.language || 'Auto';
  const speechEngine = browser ? 'gigaam' : p.speechToText || 'gigaam';
  const speechLocked = audioLocked || !!s.pendingAudio;
  $('speech-to-text').value = speechEngine;
  $('speech-to-text').disabled = speechLocked || !!browser;
  $('whisper-language-row').hidden = speechEngine !== 'whisper';
  $('whisper-language').value = p.whisperLanguage || 'auto';
  $('whisper-language').disabled = speechLocked;
  $('speech-to-text-help').textContent = t(browser ? 'The browser microphone uses GigaAM. To choose another model, select “Use Artёmio microphone” below.' : {
    codex: 'Sends each speech segment to OpenAI through your Codex account. This undocumented service may stop working. If a request fails, Artёmio uses local Parakeet until you end this Listen session.',
    whisper: 'Choose Russian for recordings mostly in Russian, or Auto for mixed languages. Whisper runs on this device after its first download.',
    parakeet: 'Artёmio downloads Parakeet when it opens if the model is missing. Speech recognition runs on this device.',
    gigaam: 'GigaAM recognizes Russian and English on this device after a 242 MB download.',
  }[speechEngine]);
  const privacy = s.privacyStatus;
  $('privacy-status').textContent = privacy ? t(s.linux ? 'Keyboard: {keyboard}'
    : s.windows ? 'Capture exclusion requested: {capture} · Keyboard: {keyboard}' : 'Capture exclusion requested: {capture} · Dock: {dock} · Keyboard: {keyboard}',{capture:t(privacy.contentProtection?'yes':'no'),dock:t(privacy.dockVisible?'visible':'hidden'),keyboard:t(privacy.keyboardFocus?'enabled':'shortcuts only')}) : '';
  if (s.linux) $('privacy-help').textContent = t('The window can appear in screenshots and screen sharing.');
  else if (s.windows) $('privacy-help').textContent = t('Hides the taskbar button and requests screen-capture exclusion from Windows.');
  renderShortcuts(p.shortcuts || {});
  renderQuickReplies(s, busy);
  localizeDocument(document, locale);
}

function renderApiConnection(api, definition, locked) {
  $('api-connection-form').hidden = !api;
  const signature = api ? JSON.stringify([definition.id, api.baseURL, api.manualModel]) : '';
  if (signature !== apiFormSignature) {
    apiFormSignature = signature;
    $('api-base-url').value = api?.baseURL || '';
    $('api-model-id').value = api?.manualModel || '';
    $('api-key').value = '';
  }
  if (!api) return;
  $('custom-api-help').hidden = definition.id !== 'custom';
  $('api-base-url').readOnly = !definition.editableURL;
  $('api-transport-help').hidden = !definition.editableURL;
  $('api-key-label').textContent = t(definition.requiresKey ? 'API key' : 'API key (optional)');
  $('api-key-status').textContent = t(api.sessionOnly ? 'The key is available until you quit Artёmio.'
    : api.hasKey ? 'An API key is saved. Enter a new key to replace it.' : '');
  $('remove-api-key').hidden = !api.hasKey;
  for (const id of ['api-base-url','api-key','api-model-id','save-api-connection','remove-api-key']) $(id).disabled = locked;
}
function renderQuickReplies(s, busy) {
  const defaults = s.quickReplyDefaults || [];
  const prompts = s.preferences.quickReplies || [];
  const fields = $('quick-reply-fields');
  const replyKey = JSON.stringify([defaults, prompts]);
  if (fields.dataset.key !== replyKey) {
    fields.innerHTML = defaults.map((_, index) => `<div class="quick-reply" data-quick-reply-row="${index}">
      <label for="quick-reply-${index}"></label>
      <div class="quick-reply-input">
        <input id="quick-reply-${index}" data-quick-reply="${index}" value="${escape(prompts[index])}" maxlength="2000">
        <button class="secondary" data-quick-reply-add type="button"></button>
      </div>
      <ul class="quick-reply-files" hidden></ul>
      <p class="quick-reply-error hint" role="alert" hidden></p>
    </div>`).join('');
    fields.dataset.key = replyKey;
  }
  const locked = busy || quickReplyFilePending;
  for (const row of fields.children) {
    const index = Number(row.dataset.quickReplyRow);
    const label = t('Quick reply {index}', {index:index+1});
    row.querySelector('label').textContent = label;
    row.querySelector('input').placeholder = defaults[index];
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
  bindSwitch('content-protection', 'contentProtection'),
  bindSwitch('no-focus', 'noFocusWhenPrivate'),
  bindSwitch('preview-requests', 'previewRequests'),
  bindSwitch('request-details', 'showRequestDetails'),
  bindSwitch('echo-suppression', 'echoSuppression', true),
  bindSwitch('diarization', 'diarization', true),
];

function renderShortcuts(shortcuts) {
  const fields = $('shortcut-fields');
  const saved = JSON.stringify(shortcuts);
  if (fields.dataset.key !== saved) {
    cancelShortcutRecording();
    fields.innerHTML = Object.entries(shortcuts).map(([key, value]) => {
      const id = `shortcut-${escape(key)}`;
      return `<div class="row"><span id="${id}-label"></span><button type="button" class="shortcut-button" data-shortcut="${escape(key)}" data-accelerator="${escape(value)}" aria-labelledby="${id}-label ${id}-value"><span id="${id}-value" aria-live="polite"></span></button></div>`;
    }).join('');
    fields.dataset.key = saved;
  }
  for (const button of fields.querySelectorAll('[data-shortcut]')) {
    const key = button.dataset.shortcut;
    button.previousElementSibling.textContent = key.startsWith('quickReply')
      ? t('Quick reply {index}', {index:key.slice(10)})
      : t(SHORTCUT_LABELS[key] || key);
    renderShortcutButton(button);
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
    if (shortcutRecording === recording && typeof value === 'string') button.dataset.accelerator = value;
  } catch {
    renderProblem(t('Could not record the shortcut. Try again.'));
  } finally {
    if (shortcutRecording === recording) {
      shortcutRecording = null;
      renderShortcutButton(button);
    }
  }
});

function navigateDashboard({ target }) {
  const pageLink = target.closest('[data-page],[data-goto]');
  if (pageLink) {
    const { page, goto } = pageLink.dataset;
    showPage(page || goto);
  }
  const tab = target.closest('[data-settings]');
  if (!tab) return;
  showSettings(tab.dataset.settings);
  document.querySelector('main').scrollTop = 0;
}

document.addEventListener('click', navigateDashboard);
bindActions(act, {
  'check-updates': 'check-updates',
  'install-update': 'install-update',
  'dashboard-quit': 'quit',
  'dismiss-error': 'dismiss-error',
  'download-speech-model': 'download-speech-model',
  start: 'start',
});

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
$('provider-chats').ontoggle = () => {
  if (page === 'start' && $('provider-chats').open) return loadRecentChats(true);
};
$('provider-chat-manual').ontoggle = () => {
  if (state) renderStart(state, state.busy || state.requesting);
};
$('provider-chat-id').oninput = () => {
  $('provider-chat-recent').selectedIndex = 0;
  renderStart(state, state.busy || state.requesting);
};
$('provider-chat-recent').onchange = () => {
  $('provider-chat-id').value = '';
  renderStart(state, state.busy || state.requesting);
};
async function loadRecentChats(automatic = false) {
  if (!state || providerChatsDisabled(state)) return;
  const id = providerId(state);
  if (!Object.hasOwn(recentChats, id)) return;
  const recent = recentFor(state, id);
  if (recent.loading || (automatic && recent.attempted)) return;
  recent.attempted = recent.loading = true;
  renderStart(state, state.busy || state.requesting);
  try {
    const result = await act(`list-${id}-chats`, id === 'antigravity' ? recent.home : undefined);
    recent.failed = !result.ok;
    if (result.ok) recent.chats = result.value;
  } catch {
    recent.failed = true;
  } finally {
    recent.loading = false;
    renderStart(state, state.busy || state.requesting);
  }
}
$('load-provider-chats').onclick = () => loadRecentChats();
$('provider-chat-form').onsubmit = async event => {
  event.preventDefault();
  const selection = providerChatSelection();
  if (!state || !Object.hasOwn(recentChats, providerId(state)) || $('use-provider-chat').disabled || !selection) return;
  const provider = providerId(state);
  const expected = recentFor(state, provider);
  $('use-provider-chat').disabled = true;
  const result = await act(`use-${provider}-chat`, provider === 'antigravity' ? { id: selection, home: expected.home } : selection);
  if (result.ok) {
    $('provider-chat-id').value = '';
    $('provider-chat-recent').selectedIndex = 0;
    $('provider-chat-manual').open = false;
    render(result.value);
  }
  else render(state);
};

const providerSelect = $('provider');
providerSelect.onchange = () => act('provider', providerSelect.value);
async function saveApiConnection(removeKey = false) {
  if (!state?.apiConnection || $('save-api-connection').disabled) return;
  const payload = removeKey ? { provider: providerId(state), removeKey } : {
    provider: providerId(state), baseURL: $('api-base-url').value,
    apiKey: $('api-key').value, manualModel: $('api-model-id').value,
  };
  $('api-key').value = '';
  $('save-api-connection').disabled = $('remove-api-key').disabled = true;
  try {
    const result = await act('configure-api', payload);
    if (result.ok && result.value) render(result.value);
  } finally {
    if (state) renderApiConnection(state.apiConnection, providerDetails(state), profileLocked(state, state.busy || state.requesting));
  }
}
$('api-connection-form').onsubmit = event => { event.preventDefault(); return saveApiConnection(); };
$('remove-api-key').onclick = () => saveApiConnection(true);
window.ArtemioControls.bindSelections(act, 'answer-model', {
  'answer-model': 'model', 'answer-effort': 'effort', 'answer-speed': 'serviceTier',
});
bindActions(act, { 'close-settings': 'start', 'open-about': 'open-about' });
$('ui-locale').onchange = async () => {
  const result = await act('ui-locale', $('ui-locale').value);
  if (result.ok && result.value) render(result.value);
};
$('theme').onchange = () => act('theme', $('theme').value);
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
bindSetting('auto-reply', 'autoReply', 'checked', 'widget-preferences');
bindSetting('voice-enabled', 'speakAnswers', 'checked', 'widget-preferences');
bindSetting('voice-output', 'voiceOutput', 'value', 'widget-preferences');
$('refresh-voice-outputs').onclick = loadSources;
bindSetting('language', 'language', 'value');
bindSetting('speech-to-text', 'speechToText', 'value');
bindSetting('whisper-language', 'whisperLanguage', 'value');

$('save-shortcuts').onclick = () => {
  cancelShortcutRecording();
  const values = [];
  for (const { dataset } of document.querySelectorAll('[data-shortcut]')) {
    values.push([dataset.shortcut, dataset.accelerator]);
  }
  return act('preferences', { shortcuts: Object.fromEntries(values) });
};
$('reset-shortcuts').onclick = async () => {
  cancelShortcutRecording();
  const result=await act('reset-shortcuts');
  if(result.ok && result.value) {
    delete $('shortcut-fields').dataset.key;
    render(result.value);
  }
};
$('save-quick-replies').onclick = () => act('preferences',{quickReplies:[...document.querySelectorAll('[data-quick-reply]')].map(el=>el.value)});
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
  if (name === 'materials') materialsView.resetEditor();
  if (['provider-chats','general','account','shortcuts','guide'].includes(name) || document.getElementById(`page-${name}`)) showPage(name);
});
window.artemio.onState(render);
window.artemio.snapshot().then(s => { if (s.modes) render(s); });
