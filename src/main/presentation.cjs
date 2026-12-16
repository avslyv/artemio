const { screen } = require('electron');
const { PROVIDERS, isDirectProvider } = require('../providers/catalog.cjs');
const { chatProvider } = require('../providers/chat-routing.cjs');
const { translator, renderMessage, sessionTitle, audioLabel } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');
const { quickReplyPrompts } = require('../conversation/answer-actions.cjs');
const { selectedAnswer, selectedAnswerIndex } = require('../conversation/answer-versions.cjs');
const { groupTranscript } = require('../conversation/transcript-groups.cjs');
const { YANDEX_BROWSER } = require('../speech/browser-microphone.cjs');

function createPresentation(environment, parts) {
  const { applicationAudio, linux, wayland, windows } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const materialsState = parts.materials.state;
  const presentationState = parts.presentation.state;
  const persistenceState = parts.persistence.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;

  Object.assign(presentationState, {
    status: ['Connecting to {provider}…', {provider:'Codex'}],
    problem: '',
    renderTimer: undefined,
  });

  function presentMessage(message, session) {
    if (message.role !== 'assistant') return message;
    const { answerVersions: _versions, selectedAnswerVersion: _selected, ...answer } = selectedAnswer(message);
    if (typeof answer.error === 'string') {
      answer.error = parts.answers.answerError(answer.error, answer.provider || chatProvider(session));
    }
    if (message.state !== 'working' && message.answerVersions?.length) {
      answer.versionIndex = selectedAnswerIndex(message);
      answer.versionCount = message.answerVersions.length + 1;
    }
    return answer;
  }

  function snapshot({ includeHistory = true } = {}) {
    const session = parts.sessions.active();
    const selection = parts.providers.answerSettings(session);
    return {
      updates: { ...parts.updates.state },
      selectedProvider: providersState.selectedProvider, providers: PROVIDERS, windows, linux, wayland, applicationAudio, ...selection, models: providersState.models, account: providersState.account,
      configuredProviderIds: parts.providers.configuredProviderIds(),
      apiConnection: isDirectProvider(providersState.selectedProvider) ? parts.providers.apiConnections.settings(providersState.selectedProvider) : undefined,
      reasoningEfforts: parts.providers.reasoningEfforts(selection.selectedModel || session?.codexTarget?.model),
      connectionAuth: providersState.connectionAuth, accountSignInRequired: providersState.accountSignInRequired, quickReplyDefaults: quickReplyPrompts(settingsState.preferences.uiLocale),
      quickReplyAttachments: attachmentsState.quickReplyAttachments.map(items => items.map(({id, name, preview}) => ({id, name, preview}))),
      ...parts.providers.profileSnapshot(session),
      connectedCodexProfile: providersState.codexConnection?.profile.home,
      connectedClaudeProfile: providersState.connected && providersState.selectedProvider==='claude' ? providersState.connectedClaudeHome : undefined,
      connectedAntigravityProfile: providersState.connected && providersState.selectedProvider === 'antigravity' ? providersState.connectedAntigravityHome : undefined,
      materialProfiles: parts.materials.displayMaterialProfiles(), materialProfileId: parts.materials.activeMaterialProfileId(session),
      contextItems: materialsState.contextItems.map(({ text: _text, ...item }) => ({ ...item, profileId: parts.materials.materialProfileOf(item) })),
      contextChars: parts.materials.contextChars(parts.materials.enabledContext(session)),
      knowledgeDocuments: parts.materials.knowledgeBase.list().filter(document => parts.materials.materialProfileExists(parts.materials.materialProfileOf(document))),
      importingKnowledge: !!materialsState.importingKnowledgeProfileId, knowledgeIndexStatus: materialsState.semanticIndex?.status || 'idle',
      builtinModeIds: parts.settings.BUILTIN_MODE_IDS, modes: settingsState.modes.map(parts.settings.modeForEditor),
      supportsModes: parts.settings.supportsModes(session), modeId: parts.settings.currentMode().id,
      preferences: {...settingsState.preferences, baseInstructions:parts.settings.baseInstructionsForEditor(), transcribeInstructions:parts.settings.screenshotInstructions()},
      briefReplyActive: parts.answers.briefReplyActive(), canRestartBriefly: parts.answers.canRestartBriefly(),
      generatingNotes: parts.answers.generatingNotes(),
      privacyStatus: windowsState.privacy?.state(),
      permissions: parts.recording.capturePermissions.status(), permissionsOnboarding: recordingState.permissionsOnboarding,
      displays: (screen.getAllDisplays?.() || []).map((display, index) => ({ id: String(display.id), label: display.label, index: index + 1 })),
      compact: parts.panelLayout.state.compact, requesting: answersState.requesting, capturing: attachmentsState.capturing, captureStartedAt: recordingState.captureStartedAt, busy: answersState.busy, transcribing: !!answersState.transcription,
      status: attachmentsState.readingAttachments ? ui('Reading attachments…') : presentationState.status ? ui(...presentationState.status) : parts.providers.connectionStatus(), connected: providersState.connected, connecting: !!providersState.connecting,
      problem: showMessage([
        persistenceState.readOnly && 'History could not be loaded. Saving is disabled. Export new chats before quitting.',
        presentationState.problem, persistenceState.historyProblem,
      ].filter(Boolean)),
      audioBusy: recordingState.audioBusy, listening: recordingState.listening, sessionRunning: recordingState.sessionRunning, audioStatus: audioLabel(ui, recordingState.audioStatus, error => showMessage(errorNotice(error))), audioProcessingStatus: ui(recordingState.audioProcessingStatus), pendingAudio: parts.recording.pendingAudio(), microphone: recordingState.microphone, audioPid: recordingState.audioPid,
      browserMicrophoneWaiting: !!recordingState.audio?.browserMicrophoneWaiting,
      browserMicrophoneReady: !!recordingState.browserMicrophone?.ready(settingsState.preferences.microphoneBrowser),
      browserExtensionPath: settingsState.preferences.microphoneBrowser === YANDEX_BROWSER
        ? recordingState.browserMicrophone?.exportedYandexPackage : recordingState.browserMicrophone?.exportedFolder,
      voiceActive: !!recordingState.audio?.voiceActive, live: parts.live.liveStatus(),
      speechModelDownload: modelDownloadStatus(),
      attachments: (session?.attachments || []).map(({id, preview, name, source, kind}) => ({id, preview, name, source, kind})),
      session: session && {
        ...session, transcriptGroups: groupTranscript(session.transcript),
        messages: session.messages.map(message => presentMessage(message, session)),
        transcriptReplies: (session.transcriptReplies || []).map(reply => presentMessage(reply, session)),
      },
      sessions: !includeHistory ? [] : sessionsState.sessions.filter(parts.sessions.hasHistory).map(s => ({
        id: s.id, title: sessionTitle(ui, s), provider: chatProvider(s), createdAt: s.createdAt, hasNotes: !!s.notes,
        hasTranscript: !!s.transcript.length, materialProfileId: parts.materials.activeMaterialProfileId(s),
        externalProviders: PROVIDERS.filter(({id, openInProvider}) => openInProvider && parts.sessions.externalThread(s, id)).map(({id}) => id),
      })),
    };
  }

  function modelDownloadStatus() {
    const model = parts.recording.selectedSpeechModel();
    return model?.status ? { ...model.status, model: model.name } : null;
  }

  function panelControls() {
    return {
      attachments: !!parts.sessions.active()?.attachments?.length,
      fileMentions: attachmentsState.fileMentionSearch?.sessionId === sessionsState.activeId && !!attachmentsState.fileMentionSearch,
      problem: !!(persistenceState.readOnly || presentationState.problem || persistenceState.historyProblem),
      modelDownload: !!parts.recording.selectedSpeechModel()?.status,
    };
  }

  function renderPendingState() {
    presentationState.renderTimer = null;
    if (lifecycleState.quitting) return;
    const available = target => target && !target.isDestroyed();
    if (available(windowsState.win)) parts.panelLayout.fitPanelControls();

    const { win, dashboard } = windowsState;
    const includeHistory = available(dashboard) && (dashboard === win || dashboard.isVisible());
    const state = snapshot({ includeHistory });
    if (available(win)) {
      const paint = parts.answers.pendingPaint();
      win.webContents.send('state', paint || answersState.requestPreview
        ? { ...state, paint, requestPreview: answersState.requestPreview } : state);
    }
    if (includeHistory) dashboard.webContents.send('state', state);
    parts.answers.sendAutomaticReply();
  }

  function update() {
    if (lifecycleState.quitting) return;
    presentationState.renderTimer ||= setTimeout(renderPendingState, 25);
  }

  function report(error, fallback) {
    const notice = errorNotice(error, fallback);
    if (!lifecycleState.quitting) {
      presentationState.problem = notice;
      update();
    }
    return notice;
  }

  function cancelPendingUpdate() {
    clearTimeout(presentationState.renderTimer);
    presentationState.renderTimer = undefined;
  }

  const ui = (key, values) => translator(settingsState.preferences.uiLocale)(key, values);

  const showMessage = value => renderMessage(ui, value);

  const actions = {
    'dismiss-error': async () => { presentationState.problem = ''; persistenceState.historyProblem = undefined; update(); return parts.presentation.snapshot(); },
  };

  return {
    snapshot, update, report, panelControls, cancelPendingUpdate,
    ui, showMessage, actions,
  };
}

module.exports = { createPresentation };
