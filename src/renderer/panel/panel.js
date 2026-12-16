const $ = id => document.getElementById(id);
const { resolveLocale, renderMessage, translator, localizeDocument, modeName, transcriptSpeaker, transcriptLine, renderModelDownload, formatShortcut, reasoningEffortLabel } = ArtemioI18n;
let locale = 'en', t = translator(locale);
const { bindActions, escapeHtml, labelButton, setOptions, setPressed } = window.ArtemioControls;
const question = $('question');
const panelText = text => text || '';
const escape = value => escapeHtml(panelText(value));
const updateOptions = (select, entries, value) => setOptions(select, entries, value, panelText);
let state, currentView = 'chat', transcriptKey = '', importingFiles = false;
let currentTranscriptEntry;
const expandedTranscriptReplies = new Set();
const explanationDialog = $('transcript-explanation');
let explanationEntry, pendingExplanation;

function saveDraft() {
  window.artemio.saveDraft?.(question.value);
}

function markdown(text, working = false) {
  let codeIndex = 0;
  return DOMPurify.sanitize(marked.parse(text || '', {
    diagramLocale: locale, diagramWorking: working,
    walkTokens(token) { if (token.type === 'code') token.artemioCodeIndex = codeIndex++; },
  }), { FORBID_TAGS: ['img', 'iframe', 'style', 'form', 'input'] });
}
async function act(name, value) {
  if (name === 'dismiss-error') renderProblem('');
  try { return await window.artemio.action(name, value); }
  catch {
    const error = 'Could not reach Artёmio. Try again.';
    renderProblem(t(error));
    return { ok: false, error: t(error) };
  }
}

const chatSearch = window.createArtemioChatSearch({ $, t: (key, values) => t(key, values) });
const imagePreview = window.createArtemioImagePreview({ $, act, imageName, isCompact: () => !!state?.compact });
const quickSettings = window.createArtemioQuickSettings({ $, act, t: (key, values) => t(key, values), updateOptions, getState: () => state });
const audioCheck = window.createArtemioAudioCheckView({ $, act, t: (key, values) => t(key, values), getState: () => state });
const recordingView = window.createArtemioRecordingView({
  $, t: (key, values) => t(key, values), getLocale: () => locale, getState: () => state,
});
const assistantWave = window.createArtemioWave({ $ });
const liveView = window.createArtemioLive({
  $, act, t: key => t(key), getState: () => state, onLevel: assistantWave.onLevel, report: renderProblem,
  onStart() { quickSettings.close(false); closeFileMentions(); showView('chat'); },
});
const chatViewport = window.createArtemioChatViewport({
  $, isCompact: () => !!state?.compact, isCurrentView: () => currentView === 'chat',
  hasSession: () => !!state, ensureChatView: () => { if (currentView !== 'chat') showView('chat'); },
  expand: async () => {
    const result = await act('compact', false);
    if (result.ok && result.value?.session) render(result.value);
  },
});

function renderProblem(value) {
  $('error').hidden = !value;
  $('error').querySelector('span').textContent = value || '';
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { renderProblem(t('Could not copy to the clipboard. Try again.')); return false; }
}
function providerName(id) {
  return t(state?.providers?.find(provider => provider.id === id)?.name || ({ codex: 'Codex', claude: 'Claude Code' })[id] || id || 'Codex');
}
function showView(view) {
  const name = view === 'notes' ? 'transcript' : view;
  if (name !== 'transcript' && explanationDialog.open) explanationDialog.close();
  if (name !== 'chat') {
    chatSearch.close();
    chatMessages.closeTiming();
  }
  if(currentView!==name) $('content').scrollTop=0;
  currentView = name;
  const panels = document.querySelectorAll('.view');
  for (const panel of panels) panel.hidden = panel.id !== currentView;
  if (state) {
    assistantWave.render(state);
    projectFolders.render(state, currentView);
  }
  for (const tab of document.querySelectorAll('[data-view]')) {
    const pressed = currentView === tab.dataset.view;
    tab.classList.toggle('selected', pressed);
    tab.setAttribute('aria-pressed', String(pressed));
  }
  imagePreview.close(false);
  codeBlocks.close();
  if(name==='chat') chatViewport.followLatestMessage(); else chatViewport.updateMessageScroll();
  if (view === 'notes') $('session-notes-title').scrollIntoView?.({ block: 'nearest' });
  chatViewport.renderAnswerNav();
}
const projectFolders = window.createArtemioProjectFolders({
  $, act, t: (key, values) => t(key, values), getState: () => state,
});
const macShortcutModifiers = { ctrl: '⌃', option: '⌥', shift: '⇧', cmd: '⌘' };
function setShortcutBadge(id, shortcut) {
  const badge = $(id);
  const label = formatShortcut(shortcut, state);
  badge.hidden = !label;
  badge.textContent = label;
  if (!label || state.windows || state.linux) return;

  const parts = label.split('+');
  const key = parts.pop();
  const names = parts.map(part => part.toLowerCase());
  if (!key || names.some(name => !Object.hasOwn(macShortcutModifiers, name))) return;

  const modifiers = Object.entries(macShortcutModifiers)
    .filter(([name]) => names.includes(name))
    .map(([, symbol]) => symbol)
    .join('');
  const keyLabel = key.toLowerCase() === 'enter' ? '↩' : key;
  badge.textContent = modifiers + keyLabel;
}
function renderReplyPace(s) {
  const button = $('reply-pace-toggle');
  const pace = s.preferences.replyPace || 'off';
  const label = pace === 'auto' ? 'Brief answers · Auto' : pace === 'always' ? 'Brief answers · Always' : 'Brief answers · Off';
  button.dataset.pace = pace;
  button.querySelector('span').hidden = pace !== 'auto';
  button.classList.toggle('brief', s.busy ? !!s.briefReplyActive : pace === 'always');
  button.classList.toggle('waiting', !!s.canRestartBriefly);
  if (s.briefReplyActive && pace === 'off') return labelButton(button, t('Brief answer for this message only'));
  const status = s.briefReplyActive ? 'Answering briefly' : s.canRestartBriefly ? 'Stop and retry with a brief answer' : '';
  labelButton(button, status ? t(label) + ' · ' + t(status) : t(label));
}
function renderPrivacyToggle(enabled) {
  const button = $('privacy-toggle');
  const label = t(enabled ? 'Privacy mode is on · Turn off' : 'Privacy mode is off · Turn on');
  labelButton(button, label);
  button.classList.toggle('active', enabled);
  setPressed(button, enabled, $('privacy-eye'), $('privacy-incognito'));
}
function renderProviderControls(s, provider, target) {
  const chooser = $('provider-toggle');
  const destination = $('chat-destination');
  const address = s.apiConnection?.baseURL;
  const describe = key => [t(key, { provider }), address].filter(Boolean).join(' · ');
  $('mode-toggle').hidden = !s.supportsModes;
  $('provider-label').textContent = provider;
  chooser.hidden = !!target;
  chooser.disabled = s.busy || s.requesting || s.connecting;
  chooser.title = describe('Route answers to {provider} · Choose provider');
  chooser.setAttribute('aria-label', describe('Answer provider: {provider}. Choose provider'));

  destination.hidden = !target;
  if (!target) return;
  const { title } = target;
  destination.firstElementChild.textContent = provider + ' · ' + title;
  destination.title = t('Sending to {provider}: {title}', { provider, title });
  const chooseChat = t('Choose {provider} chat…', { provider });
  destination.setAttribute('aria-label', destination.title + ' · ' + chooseChat);
}

function renderModel(s, provider, target) {
  const { models, selectedModel, selectedEffort, selectedServiceTier, apiConnection } = s;
  const current = models.find(entry => entry.model === selectedModel);
  const title = current?.displayName || selectedModel;
  $('model-label').textContent = title || t('Model');
  const sections = [t('Choose model'), title || (target ? t('Use {provider} chat settings', { provider }) : t('No models loaded'))];
  if (!apiConnection) {
    const option = s.reasoningEfforts.find(entry => entry.reasoningEffort === selectedEffort);
    if (option) sections.push(reasoningEffortLabel(t, option));
    else if (selectedEffort !== 'default') sections.push(t(selectedEffort));
    if (current) {
      const tier = current.serviceTiers?.find(entry => entry.id === selectedServiceTier);
      sections.push(t(tier?.name || 'Standard'));
    }
  }
  const toggle = $('model-toggle');
  toggle.title = sections.filter(Boolean).join(' · ');
  toggle.disabled = s.busy || s.requesting || !models.length;
}

const outgoingDialog = $('request-preview');
$('quick-preview').onchange = async () => {
  const result = await act('preferences', {previewRequests:$('quick-preview').checked});
  if (!result.ok) $('quick-preview').checked = !!state.preferences.previewRequests;
};
function resolvePreview(send) {
  const id = outgoingDialog.dataset.request;
  if (id) return act('resolve-request-preview', {id, send});
}
$('outgoing-cancel').onclick = () => resolvePreview(false);
$('outgoing-confirm').onclick = () => resolvePreview(true);
outgoingDialog.oncancel = event => {
  event.preventDefault();
  void resolvePreview(false);
};
function renderRequestPreview(s) {
  $('quick-preview').checked = !!s.preferences.previewRequests;
  $('quick-preview').disabled = !!(s.requesting || s.busy || s.live);
  const data = s.requestPreview;
  const content = $('outgoing-content');
  if (!data) {
    if (outgoingDialog.open) outgoingDialog.close();
    if (outgoingDialog.dataset.request) content.replaceChildren();
    delete outgoingDialog.dataset.request;
    return;
  }
  if (data.id === outgoingDialog.dataset.request) return;
  outgoingDialog.dataset.request = data.id;
  $('outgoing-target').textContent = [data.provider, data.origin, data.model, data.thread && t('Existing conversation')].filter(Boolean).join(' · ');
  content.replaceChildren();
  const section = (name, value) => {
    if (!value) return;
    const title = document.createElement('strong');
    const body = document.createElement('pre');
    title.textContent = t(name);
    body.textContent = value;
    content.append(title, body);
  };
  if (data.folders.length) section(data.writeAccess ? 'Folders with write access' : 'Project folders', data.folders.join('\n'));
  for (const image of data.images) {
    section('Image', image.name);
    if (/^data:image\/(png|jpeg|webp);base64,/i.test(image.preview)) {
      const img = document.createElement('img');
      img.alt = image.name;
      img.src = image.preview;
      content.append(img);
    }
  }
  section('Outgoing text', data.text);
  for (const item of data.history) section(item.role === 'user' ? 'Previous question' : 'Previous answer', item.text);
  section('Instructions', data.instructions);
  if (!outgoingDialog.open) outgoingDialog.showModal();
  content.scrollTop = 0;
  $('outgoing-cancel').focus();
}

function renderComposer(s) {
  renderRequestPreview(s);
  const send = $('send');
  const commandSend = $('command-send');
  const commandStop = $('command-stop');
  const { assist, screenshot } = s.preferences.shortcuts || {};
  const paused = (s.requesting && s.live?.phase !== 'connected') || s.capturing || importingFiles;
  const liveFiles = s.live && s.attachments?.length && !question.value.trim();
  const stopLabel = s.busy ? 'Stop answer' : s.voiceActive ? 'Stop speaking' : '';
  const canSend = s.connected && !paused;
  send.type = stopLabel ? 'button' : 'submit';
  send.disabled = !stopLabel && !canSend;
  $('send-icon').toggleAttribute('hidden', !!stopLabel);
  $('stop-icon').toggleAttribute('hidden', !stopLabel);
  labelButton(send, t(stopLabel || (liveFiles ? 'Send files to GPT Live' : 'Send')));
  commandSend.hidden = !!stopLabel;
  commandSend.disabled = !canSend;
  commandStop.hidden = !stopLabel;
  if (stopLabel) commandStop.querySelector('span').textContent = t(stopLabel);
  const progress = $('answer-progress');
  const status = s.generatingNotes ? t('Generating notes…') : s.busy ? t('Generating answer…') : '';
  if (progress.textContent !== status) progress.textContent = status;
  $('screen').disabled = $('image').disabled = paused;
  const hint = s.preferences.transcribeMode ? 'Transcribe mode · queued screenshots are sent as text' : 'Enter your question…';
  const liveHint = s.live?.sendingFiles ? 'Sending files to GPT Live…'
    : liveFiles ? 'Enter to share files in Live' : 'Send a message to switch to text…';
  question.placeholder = t(s.live ? liveHint : s.transcribing ? 'Transcribing screenshots…' : hint);

  const withShortcut = (label, key) => t(label) + (key ? ' · ' + formatShortcut(key, s).replaceAll('+', '–') : '');
  const liveAction = liveFiles ? 'Send files to GPT Live' : 'End Live and send as text';
  commandSend.title = withShortcut(s.live ? liveAction : 'Send message, attached files and new speech', assist);
  if (!stopLabel) send.title = commandSend.title;
  const canadian = !s.windows && !s.linux && screenshot === "Control+Alt+'";
  $('screen').title = withShortcut('Attach screenshot', screenshot) + (canadian ? ' ' + t('(è on Canadian–CSA)') : '');
  setShortcutBadge('send-key', assist);
  setShortcutBadge('screen-key', screenshot);
}

function restoreDraft(session) {
  if (!session?.id || session.id === state?.session?.id) return;
  chatSearch.close();
  closeFileMentions();
  dismissedMention = undefined;
  question.value = session.draft || '';
}

function render(s) {
  const nextLocale = resolveLocale(s.preferences.uiLocale);
  const languageChanged = locale !== nextLocale;
  locale = nextLocale;
  t = translator(locale);
  localizeDocument(document, locale);
  const expanding = state?.compact && !s.compact;
  const collapsing = state?.compact === false && s.compact;
  if (state?.session?.id !== s.session?.id) {
    setNotesExpanded(false);
    currentTranscriptEntry = undefined;
    expandedTranscriptReplies.clear();
    pendingExplanation = undefined;
    if (explanationDialog.open) explanationDialog.close();
  }
  restoreDraft(s.session);
  state = s;
  if (languageChanged && fileMention) renderFileMentions();
  renderPrivacyToggle(!!s.preferences.contentProtection);
  renderReplyPace(s);
  projectFolders.render(s, currentView);
  if (s.compact) {
    chatSearch.close();
    chatMessages.closeTiming();
    codeBlocks.close();
    if (explanationDialog.open) explanationDialog.close();
  }
  document.body.classList.toggle('compact', s.compact);
  $('panel-conversation').toggleAttribute('inert', s.compact);
  const compactToggle = $('compact-toggle');
  compactToggle.title = t(s.compact ? 'Expand chat' : 'Collapse chat');
  compactToggle.setAttribute('aria-label', compactToggle.title);
  compactToggle.setAttribute('aria-expanded', String(!s.compact));
  const indicator = $('connection-dot');
  indicator.classList.toggle('ready', s.connected);
  $('connection').textContent = s.status;
  const provider=providerName(s.selectedProvider);
  const target=s.session.codexTarget || s.session.claudeTarget || s.session.antigravityTarget;
  renderProviderControls(s, provider, target);
  renderModelDownload($('model-download'), s.speechModelDownload, locale);
  $('audio-status').hidden = s.speechModelDownload?.phase === 'downloading';
  $('audio-status').textContent = s.listening && s.browserMicrophoneWaiting ? t('Connecting to the browser microphone…') : s.audioStatus; renderProblem(s.problem);
  renderModel(s, provider, target);
  renderComposer(s);
  $('active-mode').textContent=modeName(t,s.modes?.find(m=>m.id===s.modeId))+(s.preferences.transcribeMode?' · '+t('Transcribe'):'');
  const materialsName = s.materialProfiles?.find(profile => profile.id === s.materialProfileId)?.name ?? t('Global');
  const materialsButton = $('materials-toggle');
  $('active-material-profile').textContent = materialsName;
  materialsButton.hidden = !s.supportsModes;
  materialsButton.disabled = s.busy || s.requesting;
  materialsButton.title = t('Materials profile: {name}', {name:materialsName});
  materialsButton.setAttribute('aria-label', materialsButton.title);
  audioCheck.render(s);
  recordingView.render(s);
  liveView.render(s);
  const sending = s.busy || s.requesting;
  for (const action of document.querySelectorAll('[data-action]')) {
    action.disabled = sending || !s.connected;
  }
  $('mode-toggle').disabled = sending;
  renderNotes(s);
  renderAttachments(s.attachments || []);
  chatMessages.render(s);
  assistantWave.render(s);
  renderTranscript(s);
  codeBlocks.renderDialog(languageChanged);
  quickSettings.render(s, collapsing);
  if (expanding) chatViewport.followLatestMessage();
  chatViewport.updateMessageScroll();
  if (s.paint) observeAnswerPaint(s.paint, s.session.id);
}

// A second animation frame gives Chromium an opportunity to paint the first one.
// Skip background tabs, offscreen answers and stale frames after a chat change.
function observeAnswerPaint(paint, sessionId) {
  const view = currentView;
  const message = state.session.messages[paint.index];
  if (!message || document.hidden || state.compact || outgoingDialog.open) return;
  let body;
  if (view === 'chat') body = $('messages').children[paint.index]?.querySelector('.markdown');
  else if (view === 'transcript' && message.transcriptEntry) {
    const index = state.session.transcriptGroups.findIndex(line => line.keys.includes(message.transcriptEntry));
    body = $('transcript-lines').children[index]?.querySelector('.transcript-reply .markdown');
  }
  if (!body) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!body.isConnected || state.session.id !== sessionId || view !== currentView || document.hidden || state.compact ||
        outgoingDialog.open || !body.textContent.trim()) return;
    const bounds = body.getBoundingClientRect();
    const area = $('content').getBoundingClientRect();
    if (bounds.height && bounds.top < area.bottom && bounds.bottom > area.top) void act('answer-painted', paint);
  }));
}
function renderTranscriptRows(session, lines) {
  const identity = JSON.stringify([locale, session, lines]);
  if (transcriptKey === identity) return;
  const content = $('content');
  const remaining = content.scrollHeight - content.clientHeight - content.scrollTop;
  const follow = currentView === 'transcript' && remaining < 100;
  const explain = escape(t('Explain this utterance'));
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const html = lines.map((line, index) => {
    const date = new Date(line.at * 1000);
    const time = Number.isFinite(date.getTime()) ? clock.format(date) : date.toString();
    return `<article class="transcript-line" data-transcript-index="${index}">
        <div class="who">${escape(transcriptSpeaker(line, t))}<time>${time}</time></div>
        <div class="transcript-text">${escape(line.text)}${line.corrections?.length
          ? `<details class="original-speech"><summary>${escape(t('Original recognition'))}</summary>${escape(line.corrections.join('\n'))}</details>` : ''}</div>
        <button type="button" class="transcript-explain" data-transcript-explain title="${explain}" aria-label="${explain}" aria-haspopup="dialog" aria-controls="transcript-explanation">?</button>
        <div id="transcript-reply-${index}" class="transcript-reply" hidden>
          <div class="markdown" id="transcript-answer-${index}"></div>
          <button type="button" class="quiet" data-transcript-answer aria-expanded="false" aria-controls="transcript-answer-${index}" hidden></button>
        </div>
      </article>`;
  });
  $('transcript-empty').hidden = lines.length > 0;
  $('transcript-lines').innerHTML = html.join('');
  transcriptKey = identity;
  if (follow) content.scrollTop = content.scrollHeight;
}

function showTranscriptEntry(key, noteLink) {
  const index = state.session.transcriptGroups.findIndex(line => line.keys.includes(key));
  const list = $('transcript-lines');
  const text = list.children[index]?.querySelector('.transcript-text');
  if (!text) return;
  const wasExpanded = $('transcript').classList.contains('notes-expanded');
  list.querySelector('.return-to-note')?.remove();
  if (noteLink) {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'return-to-note note-source';
    back.textContent = t('Back to note');
    back.onclick = () => {
      setNotesExpanded(wasExpanded);
      const note = noteLink.isConnected ? noteLink : $('session-notes-title');
      note.focus({preventScroll:true});
      note.scrollIntoView?.({block:'center'});
      back.remove();
    };
    list.children[index].append(back);
  }
  setNotesExpanded(false);
  if (currentView !== 'transcript') showView('transcript');
  currentTranscriptEntry = key;
  list.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
  text.setAttribute('aria-current', 'true');
  text.tabIndex = -1;
  text.focus({preventScroll:true});
  text.scrollIntoView?.({ block: 'center' });
}

const transcriptPreviewLimit = 280;

// Keep Markdown delimiters, link destinations and closing fences out of the preview limit.
function trimTranscriptPreview(body, text) {
  const words = new Intl.Segmenter(locale, { granularity: 'word' });
  const boundary = words.segment(text).containing(transcriptPreviewLimit).index;
  let remaining = text.slice(0, boundary || transcriptPreviewLimit).trimEnd().length;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.length < remaining) {
      remaining -= node.length;
      continue;
    }
    // Keep formulas and diagrams intact, including their internal markup.
    const end = node.parentElement.closest('.chat-math, .diagram') || node;
    if (end === node) node.data = node.data.slice(0, remaining);
    for (let branch = end; branch !== body; branch = branch.parentNode) {
      while (branch.nextSibling) branch.nextSibling.remove();
    }
    end.after('…');
    return;
  }
}

function renderTranscriptReply(reply, message, { inline = true } = {}) {
  const { state, transcriptEntry } = message;
  const text = message.text?.trim() || '';
  const stopped = state === 'failed' || state === 'interrupted';
  const showFull = !inline || expandedTranscriptReplies.has(transcriptEntry);
  const key = JSON.stringify([locale, transcriptEntry, state, stopped ? message.error : text, showFull]);
  if (reply.dataset.renderKey === key) return;

  const body = reply.querySelector('.markdown');
  let expandable = false;
  if (!inline && state === 'working' && !text) {
    body.innerHTML = `${escape(t('Generating explanation'))}<span class="explanation-dots">…</span>`;
  } else if (stopped || !text) {
    const status = {
      working: 'Loading',
      failed: 'Something went wrong. Try again.',
      interrupted: 'Answer stopped',
    }[state];
    body.textContent = stopped ? renderMessage(t, message.error || status) : t(status || 'Nothing to add right now.');
  } else {
    body.innerHTML = markdown(text, state === 'working');
    if (inline) {
      const plain = body.textContent.trimEnd();
      expandable = plain.length > transcriptPreviewLimit;
      if (expandable && !showFull) trimTranscriptPreview(body, plain);
    }
    window.renderArtemioMath?.(body);
  }

  reply.dataset.renderKey = key;
  if (!inline) return;
  const toggle = reply.querySelector('[data-transcript-answer]');
  const expanded = expandable && showFull;
  toggle.textContent = t(expanded ? 'Collapse answer' : 'Open full answer');
  toggle.hidden = !expandable;
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.dataset.transcriptAnswer = transcriptEntry;
}

function explanationFor(group) {
  return state.session.transcriptReplies?.findLast(reply => group.keys.includes(reply.transcriptEntry));
}

function explanationGroup() {
  return state.session.transcriptGroups.find(line => line.keys.includes(explanationEntry));
}

function canExplain(s) {
  return s.connected && !s.busy && !s.requesting && !s.capturing && !pendingExplanation;
}

function renderExplanation() {
  if (!explanationDialog.open) return;
  const group = explanationGroup();
  if (!group) return explanationDialog.close();
  const message = explanationFor(group);
  $('regenerate-explanation').disabled = !canExplain(state) || message?.state === 'working';
  const quote = $('explanation-quote');
  if (quote.textContent !== group.text) quote.textContent = group.text;
  const error = $('explanation-error');
  error.hidden = !error.textContent || message?.state === 'failed';
  const content = $('explanation-content');
  content.querySelector('.markdown').hidden = !message && !error.hidden;
  renderTranscriptReply(content, message || { state: 'working' }, { inline: false });
}

async function requestExplanation() {
  const group = explanationGroup();
  if (!group || !canExplain(state)) return;
  const request = { sessionId: state.session.id, transcriptEntries: group.keys };
  pendingExplanation = request;
  $('explanation-error').textContent = '';
  $('explanation-content').scrollTop = 0;
  renderTranscript(state);
  const result = await act('explain-transcript', request);
  if (pendingExplanation !== request) return;
  pendingExplanation = undefined;
  if (result.ok && result.value?.session?.id === request.sessionId) return render(result.value);
  if (group.keys.includes(explanationEntry) && (!result.ok || result.value === false)) {
    $('explanation-error').textContent = result.error || t('Answer stopped');
  }
  renderTranscript(state);
}

function openExplanation(group) {
  explanationEntry = group.keys.at(-1);
  $('explanation-error').textContent = '';
  explanationDialog.showModal();
  $('explanation-content').scrollTop = 0;
  if (!explanationFor(group) && canExplain(state)) return requestExplanation();
  renderExplanation();
}

$('close-explanation').onclick = () => explanationDialog.close();
$('regenerate-explanation').onclick = requestExplanation;

function renderTranscript(s) {
  const lines = s.session.transcriptGroups;
  renderTranscriptRows(s.session.id, lines);
  $('copy-transcript').disabled = lines.length === 0;

  const linkedReplies = new Map();
  s.session.messages.forEach((message, index) => {
    if (message.role === 'assistant' && message.transcriptEntry) linkedReplies.set(message.transcriptEntry, { message, index });
  });
  const explained = new Set(s.session.transcriptReplies?.map(reply => reply.transcriptEntry));
  if (pendingExplanation) explained.add(pendingExplanation.transcriptEntries.at(-1));
  for (const row of $('transcript-lines').children) {
    const { keys } = lines[Number(row.dataset.transcriptIndex)];
    const text = row.querySelector('.transcript-text');
    if (keys.includes(currentTranscriptEntry)) text.setAttribute('aria-current', 'true');
    else text.removeAttribute('aria-current');
    row.querySelector('[data-transcript-explain]').disabled = !canExplain(s) && !keys.some(key => explained.has(key));
    const reply = row.querySelector('.transcript-reply');
    let linked;
    for (const key of keys) {
      const candidate = linkedReplies.get(key);
      if (candidate && (!linked || candidate.index > linked.index)) linked = candidate;
    }
    reply.hidden = !linked;
    if (linked) renderTranscriptReply(reply, linked.message);
  }
  renderExplanation();
}
function attachmentChip(file, index) {
  const documentFile = file.kind === 'document';
  const label = documentFile ? 'Remove “{name}”' : 'Remove attachment {index}';
  const remove = escape(t(label, { name: file.name, index: index + 1 }));
  const button = `<button class="remove-attachment" data-remove-image="${escape(file.id)}" type="button" aria-label="${remove}">×</button>`;
  let preview;
  if (documentFile) {
    const name = escape(file.name || '');
    preview = `<span class="attachment-document" title="${name}">${window.ArtemioFileIcon(file.name)}${name}</span>`;
  } else {
    preview = imageThumbnail(file, index, `data-preview-attachment="${index}"`);
  }
  return `<div class="attachment-chip">${preview}${button}</div>`;
}

function renderAttachments(files) {
  const list = $('attachment');
  list.hidden = files.length === 0;
  const revision = JSON.stringify([files, locale]);
  if (revision !== list.dataset.key) {
    list.innerHTML = files.map(attachmentChip).join('');
    list.dataset.key = revision;
  }
}
function imageName(image, index) {
  if(image.source==='screen') return t('Screenshot {index}',{index:index+1});
  return image.name || t('Image {index}',{index:index+1});
}
function imageThumbnail(image, index, attributes) {
  const name=imageName(image,index), label=t('Preview {name}',{name});
  const icon = image.source === 'screen' ? '' : window.ArtemioFileIcon(image.name, 'image');
  return `<button class="image-thumbnail" type="button" ${attributes} aria-haspopup="dialog" aria-label="${escape(label)}" title="${escape(name)}"><img src="${escape(image.preview)}" alt=""><span>${icon}${escape(name)}</span></button>`;
}
async function openChatControl(open) {
  if (!state || imagePreview.active || codeBlocks.open || explanationDialog.open) return;
  quickSettings.close(false);
  if (state.compact) {
    const result = await act('compact', false);
    if (result.ok && result.value?.session) render(result.value);
    if (state.compact) return;
  }
  if (currentView !== 'chat') showView('chat');
  open();
}

function clipboardIcon(shape) {
  return `<svg focusable="false" aria-hidden="true" viewBox="-12 -12 24 24">${shape}</svg>`;
}
const copyIcon = clipboardIcon('<path d="M-4 4H-6a2 2 0 0 1-2-2V-6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2"/><rect x="-4" y="-4" width="12" height="12" rx="2"/>');
const copiedIcon = clipboardIcon('<path d="M-7 0l4 4L7 -6"/>');
const codeBlocks = window.createArtemioCodeBlockControls({
  $, act, t: (key, values) => t(key, values), getState: () => state, updateOptions, copyIcon, copyWithFeedback,
  sanitize: (markup, options) => DOMPurify.sanitize(markup, options),
});

const chatMessages = window.createArtemioChatMessages({
  $, act, getLocale: () => locale, getState: () => state, t: (key, values) => t(key, values),
  escape, markdown, providerName, imageThumbnail, imagePreview, codeBlocks, copyWithFeedback, copyIcon,
  onRender: session => {
    chatViewport.renderTurn(session);
    chatSearch.update();
  },
});

async function copyWithFeedback(button, text, label, copiedLabel) {
  if (!await copyText(text)) return;
  button.innerHTML = copiedIcon;
  button.title = t('Copied');
  button.setAttribute('aria-label', t(copiedLabel));
  setTimeout(() => {
    if (!button.isConnected) return;
    button.innerHTML = copyIcon;
    labelButton(button, t(label));
  }, 2000);
}

bindActions(act, {
  'more-toggle': 'more',
  'mode-toggle': 'choose-mode',
  'materials-toggle': 'choose-material-profile',
  'model-toggle': 'choose-model',
  'reply-pace-toggle': 'choose-reply-pace',
  'provider-toggle': 'choose-provider',
  'session-toggle': 'toggle-session',
  'privacy-toggle': 'toggle-privacy',
  image: 'image',
  screen: 'screen',
  listen: 'listen',
  'dismiss-error': 'dismiss-error',
  'download-speech-model': 'download-speech-model',
});
for (const tab of document.querySelectorAll('[data-view]')) {
  tab.onclick = () => showView(tab.dataset.view);
}
$('compact-toggle').onclick = () => act('compact', state?.compact === false);
$('open-dashboard').onclick = () => {
  quickSettings.close();
  return act('open-dashboard');
};
$('chat-destination').onclick = () => act('open-dashboard','provider-chats');
const composer = $('ask-form');
function isFileDrag(transfer) {
  return transfer?.types?.includes('Files') || transfer?.files?.length ||
    Array.from(transfer?.items || []).some(item => item.kind === 'file');
}

function showFileDrop(event) {
  if (!isFileDrag(event.dataTransfer)) return;
  event.preventDefault();
  const allowed = !!state?.session && !$('image').disabled;
  event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
  document.body.classList.toggle('file-drop', allowed);
}
function clearFileDrop() { document.body.classList.remove('file-drop'); }

async function importFiles(event, transfer) {
  if (!isFileDrag(transfer)) return;
  event.preventDefault();
  if (!state?.session || $('image').disabled) return;
  // The drop data store is only accessible during this event.
  const files = Array.from(transfer.files || []);
  if (!files.length) {
    for (const item of transfer.items || []) {
      const file = item.kind === 'file' && item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (!files.length) return renderProblem(t('Could not read the file. Check that it is readable and try again.'));
  const sessionId = state.session.id;
  importingFiles = true;
  renderComposer(state);
  closeFileMentions();
  try {
    const added = await window.artemio.attachFiles(sessionId, files);
    if (added && state.session.id === sessionId) question.focus();
  } catch {
    renderProblem(t('Could not read the file. Check that it is readable and try again.'));
  } finally {
    importingFiles = false;
    renderComposer(state);
  }
}
document.addEventListener('dragenter', showFileDrop);
document.addEventListener('dragover', showFileDrop);
document.addEventListener('dragleave', event => { if (!event.relatedTarget) clearFileDrop(); });
document.addEventListener('dragend', clearFileDrop);
document.addEventListener('drop', event => {
  clearFileDrop();
  void importFiles(event, event.dataTransfer);
});
question.addEventListener('paste', event => void importFiles(event, event.clipboardData));

composer.onsubmit = event => {
  event.preventDefault();
  return submit('assist');
};
function stopComposer() {
  if (state?.busy) return act('stop');
  if (state?.voiceActive) return act('stop-voice');
}
$('send').onclick = stopComposer;
$('command-stop').onclick = stopComposer;
question.onpointerdown = () => {
  const preferences = state?.preferences;
  if (preferences?.contentProtection && preferences.noFocusWhenPrivate) act('type-question');
};

let fileMention, fileMentionTimer, dismissedMention, attachingMention = false, mentionRequestId = 0;
let fileMentionListKey;
const fileMentionPicker = $('file-mentions');

function mentionAtCaret() {
  const { value, selectionStart: caret, selectionEnd } = question;
  if (caret !== selectionEnd) return;
  const match = /(?:^|[\s([{])(@(?:"[^"\r\n]*"?|[^\s@"<>,;!?()[\]{}]*))$/u.exec(value.slice(0, caret));
  if (!match) return;
  const token = match[1];
  const quoted = token.startsWith('@"');
  const closed = quoted && token.length > 2 && token.endsWith('"');
  const query = quoted ? token.slice(2, closed ? -1 : undefined) : token.slice(1);
  if (query.length > 240) return;
  const after = value.slice(caret);
  const suffix = closed ? '' : (quoted ? /^[^"\r\n]*"?/u : /^[^\s@"<>,;!?()[\]{}]*/u).exec(after)[0];
  return { start: caret - token.length, end: caret + suffix.length, query, value };
}
function invokeFileSearch(value) {
  return window.artemio.searchFileMentions?.(value);
}
function closeFileMentions(dismiss = false) {
  if (!fileMention) return;
  if (dismiss) dismissedMention = { value: question.value, caret: question.selectionStart };
  clearTimeout(fileMentionTimer);
  fileMention = undefined;
  renderFileMentions();
  void invokeFileSearch(null)?.catch(() => {});
}
function updateFileMentions() {
  if (!window.artemio.searchFileMentions || attachingMention || !state?.session?.id) return;
  const mention = mentionAtCaret();
  if (!mention || (dismissedMention?.value === mention.value && dismissedMention.caret === question.selectionStart)) {
    closeFileMentions();
    return;
  }
  if (fileMention?.value === mention.value && fileMention.start === mention.start &&
      fileMention.end === mention.end && fileMention.query === mention.query && fileMention.sessionId === state.session.id) return;
  clearTimeout(fileMentionTimer);
  const current = fileMention = {
    ...mention, requestId: ++mentionRequestId, sessionId: state.session.id, nearby: [], elsewhere: [], searching: true,
    directory: fileMention?.directory, visible: fileMention?.visible,
  };
  $('file-mention-options').parentElement.scrollTop = 0;
  renderFileMentions();
  fileMentionTimer = setTimeout(async () => {
    try {
      await invokeFileSearch({ requestId: current.requestId, sessionId: current.sessionId, query: current.query });
    } catch {
      if (current !== fileMention) return;
      current.searching = false;
      current.visible = true;
      renderFileMentions();
    }
  }, mention.query ? 140 : 0);
}
function mentionOptions() {
  return [...fileMention.nearby, ...fileMention.elsewhere];
}
function renderFileMentions(scroll = false) {
  fileMentionPicker.hidden = !fileMention?.visible;
  question.removeAttribute('aria-activedescendant');
  if (!fileMention?.visible) return;
  const list = $('file-mention-options');
  const directory = $('file-mention-directory');
  directory.textContent = fileMention.directory || t('Current folder');
  directory.title = fileMention.directory || '';
  const options = mentionOptions();
  if (!options.some(option => option.id === fileMention.selected)) fileMention.selected = options[0]?.id;
  const listKey = JSON.stringify([locale, fileMention.nearby, fileMention.elsewhere]);
  if (listKey !== fileMentionListKey) {
    fileMentionListKey = listKey;
    renderMentionOptions(list);
  }
  for (const row of list.querySelectorAll('[data-file-mention]')) {
    row.setAttribute('aria-selected', String(row.dataset.fileMention === fileMention.selected));
  }
  if (fileMention.selected) {
    const row = $('file-mention-' + fileMention.selected);
    question.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView?.({ block: 'nearest' });
  }
  const status = $('file-mention-status');
  const message = fileMention.searching
    ? options.length ? 'Searching this computer…' : 'Searching for files…'
    : fileMention.query.trim().length < 2 ? 'Type at least two characters to search this computer.'
      : options.length ? '' : 'No matching files';
  status.textContent = t(message);
  status.hidden = !message;
}
function renderMentionOptions(list) {
  list.replaceChildren();
  for (const [label, files] of [['Current folder', fileMention.nearby], ['Elsewhere on this computer', fileMention.elsewhere]]) {
    if (!files.length) continue;
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t(label));
    const header = document.createElement('div');
    header.className = 'file-mention-group';
    header.setAttribute('aria-hidden', 'true');
    header.textContent = t(label);
    group.append(header);
    for (const file of files) {
      const row = document.createElement('div');
      row.className = 'file-mention-option';
      row.id = 'file-mention-' + file.id;
      row.dataset.fileMention = file.id;
      row.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.title = file.name;
      name.innerHTML = window.ArtemioFileIcon(file.name);
      name.append(file.name);
      const folder = document.createElement('small');
      folder.textContent = folder.title = file.directory;
      row.append(name, folder);
      group.append(row);
    }
    list.append(group);
  }
}
async function chooseFileMention(id) {
  if (!fileMention || attachingMention) return;
  const picked = mentionOptions().find(option => option.id === id);
  if (!picked) return;
  const { requestId, sessionId, value, start, end } = fileMention;
  attachingMention = true;
  try {
    const result = await act('attach-file-mention', { requestId, sessionId, id });
    if (result.ok && result.value && state.session.id === sessionId) {
      if (question.value === value) {
        question.setRangeText(picked.name + (end === value.length ? ' ' : ''), start, end, 'end');
        saveDraft();
      }
      closeFileMentions();
    }
  } finally { attachingMention = false; }
}
window.artemio.onFileMentionResults?.(result => {
  if (!fileMention || result.requestId !== fileMention.requestId || result.sessionId !== fileMention.sessionId) return;
  Object.assign(fileMention, result, { visible: true });
  renderFileMentions();
});
question.addEventListener('input', event => {
  dismissedMention = undefined;
  if (state?.live && state.attachments?.length) renderComposer(state);
  if (!event.isComposing) updateFileMentions();
});
question.addEventListener('input', saveDraft);
question.addEventListener('compositionstart', () => closeFileMentions());
question.addEventListener('compositionend', updateFileMentions);
question.addEventListener('click', updateFileMentions);
question.addEventListener('keyup', event => {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) && !event.isComposing) updateFileMentions();
});
question.addEventListener('blur', event => {
  if (!fileMentionPicker.contains(event.relatedTarget)) closeFileMentions();
});
fileMentionPicker.addEventListener('focusout', event => {
  if (event.relatedTarget !== question && !fileMentionPicker.contains(event.relatedTarget)) closeFileMentions();
});
fileMentionPicker.addEventListener('mousedown', event => {
  if (event.target.closest('[data-file-mention]')) event.preventDefault();
});
$('file-mention-options').onclick = event => {
  const row = event.target.closest('[data-file-mention]');
  if (row) void chooseFileMention(row.dataset.fileMention);
};
$('file-mention-folder').onclick = async () => {
  const sessionId = state.session.id;
  closeFileMentions();
  const result = await act('choose-file-search-directory', sessionId);
  if (result.ok && state.session.id === sessionId) {
    question.focus();
    updateFileMentions();
  }
};
question.onkeydown = event => {
  if (event.isComposing) return;
  if (fileMention) {
    const options = mentionOptions();
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeFileMentions(true);
      return;
    }
    if (options.length && ['ArrowDown', 'ArrowUp'].includes(event.key) && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      const index = options.findIndex(option => option.id === fileMention.selected);
      const next = index + (event.key === 'ArrowDown' ? 1 : -1);
      fileMention.selected = options[(next + options.length) % options.length].id;
      renderFileMentions(true);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (fileMention.selected) void chooseFileMention(fileMention.selected);
      return;
    }
  }
  if (event.shiftKey || event.key !== 'Enter') return;
  event.preventDefault();
  composer.requestSubmit();
};
window.addEventListener('blur', () => closeFileMentions());
document.addEventListener('keydown', event => {
  if (outgoingDialog.open || event.isComposing || imagePreview.active || codeBlocks.open || $('audio-check-dialog').open || explanationDialog.open) return;
  if (event.key === 'Escape' && chatMessages.timingOpen) return;
  if (event.key === 'Escape' && quickSettings.cancelDisplayPreview()) return;
  if (!chatSearch.handleKey(event) && event.key === 'Escape') quickSettings.close();
});
const draftActions = new Set(['assist', 'screen', 'screen-transcript']);
async function submit(kind = 'assist') {
  if (attachingMention || importingFiles || state?.busy || state?.capturing) return;
  if (state?.requesting && state?.live?.phase !== 'connected') return;
  if (state?.live && (kind !== 'assist' || (!question.value.trim() && !state.attachments?.length))) return;
  closeFileMentions();
  quickSettings.close(false);
  const draft = draftActions.has(kind) ? question.value.trim() : null;
  showView(kind === 'notes' ? 'notes' : 'chat');
  if (state?.live && !draft) return act('live-send-files', state.live.id);
  const payload = { kind, text: draft ?? '' };
  const { ok, value } = await act('ask', payload);
  // Only clear the text that was actually submitted.
  if (ok && value !== false && draft !== null && draft === question.value.trim()) {
    question.value = '';
    saveDraft();
  }
}
for (const action of document.querySelectorAll('[data-action]')) {
  action.onclick = () => submit(action.dataset.action);
}
$('attachment').onclick=event=>{
  const remove=event.target.closest('[data-remove-image]');
  if(remove) return act('remove-image',remove.dataset.removeImage);
  const thumbnail=event.target.closest('[data-preview-attachment]');
  if(thumbnail) {
    const index=Number(thumbnail.dataset.previewAttachment);
    return imagePreview.show(state.attachments[index],index);
  }
};
$('copy-transcript').onclick=()=>copyText(state.session.transcriptGroups.map(line=>transcriptLine(t, line)).join('\n'));
$('transcript-lines').onclick = event => {
  const answer = event.target.closest('[data-transcript-answer]');
  if (answer) {
    const key = answer.dataset.transcriptAnswer;
    const collapsed = expandedTranscriptReplies.delete(key);
    if (!collapsed) expandedTranscriptReplies.add(key);
    renderTranscript(state);
    if (collapsed) answer.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  const explain = event.target.closest('[data-transcript-explain]');
  if (!explain || explain.disabled) return;
  const row = explain.closest('[data-transcript-index]');
  const group = state.session.transcriptGroups[Number(row.dataset.transcriptIndex)];
  return openExplanation(group);
};
function setNotesExpanded(expanded) {
  $('transcript').classList.toggle('notes-expanded', expanded);
  const button = $('expand-notes');
  button.setAttribute('aria-pressed', String(expanded));
  button.textContent = t(expanded ? 'Collapse' : 'Expand');
}
$('expand-notes').onclick = () => {
  setNotesExpanded(!$('transcript').classList.contains('notes-expanded'));
  $('session-notes-title').scrollIntoView?.({block:'start'});
};
let notesKey;
function renderNotes(s) {
  const notes = s.session.notes;
  const generate = $('generate-notes');
  const label = t(s.generatingNotes ? 'Generating notes…' : notes ? 'Update notes' : 'Generate notes');
  generate.setAttribute('aria-busy', String(!!s.generatingNotes));
  if (generate.textContent !== label) generate.textContent = label;
  const key = JSON.stringify([locale, s.session.id, notes, s.session.notesTranscriptKeys, s.session.transcriptGroups?.length]);
  setNotesExpanded($('transcript').classList.contains('notes-expanded'));
  if (notesKey === key) return;
  $('copy-notes').hidden = !notes;
  $('notes-content').innerHTML = notes ? markdown(notes) : `<p class="hint">${t('No notes yet.')}</p>`;
  if (notes) {
    window.linkNoteSources($('notes-content'), s.session, locale, t, showTranscriptEntry);
    window.renderArtemioMath?.($('notes-content'));
  }
  notesKey = key;
}
$('copy-notes').onclick=()=>copyText(state.session.notes.replace(/[ \t]*\[\[T\d+\]\]/g, ''));
const panelCommands = new Map([
  ['focus-question', () => question.focus()],
  ['find-chat', () => openChatControl(() => {
    projectFolders.close();
    chatViewport.cancelFollow();
    chatSearch.open();
  })],
  ['codex-project', () => openChatControl(projectFolders.open)],
  ['screen', () => act('screen')],
  ['previous-answer', () => chatViewport.navigateAnswer(-1)],
  ['next-answer', () => chatViewport.navigateAnswer(1)],
]);
for (const kind of ['assist', 'latest', 'screen-transcript']) panelCommands.set(kind, () => submit(kind));
window.artemio.onCommand?.(name => {
  if (outgoingDialog.open) return;
  if (name?.endLive) return liveView.release(name.endLive);
  void panelCommands.get(name)?.();
});
window.artemio.onNavigate?.(async view => {
  if (state?.compact) await act('compact', false);
  if (typeof view?.transcriptEntry === 'string') {
    showTranscriptEntry(view.transcriptEntry);
  } else showView(view);
});
function scrollContent(top) {
  const content = explanationDialog.open ? $('explanation-content') : $('content');
  content.scrollBy({ top, behavior: 'smooth' });
}
window.artemio.onScroll?.(scrollContent);
window.artemio.onState(render);
window.artemio.onLevel(level => {
  recordingView.onLevel(level);
  assistantWave.onLevel(level);
});
window.artemio.snapshot().then(s => { if (s.session) render(s); });
