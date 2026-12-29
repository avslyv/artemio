const { localizeOpeningSuggestions } = require('../conversation/suggestions.cjs');
const { responseStages } = require('../conversation/response-statistics.cjs');
const { runnableLanguages } = require('./code-runner.cjs');
const { screen } = require('electron');
const { DIARIZATION_ENGINES } = require('./preferences.cjs');
const { PROVIDERS, isDirectProvider } = require('../providers/catalog.cjs');
const { chatProvider } = require('../providers/chat-routing.cjs');
const { translator, renderMessage, sessionTitle, audioLabel } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');
const { modeActions, actionDefaults } = require('../conversation/mode-actions.cjs');
const { sharedPromptDefaults, SHARED_PROMPT_DEFAULTS } = require('../conversation/mode-presets.cjs');
const { editedValues } = require('../prompts/overrides.cjs');
const { quickReplyPrompts } = require('../conversation/answer-actions.cjs');
const { selectedAnswer, selectedAnswerIndex } = require('../conversation/answer-versions.cjs');
const { groupTranscript } = require('../conversation/transcript-groups.cjs');
const { createPanelTranscript } = require('./panel-transcript.cjs');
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

  // Stream identities stay out of saved messages, version history and provider requests.
  const streams = new WeakMap();
  const panelTranscript = createPanelTranscript();
  let nextStream = 0;
  let pendingChunk;

  const visible = new WeakSet();

  function streamEvent(channel, payload) {
    const win = windowsState.win;
    if (!lifecycleState.quitting && win && !win.isDestroyed()) win.webContents.send(channel, payload);
  }

  function startStream(message, index, list) {
    const session = parts.sessions.active();
    if (session?.[list]?.[index] !== message) return; // Private notes and internal OCR.
    const streamId = ++nextStream;
    streams.set(message, streamId);
    streamEvent('answer-start', { sessionId: session.id, streamId, list, index });
    return status => {
      if (!streams.delete(message)) return;
      if (pendingChunk?.message === message) cancelPendingUpdate();
      streamEvent('answer-complete', { sessionId: session.id, streamId, list, index, status, length: message.text.length });
    };
  }

  function streamText(message, index, list, offset) {
    if (lifecycleState.quitting) return;
    const session = parts.sessions.active();
    if (session?.[list]?.[index] !== message) return;
    if (!visible.has(message)) {
      if (!message.text.trim()) return;
      visible.add(message);
      // Include pending controls and the paint receipt, but don't wait for
      // the normal debounce. Keep a single frame for synchronous bursts.
      cancelPendingUpdate();
      scheduleFrame(0);
      return;
    }
    if (presentationState.renderTimer) return; // A full state or the pending slice covers this text.
    pendingChunk = { session, list, index, message, offset };
    // Only intermediate text is batched at 20 Hz.
    presentationState.renderTimer = setTimeout(renderPendingState, 50);
  }

  function presentMessage(message, session) {
    if (message.role !== 'assistant') return message;
    const { answerVersions: _versions, selectedAnswerVersion: _selected, knowledgeSources: _sources, ...answer } = selectedAnswer(message);
    if (answer.responseTiming?.preparationMs !== undefined) answer.responseStages = responseStages(answer.responseTiming);
    const evaluation = answersState.evaluations?.get(selectedAnswer(message));
    if (evaluation && !answer.codeVersions?.[0]?.selected) answer.codeEvaluation = evaluation;
    if (message.state === 'working' && streams.has(message)) answer.streamId = streams.get(message);
    if (typeof answer.error === 'string') {
      answer.error = parts.answers.answerError(answer.error, answer.provider || chatProvider(session));
    }
    if (message.state !== 'working' && message.answerVersions?.length) {
      answer.versionIndex = selectedAnswerIndex(message);
      answer.versionCount = message.answerVersions.length + 1;
    }
    return answer;
  }

  function presentSession(session) {
    // History queries aggregate these records in the main process. Don't
    // resend every notes/transcription measurement on each streaming update.
    const { additionalUsage, noteFiles, noteIndex: _index, ...view } = session;
    if (noteFiles?.length) view.noteCount = noteFiles.length;
    if (additionalUsage) view.additionalUsageCount = additionalUsage.length;
    view.transcriptGroups = groupTranscript(session.transcript);
    view.messages = localizeOpeningSuggestions(session.messages.map(message => presentMessage(message, session)), settingsState.preferences.uiLocale);
    view.transcriptReplies = (session.transcriptReplies || []).map(reply => presentMessage(reply, session));
    return view;
  }

  function snapshot({ includeHistory = true } = {}) {
    const session = parts.sessions.active();
    const selection = parts.providers.answerSettings(session);
    return {
      runnableLanguages, updates: { ...parts.updates.state }, tracker: parts.tracker.trackerStatus(session),
      diarizationEngines: DIARIZATION_ENGINES,
      speakerProvider: recordingState.audio?.speakerProvider,
      selectedProvider: providersState.selectedProvider, providers: PROVIDERS, windows, linux, wayland, nativeWayland: environment.nativeWayland, waylandMask: !!environment.panelSurface, applicationAudio, ...selection, models: providersState.models, account: providersState.account,
      configuredProviderIds: parts.providers.configuredProviderIds(),
      apiConnection: isDirectProvider(providersState.selectedProvider) ? parts.providers.apiConnections.settings(providersState.selectedProvider) : undefined,
      reasoningEfforts: parts.providers.reasoningEfforts(selection.selectedModel || session?.codexTarget?.model),
      canInheritModel: parts.providers.canInheritModel(session),
      connectionAuth: providersState.connectionAuth, accountSignInRequired: providersState.accountSignInRequired, quickReplyDefaults: quickReplyPrompts(settingsState.preferences.uiLocale),
      modeActions: modeActions(parts.settings.currentMode(), settingsState.preferences),
      modeActionDefaults: includeHistory ? Object.fromEntries(settingsState.modes.map(mode =>
        [mode.id, actionDefaults(mode, settingsState.preferences.uiLocale)])) : undefined,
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
      knowledgeRerankerStatus: materialsState.semanticIndex?.rerankerStatus || 'idle',
      knowledgeImport: materialsState.knowledgeImport,
      builtinModeIds: parts.settings.BUILTIN_MODE_IDS, modes: settingsState.modes.map(parts.settings.modeForEditor),
      supportsModes: parts.settings.supportsModes(session), modeId: parts.settings.currentMode().id,
      sharedPromptDefaults: includeHistory ? sharedPromptDefaults(settingsState.preferences.uiLocale) : undefined,
      sharedPromptEdits: includeHistory ? Object.keys(editedValues(settingsState.preferences, SHARED_PROMPT_DEFAULTS)) : undefined,
      preferences: { ...settingsState.preferences, systemAccentColor: windowsState.systemAccentColor, ...parts.settings.sharedPrompts() },
      supportsKdeBlur: environment.desktop === 'kde',
      backdropActive: windowsState.backdrop !== 'none',
      supportsBackdrop: windowsState.supportsBackdrop,
      briefReplyActive: parts.answers.briefReplyActive(), canRestartBriefly: parts.answers.canRestartBriefly(),
      generatingNotes: parts.answers.generatingNotes(),
      privacyStatus: windowsState.privacy?.state(), launchName: lifecycleState.launchName, clickThrough: !!windowsState.clickThrough,
      interactionLocked: !!windowsState.interactionLocked, canUnlock: !!windowsState.canUnlock,
      permissions: parts.recording.capturePermissions.status(), permissionsOnboarding: recordingState.permissionsOnboarding,
      screenContext: parts.screenContext.screenSnapshot(session),
      displays: (screen.getAllDisplays?.() || []).map((display, index) => ({
        id: parts.attachments.displayKey(display), label: display.label, index: index + 1,
        size: display.size, rotation: display.rotation ?? 0,
      })),
      compact: parts.panelLayout.state.compact, mini: parts.panelLayout.state.mini,
      snapLayouts: environment.snapLayouts,
      detachedViews: Array.from(windowsState.detachedTabs || []).filter(([, tab]) => !tab.hidden).map(([view]) => view),
      backgroundTasks: !session?.incognito ? parts.backgroundTasks.status() : undefined,
      mcp: parts.mcp.mcpSummary(),
      historySync: parts.sync.syncStatus(), webhooks: parts.webhooks.status(),
      requesting: answersState.requesting, capturing: attachmentsState.capturing, captureStartedAt: recordingState.captureStartedAt, busy: answersState.busy, transcribing: !!answersState.transcription,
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
      speechCompletion: parts.recording.speechCompletion.text,
      speechRepair: parts.recording.speechCompletion.startsRepair,
      speechModelDownload: modelDownloadStatus(),
      attachments: (session?.attachments || []).map(({id, preview, name, source, kind}) => ({id, preview, name, source, kind})),
      session: session && presentSession(session),
      sessionSwitchLocked: !!parts.sessions.sessionSwitchLocked(),
      branches: parts.sessions.currentBranches(session).map(({ chat, depth }) => ({
        id: chat.id, title: sessionTitle(ui, chat), depth,
      })),
      sessions: !includeHistory ? [] : sessionsState.sessions.filter(parts.sessions.hasHistory).map(s => ({
        id: s.id, title: sessionTitle(ui, s), provider: chatProvider(s), createdAt: s.createdAt, hasNotes: !!(s.notes || s.noteFiles?.length),
        noteCount: s.noteFiles?.length || 0, syncLocalOnly: s.syncLocalOnly || undefined,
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
      speechCompletion: recordingState.listening && settingsState.preferences.speechCompletion && !settingsState.preferences.previewRequests,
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
    const delta = pendingChunk;
    pendingChunk = undefined;
    if (delta && available(windowsState.win)) {
      const { session, list, index, message, offset } = delta;
      if (session === parts.sessions.active() && session[list][index] === message && message.state === 'working') {
        windowsState.win.webContents.send('answer-delta', {
          sessionId: session.id, streamId: streams.get(message), list, index, offset, chunk: message.text.slice(offset),
        });
        parts.windows.detached?.delta({ sessionId: session.id, list, index, message });
        return;
      }
    }
    if (available(windowsState.win)) parts.panelLayout.fitPanelControls();

    const { win, dashboard } = windowsState;
    const includeHistory = available(dashboard) && (dashboard === win || dashboard.isVisible());
    const state = snapshot({ includeHistory });
    parts.windows.detached?.update(state);
    if (available(win)) {
      const paint = parts.answers.pendingPaint();
      const panel = panelTranscript.encode(state, win.webContents);
      win.webContents.send('state', paint || answersState.requestPreview
        ? { ...panel, paint, requestPreview: answersState.requestPreview } : panel);
    } else panelTranscript.reset();
    if (includeHistory) dashboard.webContents.send('state', state);
    parts.answers.sendAutomaticReply();
  }

  function scheduleFrame(delay) {
    if (pendingChunk) cancelPendingUpdate();
    if (lifecycleState.quitting) return;
    parts.recording.speechCompletion?.sync();
    presentationState.renderTimer ||= setTimeout(renderPendingState, delay);
  }

  function update() {
    scheduleFrame(25);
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
    pendingChunk = undefined;
    clearTimeout(presentationState.renderTimer);
    presentationState.renderTimer = undefined;
  }

  const ui = (key, values) => translator(settingsState.preferences.uiLocale)(key, values);

  const showMessage = value => renderMessage(ui, value);

  const actions = {
    'dismiss-error': async () => { presentationState.problem = ''; persistenceState.historyProblem = undefined; update(); return parts.presentation.snapshot(); },
  };

  return {
    snapshot, update, startStream, streamText, report, panelControls, cancelPendingUpdate,
    resetPanelTranscript: panelTranscript.reset,
    ui, showMessage, actions,
  };
}

module.exports = { createPresentation };
