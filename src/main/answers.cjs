const { prompt } = require('../prompts/registry.cjs');
const { imageInput } = require('../providers/image-attachment.cjs');
const { copyRecord } = require('../prompts/overrides.cjs');
const { createCodexFiles } = require('./codex-files.cjs');
const { runCode, runnableLanguages } = require('./code-runner.cjs');
const { evaluateCode } = require('./code-evaluation.cjs');
const { createRequestPreview } = require('./request-preview.cjs');
const { createAnswerFollowups } = require('./answer-followups.cjs');
const { transcriptKey } = require('../conversation/transcript-window.cjs');
const { checkNoteSpelling, wordContexts, replaceWords } = require('../conversation/notes-spelling.cjs');
const { performance } = require('node:perf_hooks');
const { briefEffort, normalizeEffort, quickModel } = require('./provider-models.cjs');
const { conversational, shouldReplyBriefly, simpleDefinition, SLOW_START_MS } = require('../conversation/reply-pace.cjs');
const { buildInstructions } = require('../conversation/prompts.cjs');
const { dialog, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { marked } = require('marked');
const { linkedChatProvider, routeState } = require('../providers/chat-routing.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { textMessage, localeResponseLanguage } = require('../shared/i18n.js');
const { createSentenceStream } = require('../speech/sentence-stream.cjs');
const { wantsSuggestions, completeSuggestions } = require('../conversation/suggestions.cjs');
const { answerSpeechText } = require('../shared/answer-voice.js');
const { UiError, withNotice, errorNotice } = require('../shared/errors.cjs');
const { retrieveKnowledge } = require('../knowledge/retrieval.cjs');
const { fitContext } = require('../conversation/fit-context.cjs');
const { estimateTokens, estimateInputTokens, isContextOverflow, tokenizerReady } = require('../conversation/context-budget.cjs');
const { requestUsage } = require('../conversation/request-usage.cjs');
const { modeActions, quickReplyEvent } = require('../conversation/mode-actions.cjs');
const { ACTIONS, QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { carryAnswerVersions, finishAnswer, selectedAnswer, selectedAnswerIndex, showAnswerSources } = require('../conversation/answer-versions.cjs');
const { responseLanguage } = require('../conversation/mode-presets.cjs');
const { speechRequest, visualSpeechRequest, readSpeech } = require('../conversation/teleprompter.cjs');
const { validateDecks } = require('./slide-images.cjs');
const { prepareSessionRequest, retryForSession, needsScreen, selectSessionEntry, hasTypedMessage } = require('../conversation/session-request.cjs');

function createAnswers(environment, parts) {
  const { dataDir, macOS } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const materialsState = parts.materials.state;
  const presentationState = parts.presentation.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;
  let activeAnswer, paintTarget, pendingKnowledge, speechGeneration;
  let requestingNotes = false;
  let nextPaintId = 0;
  const recentTurns = new WeakMap();
  const smallerWindows = new WeakMap();

  Object.assign(answersState, {
    evaluations: new WeakMap(),
    busy: false,
    requesting: false,
    transcription: null,
    requestPreview: undefined,
    codeGeneration: undefined,
  });

  const preview = createRequestPreview(parts);
  const followups = createAnswerFollowups(parts, ask, prepareLocal);
  const codexFiles = createCodexFiles(parts, { dialog, BrowserWindow });
  const contextAdvice = 'Shorten the message, untick some materials or choose a model with a larger context window.';

  // Revoking permission applies to this turn even if the option is switched
  // back on before a local search or a provider request finishes.
  function knowledgeAccess(session, mode) {
    const { knowledgeSearch, knowledgeAgent, previewRequests } = settingsState.preferences;
    const profileId = parts.materials.activeMaterialProfileId(session);
    const version = parts.materials.knowledgeVersion();
    return {
      profileId, includeMemory: !session.incognito,
      refinement: knowledgeAgent && !previewRequests ? new AbortController() : null,
      authorized: () => knowledgeSearch && mode.id !== 'plain' && settingsState.preferences.knowledgeSearch &&
        version === parts.materials.knowledgeVersion() &&
        !lifecycleState.quitting && session === parts.sessions.active() &&
        profileId === parts.materials.activeMaterialProfileId(session),
    };
  }

  function cancelKnowledgeRefinement() {
    pendingKnowledge?.refinement?.abort();
  }

  function cancelKnowledgePreview() {
    cancelKnowledgeRefinement();
    if (pendingKnowledge?.reviewing) preview.cancel();
  }

  function consumeAttachments(session, request, pending) {
    // The composer may already contain new items by the time the reply arrives.
    const consumed = new Set(request.documentIds || []);
    const transcribed = request.transcribedImages || [];
    for (const image of request.images) consumed.add(image.id);
    for (const image of transcribed) consumed.add(image.id);
    const delivered = new Set(session.sentTranscriptKeys || []);
    if (pending) {
      // A CLI can acknowledge submission long before rejecting the turn.
      // Undo only the items consumed by this submission, preserving new ones.
      pending.delivery = {
        files: (session.attachments || []).filter(file => consumed.has(file.id)),
        keys: new Set(request.transcriptKeys.filter(key => !delivered.has(key))),
        transcribed,
      };
    }
    session.attachments = (session.attachments || []).filter(file => !consumed.has(file.id));
    for (const key of request.transcriptKeys) delivered.add(key);
    session.sentTranscriptKeys = Array.from(delivered);
    return pending ? [] : transcribed;
  }

  function resetThread(session, provider) {
    const route = routeState(session, provider);
    updateThread(session, route, null);
    route.through = 0;
    delete route.replay;
  }

  function rejectDelivery(target, error) {
    target.rejected = true;
    const { session, delivery, chatTurn, provider, estimate, model, hadThread } = target;
    if (!chatTurn) return;
    if (delivery) {
      const queued = new Set(session.attachments.map(item => item.id));
      session.attachments.unshift(...delivery.files.filter(item => !queued.has(item.id)));
      session.sentTranscriptKeys = session.sentTranscriptKeys.filter(key => !delivery.keys.has(key));
    }
    if (!isContextOverflow(error) || linkedChatProvider(session)) return;
    if (!isDirectProvider(provider) && !session.incognito) resetThread(session, provider);
    // Learn from a rejected local replay, not an opaque, already full remote
    // thread. Never retry a paid request without a new user action.
    if (!hadThread && target.replayed) {
      const limit = Math.max(1024, Math.floor(estimate.inputTokens * 0.75));
      smallerWindows.set(session, { provider, model, limit });
    }
  }

  function answerKind(retry, request) {
    const kind = retry?.kind || request.kind || 'assist';
    if (Object.hasOwn(ACTIONS, kind)) return kind;
    throw new Error('Unknown answer action.');
  }

  function selectedModel(selection, session) {
    const { selectedProvider, models } = providersState;
    // A linked chat inherits its model unless the user selected an override.
    const id = selection.selectedModel || session.codexTarget?.model;
    const model = models.find(item => item.model === id);
    if (!model && (isDirectProvider(selectedProvider) || (selection.selectedModel && linkedChatProvider(session)) ||
        (selectedProvider === 'codex' && providersState.codexConnection && !models.length))) {
      throw new Error('The selected model is unavailable. Reconnect to reload the model list.');
    }
    return model;
  }

  function supportsImages(model) {
    const formats = model?.inputModalities;
    return !formats || formats.includes('image');
  }

  function updateThread(session, route, id) {
    route.threadId = id;
    if (providersState.selectedProvider === 'codex') session.threadId = id;
  }

  function recordDelivery(session, result, index) {
    const route = routeState(session, providersState.selectedProvider);
    route.through = session.messages.length;
    // Revising an older answer can leave the provider on a different turn than the panel.
    if (index < route.through - 1) route.lastAnswerIndex = index;
    else delete route.lastAnswerIndex;
    if (result?.threadId) updateThread(session, route, result.threadId);
  }

  function withHints(base, preferences, suggestions, brief, spoken) {
    return [
      base,
      suggestions && prompt('system/suggestions', 'en', { language: localeResponseLanguage(preferences.uiLocale) }),
      brief && prompt('system/brief-reply'),
      spoken && prompt('system/spoken-opening'),
    ].filter(Boolean).join('\n\n');
  }

  function prepareLocal(session) {
    if (!session || !tokenizerReady() || linkedChatProvider(session) || providersState.selectedProvider !== 'codex' ||
        !providersState.connected || lifecycleState.quitting) return;
    const mode = parts.settings.currentMode();
    const prefs = settingsState.preferences;
    const context = mode.id === 'plain' ? [] : parts.materials.answerContext(session);
    // Avoid joining a large library just to discard it after assembly.
    const size = files => files.reduce((total, file) => total + file.text.length, 0);
    if (size(context) + size(mode.files || []) > 24000) return;
    const base = buildInstructions(mode, prefs, context);
    const suggestions = prefs.autoSuggestions !== false && mode.id !== 'plain';
    const spoken = canSpeakAnswers() && mode.id !== 'plain';
    const instructions = withHints(base, prefs, suggestions, prefs.replyPace === 'always', spoken);
    // Keep speculative CPU work bounded. Never fetch sources, take a
    // screenshot, ask a provider or consume a transcript in this path.
    if (instructions.length > 24000) return;
    const threadId = !session.incognito && (session.providerState?.codex?.threadId || session.threadId);
    const counts = new Map();
    function count(text) {
      if (threadId && providersState.codex.contextBudget({ threadId, instructions:text }).instructionsIncluded) return;
      counts.set(text, estimateTokens(text));
    }
    count(instructions);
    if (prefs.replyPace === 'auto' && instructions.length <= 8000) {
      const brief = withHints(base, prefs, suggestions, true, spoken);
      count(brief);
    }
    return counts;
  }

  async function replySettings({ session, selection, model, prepared, text, preferences, briefOnce, mode, codeTask, fulfill, mcp }) {
    const linked = linkedChatProvider(session);
    const smart = preferences.smart && !linked;
    const selected = selection.selectedEffort;
    const efforts = parts.providers.reasoningEfforts(selection.selectedModel || session.codexTarget?.model);
    const reduced = briefEffort(efforts, selected);
    // Linked chats keep their own system instructions. Never put a style hint in user text.
    const available = !fulfill && (!linked || reduced !== selected);
    const brief = available && shouldReplyBriefly({
      pace: briefOnce ? 'always' : preferences.replyPace, session, prepared, text,
      previous: recentTurns.get(session), now: Date.now() / 1000,
    });
    const files = await codexFiles.access(session, prepared, mode, { requireReview: !!mcp });
    const suggestions = !codeTask && preferences.autoSuggestions !== false && wantsSuggestions(text || prepared.label) &&
      !linked && mode.id !== 'plain' && ['assist', 'auto-reply'].includes(prepared.kind);
    const base = [
      (linked !== 'codex' || session.codexModeSelected) && prepared.instructions,
      files.instructions,
    ].filter(Boolean).join('\n\n');
    const spoken = prepared.kind === 'auto-reply' && !linked && mode.id !== 'plain' &&
      canSpeakAnswers() && wantsSuggestions(text || prepared.label);
    const instructions = withHints(base, preferences, suggestions, brief && !linked, spoken);
    const effort = brief ? reduced : smart ? parts.providers.smartEffort(model, selected) : selected;
    return { suggestions, available, brief, base, instructions, effort: effort || undefined, smart, fileOptions: files.options };
  }

  function startTiming() {
    return { start: performance.now(), wall: Date.now(), paused: 0 };
  }

  async function waitForUser(timing, pending) {
    const start = performance.now();
    try { return await pending; }
    finally { timing.paused += performance.now() - start; }
  }

  async function resolveCodexConflict(session, timing, staleSources) {
    const { ui } = parts.presentation;
    const { response } = await waitForUser(timing, dialog.showMessageBox(parts.windows.dialogParent(), {
      type: 'warning',
      message: ui('This Codex chat is open in another client.'),
      detail: ui('Close the chat in the other client and retry, or send this message to a copy of the saved history. Artёmio will use the copy for future messages. The original chat will stay unchanged.'),
      buttons: [ui('Retry in original chat'), ui('Continue in a copy'), ui('Cancel')],
      defaultId: 0, cancelId: 2,
    }));
    if (lifecycleState.quitting || session !== parts.sessions.active() || !providersState.connected || staleSources()) return;
    if (response === 0) return 'retry';
    if (response === 1) return 'fork';
  }

  function measureSpeech(timing, session, prepared, entry, transcriptAt) {
    const included = new Set(entry ? [entry] : prepared.transcriptKeys);
    if (!included.size) return;
    const last = session.transcript.findLast(line => included.has(transcriptKey(line)));
    if (!Number.isFinite(last?.speechEndedAt)) return;
    const lag = timing.wall - last.speechEndedAt * 1000;
    // Do not attribute a historical utterance or a clock adjustment to this response.
    if (lag >= -(performance.now() - timing.start) && lag <= 120000) {
      timing.speechLag = lag;
      const transcript = transcriptAt - last.speechEndedAt * 1000;
      if (transcript >= 0 && transcript <= lag) timing.transcriptMs = Math.round(transcript);
    }
  }

  function elapsed(timing) {
    return Math.max(0, Math.round(performance.now() - timing.start - timing.paused));
  }

  function finishTiming({ timing, firstMs }) {
    const totalMs = elapsed(timing);
    const result = { totalMs, ...(firstMs !== undefined && { firstMs }) };
    if (Number.isFinite(timing.preparationMs)) result.preparationMs = timing.preparationMs;
    if (Number.isFinite(timing.transcriptMs)) result.transcriptMs = timing.transcriptMs;
    if (timing.codex?.dispatched !== undefined) result.codex = { ...timing.codex };
    if (result.codex && timing.profile) result.profile = timing.profile;
    if (timing.wait) result.wait = timing.wait;
    if (timing.voice) result.voice = timing.voice;
    if (paintTarget?.timing === timing && paintTarget.firstPaintMs !== undefined) result.firstPaintMs = paintTarget.firstPaintMs;
    if (timing.paused) result.reviewMs = Math.round(timing.paused);
    if (timing.speechLag !== undefined) {
      result.speechTotalMs = Math.max(0, Math.round(timing.speechLag + totalMs));
      if (firstMs !== undefined) result.speechFirstMs = Math.max(0, Math.round(timing.speechLag + firstMs));
    }
    return result;
  }

  // Acknowledge only live frames. Opening an old chat must never inflate the timing.
  function pendingPaint() {
    const target = paintTarget;
    if (!target) return;
    const answer = parts.sessions.active()?.messages[target.index];
    if (!answer || answer !== target.ref.deref() || selectedAnswer(answer) !== answer || !answer.text?.trim()) return;
    const complete = answer.state === 'completed';
    if ((!complete && answer.state !== 'working') || target.sentFrame === answer.state) return;
    target.sentFrame = answer.state;
    const visible = windowsState.win.isVisible() && !parts.panelLayout.state.compact;
    if (!visible) return;
    if (complete) target.sentComplete = true;
    else target.sentFirst = true;
    return { id:target.id, index:target.index, complete };
  }

  function acknowledgePaint({id, complete} = {}) {
    const target = paintTarget;
    if (!target || target.id !== id || typeof complete !== 'boolean' ||
        !(complete ? target.sentComplete : target.sentFirst) || !windowsState.win.isVisible() || parts.panelLayout.state.compact) return false;
    const { timing } = target;
    const answer = parts.sessions.active()?.messages[target.index];
    if (!answer || answer !== target.ref.deref() || selectedAnswer(answer) !== answer) return false;
    const data = answer.responseTiming;
    const sinceStart = elapsed(timing);
    if (complete && (!data || sinceStart - data.totalMs > 5000)) return false;
    if (!complete) target.sentFirst = false;
    if (target.firstPaintMs === undefined && sinceStart - target.firstMs <= 5000) target.firstPaintMs = sinceStart;
    if (!data) return true;
    if (target.firstPaintMs !== undefined) data.firstPaintMs = target.firstPaintMs;
    if (complete) {
      data.fullPaintMs = sinceStart;
      paintTarget = undefined;
    }
    parts.persistence.save();
    parts.presentation.update();
    return true;
  }

  function checkConnection(session) {
    const linkedProvider = linkedChatProvider(session);
    const { selectedProvider, connected } = providersState;
    if (linkedProvider && selectedProvider !== linkedProvider) {
      throw new UiError('Select {provider} to continue this chat.', { provider: parts.providers.providerLabel(linkedProvider) });
    }
    if (!connected) throw new UiError('Connect to {provider} first.', { provider: parts.providers.providerLabel(selectedProvider) });
    const home = parts.providers.connectedProfileHome();
    const boundHome = parts.providers.pinnedProfileHome(selectedProvider, session);
    if (linkedProvider && home && boundHome && home !== boundHome) {
      throw new UiError('Reconnect to the {provider} profile for this chat.', { provider: parts.providers.providerLabel(linkedProvider) });
    }
    return { linkedProvider, home, boundHome };
  }

  async function ask(input = {}, transcribedImages = [], options = {}) {
    const timing = options.timing || startTiming();
    const { automatic = false, keepView = false, autoReply, retryTarget, fulfill = false, transcriptOnly = false } = options;
    const request = typeof input === 'string' ? { text: input } : input || {};
    const s = parts.sessions.active();
    const previous = request.retry ? retryForSession(s, retryTarget, {
      provider: providersState.selectedProvider,
      clarification: fulfill ? parts.settings.sharedPrompts().fulfillInstructions : undefined,
    }) : {};
    if (!previous) return false;
    const { retry, retryIndex = -1, inlineImage } = previous;
    const kind = answerKind(retry, request);
    // Older histories can still contain explicit retries of notes sent as chat turns.
    const notesOnly = kind === 'notes' && !retry;
    const chatTurn = !transcriptOnly && !notesOnly;
    const { linkedProvider, home, boundHome } = checkConnection(s);
    const direct = isDirectProvider(providersState.selectedProvider);
    const antigravity = providersState.selectedProvider === 'antigravity';
    if(answersState.busy || answersState.requesting || attachmentsState.capturing) throw new Error('Stop the current answer before sending. If a capture is in progress, wait for it to finish.');
    recordingState.audio.stopVoice?.();
    requestingNotes = notesOnly;
    answersState.requesting=true;presentationState.problem='';parts.presentation.update();
    let restoredImage, target;
    try {
      const refresh = parts.providers.refreshStaleCodexModels();
      if (refresh) await refresh;
      const selection = parts.providers.answerSettings(s);
      const model = selectedModel(selection, s);
      const acceptsImages = supportsImages(model);
      const mode = parts.settings.currentMode();
      const access = pendingKnowledge = knowledgeAccess(s, mode);
      const manual = !retry && !automatic && chatTurn && !autoReply && kind === 'assist' && !request.screenText && !request.fromAnswer;
      const personal = manual && mode.id !== 'plain' && !s.incognito;
      const learn = personal ? parts.materials.prepareMemory(s, request.text) : undefined;
      const webhookEvent = !retry && kind === 'quick-reply' ? quickReplyEvent(mode, settingsState.preferences, request)
        : !retry && kind === 'recap' ? 'summary.created' : undefined;
      const saveMeeting = notesOnly || webhookEvent === 'action_items.created'
        ? parts.materials.prepareMeetingSave(s, !notesOnly) : undefined;
      const requestPreferences = (direct || antigravity || linkedProvider) && settingsState.preferences.smart ? copyRecord(settingsState.preferences, { smart: false }) : settingsState.preferences;
      let transcriptEntry;
      let transcriptGroup, moment;
      if (!retry) {
        if(recordingState.audioBusy) throw new Error('Audio is starting. Wait for the Listening indicator.');
        // ASR may insert an older utterance while flushing. Resolve the selection before waiting.
        ({ transcriptEntry, transcriptGroup } = selectSessionEntry(s, request));
        if(kind !== 'auto-reply' && (recordingState.listening || parts.recording.pendingAudio())) {presentationState.status=['Finishing the transcript…'];parts.presentation.update();await recordingState.audio.flush();}
        if (!options.detached && !request.fromAnswer && acceptsImages && !parts.attachments.imagesForRequest(request, s).length) {
          moment = await parts.screenContext.choose({ session:s, request, kind, transcriptEntry,
            autoReplyEnd:autoReply?.end, submittedAt:timing.wall / 1000 });
        }
        const includeCurrent = settingsState.preferences.screenUse && !parts.screenContext.enabled();
        if (!options.detached && needsScreen(kind, request, s, includeCurrent, acceptsImages)) {
          await parts.attachments.captureScreen(true);
        }
      }
      if (inlineImage) {
        restoredImage = await parts.attachments.restoreMessageImage(inlineImage, s);
        retry.images = [restoredImage];
      }
      const documents = !options.detached && manual && s.attachments?.some(file => file.kind === 'document')
        ? await parts.attachments.reviewDocuments(s) : undefined;
      if (documents === false) return false;
      const preparation = {
        session: { ...s, transcript:s.transcript.slice(), attachments:options.detached ? [] : documents?.attachments || s.attachments?.slice() },
        request, kind, mode, modeDefaultName: parts.settings.modeDefaultName(mode), preferences: requestPreferences,
        context: mode.id === 'plain' ? [] : parts.materials.answerContext(s), linkedProvider, retry,
        transcriptEntry, transcriptGroup, quickReplies: attachmentsState.quickReplyAttachments, transcribedImages, autoReplyEnd: autoReply?.end,
      };
      let prepared = prepareSessionRequest(preparation);
      if (!acceptsImages && prepared.images.some(image => !image.hasOcrText)) throw new Error(direct
        ? 'Choose a model that accepts images or send the question without the image.' : 'Select a model that accepts images.');
      if (chatTurn && !linkedProvider && home && boundHome && home !== boundHome) {
        delete s.providerState?.[providersState.selectedProvider];
        if (providersState.selectedProvider === 'codex') s.threadId = null;
      }
      const { suggestions, available, brief, base, instructions, effort, smart, fileOptions } = await replySettings({
        session: s, selection, model, prepared, text: request.text, preferences: requestPreferences,
        briefOnce: options.briefOnce, mode, codeTask: options.codeTask, fulfill, mcp: options.mcp,
      });
      const windowText = personal && !options.detached ? await parts.screenContext.readWindow({ session:s, kind, request }) : undefined;
      const review = requestPreferences.previewRequests || !!windowText || !!documents?.updated;
      const refine = access.refinement && !automatic && !brief && !review
        ? async (text, instructions, signal) => {
          if (!access.authorized() || !settingsState.preferences.knowledgeAgent || settingsState.preferences.previewRequests ||
              access.refinement.signal.aborted) return;
          presentationState.status = ['Refining the search query with {provider}…', {provider:parts.providers.providerLabel(providersState.selectedProvider)}];
          parts.presentation.update();
          const effort = model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === 'low') ? 'low' : undefined;
          try {
            const combined = AbortSignal.any([signal, access.refinement.signal]);
            const output = await providersState.codex.refineKnowledgeQuery({
              text, instructions, model:selection.selectedModel || undefined, effort, signal: combined, incognito: s.incognito,
            });
            if (!combined.aborted && access.authorized() && settingsState.preferences.knowledgeAgent) return output;
          } finally { presentationState.status = null; parts.presentation.update(); }
        }
        : undefined;
      // Only a question typed by the user can explicitly select a vault note.
      access.noteLinks = (manual || !!retry) && hasTypedMessage(prepared);
      // Live replies use the keyword index without waiting for embeddings or a second model call.
      const matches = access.authorized()
        ? await retrieveKnowledge(parts.materials.knowledgeBase, autoReply || brief ? null : materialsState.semanticIndex,
          prepared.knowledgeQuery, refine, access.profileId, access)
        : [];
      const simple = !retry && !linkedProvider && !options.codeTask && !options.mcp && !fulfill && !smart &&
        !moment && !windowText && !prepared.images.length && !prepared.context.attachedDocuments?.length &&
        !prepared.context.screenTranscription && !prepared.context.files?.length &&
        !fileOptions?.projectFolders?.length && requestPreferences.replyPace === 'auto' && brief &&
        ((kind === 'assist' && !prepared.context.transcriptCount && !request.fromAnswer && !prepared.transcriptEntry) ||
          (kind === 'auto-reply' && autoReply?.entryCount === 1 && prepared.transcriptLabel?.lines?.length === 1)) &&
        simpleDefinition(prepared.knowledgeQuery || '');
      // Only shorten ordinary ranked results for standalone definitions. An
      // explicit note link or a comparison retains its complete evidence.
      const excerpts = !access.authorized() ? [] : simple ? matches.slice(0, 2) : matches;
      const requestSession = chatTurn ? s : { messages: [], incognito: s.incognito };
      // Capture the transient input once, outside reusable prompts and history.
      if (moment && !parts.screenContext.current(moment)) return false;
      if (windowText && !parts.screenContext.windowCurrent(windowText)) return false;
      const extra = { text:windowText?.prompt || '', images:[] };
      if (saveMeeting) extra.text += '\n\n' + prompt('system/obsidian-tasks');
      let mcp;
      if (options.mcp) {
        if (s.incognito || parts.live.liveStatus() || typeof request.text !== 'string') return false;
        presentationState.status = ['Using MCP…'];
        mcp = await parts.mcp.execute({
          session: s, selection: options.mcp, question: request.text,
          model: selection.selectedModel || s.codexTarget?.model, preview,
        });
        presentationState.status = null;
        if (!mcp || !mcp.current()) return false;
        extra.text += mcp.text;
      }
      const previewImages = moment ? parts.screenContext.attach(moment, extra, review) : prepared.images;
      const projectFolders = fileOptions?.projectFolders;
      const provider = providersState.selectedProvider;
      const previousLimit = smallerWindows.get(s);
      const instructionTokens = autoReply?.preflight?.get(instructions);
      const budgetFor = (routed, model) => ({
        ...providersState.codex.contextBudget({ ...routed, projectFolders, instructions, model }),
        instructionTokens,
      });
      const fit = fitContext({
        session:requestSession, provider, prepared, instructions, extra,
        routeOptions:{ acceptsImages, excerpts, codePrompt:codeLanguagePrompt(s.codeLanguage) },
        limit:previousLimit?.provider === provider && previousLimit.model === selection.selectedModel ? previousLimit.limit : undefined,
        budgetFor:routed => budgetFor(routed, selection.selectedModel || s.codexTarget?.model),
        refitSpeech:retry ? undefined : leadInTokens => prepareSessionRequest({ ...preparation, leadInTokens }),
      });
      const { routed, context:requestContext, estimate } = fit;
      let answerModel = selection.selectedModel;
      let answerEffort = effort;
      const quick = simple && !estimate.exceeds && fit.replayTokens === undefined &&
        !routed.images.length && !routed.history?.length && quickModel(providersState, selection);
      if (quick) {
        const budget = budgetFor(routed, quick.model);
        const observed = previousLimit?.provider === provider && previousLimit.model === quick.model;
        const window = Math.min(budget.window || 8192, observed ? previousLimit.limit : Infinity);
        if (estimate.inputTokens + Math.max(1024, estimate.reserve) <= window) {
          answerModel = quick.model;
          answerEffort = quick.supportedReasoningEfforts?.length
            ? briefEffort(quick.supportedReasoningEfforts, normalizeEffort(quick, effort)) : undefined;
        }
      }
      prepared = fit.prepared;
      if (notesOnly) routed.ephemeral = true;
      if (projectFolders?.length) requestContext.projectFolders = projectFolders;
      else delete requestContext.projectFolders;
      if (estimate.exceeds) await waitForUser(timing, warnAboutContext(estimate, automatic));
      const hasSources = !!requestContext.knowledgeSources?.length;
      const staleSources = () => (mcp && !mcp.current()) || (hasSources && (!access.authorized() || access.current?.() === false)) ||
        (windowText && !parts.screenContext.windowCurrent(windowText));
      if (staleSources()) return false;
      if (!retry && chatTurn && !['recap', 'email'].includes(kind)) {
        measureSpeech(timing, s, prepared, autoReply?.end, autoReply?.turn?.transcriptAt);
      }
      const outgoing = { ...routed, ...fileOptions, model: answerModel || undefined,
        serviceTier: selection.selectedServiceTier, effort: answerEffort, smart, instructions };
      if (provider === 'anthropic' && !estimate.assumed && !estimate.exceeds) {
        outgoing.maxTokens = Math.min(4096, estimate.window - estimate.inputTokens);
      }
      access.reviewing = review && hasSources;
      if (review && (!await waitForUser(timing, preview.confirm(outgoing, previewImages, !!moment || !!windowText,
        windowText?.notice, requestContext)) || staleSources())) {
        if (autoReply) followups.consumeAutomaticReply(autoReply);
        return false;
      }
      if (moment && !parts.screenContext.current(moment, { reviewed: review })) return false;
      if (autoReply && !followups.consumeAutomaticReply(autoReply)) return;
      pendingKnowledge = undefined;
      if (linkedProvider === 'codex' && chatTurn && !automatic) {
        outgoing.onThreadConflict = () => resolveCodexConflict(s, timing, staleSources);
      }
      if (fit.replayTokens !== undefined && !direct && !s.incognito) {
        resetThread(s, provider);
        routeState(s, provider).replay = { through:prepared.historyEnd, tokens:fit.replayTokens };
      }
      const answerEntry = prepared.transcriptEntry ?? autoReply?.end ?? s.messages[retryIndex]?.transcriptEntry;
      const answer = { role: 'assistant', text: '', state: 'working', kind, provider: providersState.selectedProvider,
        model: answerModel || undefined, ...(answerEntry ? { transcriptEntry: answerEntry } : {}) };
      if (autoReply?.question) {
        answer.detectedQuestion = autoReply.question;
        answer.questionConfidence = autoReply.confidence;
      }
      answersState.busy=true;
      if (!transcriptOnly && !keepView && (!automatic || windowsState.win.isVisible())) {
        parts.panelLayout.setCompact(false);
        if (!automatic) parts.windows.showWindow();
        if (!automatic && notesOnly) windowsState.win.webContents.send('navigate', 'notes');
        else if (!automatic && answerEntry) windowsState.win.webContents.send('navigate', { transcriptEntry: answerEntry });
        else if (!automatic || !answerEntry) windowsState.win.webContents.send('navigate', 'chat');
      }
      let messages = s.messages;
      if (notesOnly) {
        // Keep streamed text private until a successful completion replaces the saved notes.
        messages = [answer];
      } else if (transcriptOnly) {
        messages = s.transcriptReplies ||= [];
        const previousIndex = messages.findIndex(reply => reply.transcriptEntry === answerEntry);
        if (previousIndex >= 0) {
          carryAnswerVersions(messages[previousIndex], answer);
          messages.splice(previousIndex, 1);
        }
        messages.push(answer);
      } else {
        if (home) routeState(s, providersState.selectedProvider).home = home;
        s.modeId=settingsState.modeId;
        if (direct) s.apiSelection = { provider: providersState.selectedProvider, model: selection.selectedModel };
        if (antigravity) s.answerProvider = 'antigravity';
        if(!linkedProvider && !messages.length && s.title==='New conversation') {
          s.title=prepared.label.slice(0,65);
          s.titleKey=prepared.labelKey;
          s.titleFromTranscript=!!prepared.transcriptLabel;
        }
        if (retryIndex >= 0) {
          invalidateCode(selectedAnswer(messages[retryIndex]));
          const question = messages[retryIndex - 1];
          carryAnswerVersions(messages[retryIndex], answer, question, requestContext);
          messages[retryIndex] = answer;
          if (!fulfill && question?.role === 'user' && !question.transcriptQuote) {
            question.context = requestContext;
            if (restoredImage) question.images = prepared.images;
          }
        } else {
          // Store only the text actually submitted, never a document path or the
          // complete prompt (which can include unrelated context and permissions).
          const sentDocuments = !s.incognito && parts.sync?.includeAttachments?.() && prepared.documentIds?.length
            ? preparation.session.attachments.filter(file => prepared.documentIds.includes(file.id))
              .map(({ name, text }) => ({ name, text })) : [];
          messages.push({role:'user',text:prepared.label,labelKey:prepared.labelKey,transcriptLabel:prepared.transcriptLabel,
            ...(sentDocuments.length && { sentDocuments }), images:prepared.images,context:moment ? { ...requestContext, screen:true } : requestContext,
            prompt:prepared.prompt,knowledgeQuery:prepared.knowledgeQuery}, answer);
        }
        // A one-off clarification must not replace the input used by ordinary retries.
        if (!fulfill) s.lastPreparedRequest = prepared;
      }
      if (moment) parts.screenContext.show(moment, answer);
      const index = retryIndex >= 0 ? retryIndex : messages.length - 1;
      paintTarget = undefined;
      target = activeAnswer = { messages, index, chatTurn, codeTask: options.codeTask, suggestions, brief, timing, learn, started: performance.now(),
        session:s, provider, model:answerModel, estimate, hadThread:!!routed.threadId,
        replayed:!!routed.history?.length || fit.replayTokens !== undefined || prepared.historyEnd > 0,
        webhookEvent, saveMeeting,
        notesRequest: kind === 'notes' ? prepared : undefined,
        canRestart: !options.codeTask && !mcp && available && !brief && chatTurn && conversational(kind) };
      target.completeStream = parts.presentation.startStream(answer, index, chatTurn ? 'messages' : 'transcriptReplies');
      if (canSpeakAnswers() && !['notes', 'recap', 'email'].includes(kind)) {
        target.voice = createSentenceStream(text => {
          const audio = recordingState.audio;
          if (!canSpeakAnswers() || audio.computerSpeaking || audio.microphoneSpeaking) return;
          if (!audio.enqueueVoice) return speakAnswer(text);
          const first = !timing.voice;
          timing.voice ??= { queued: elapsed(timing) };
          if (answer.responseTiming) answer.responseTiming.voice = timing.voice;
          audio.enqueueVoice(text, settingsState.preferences.voiceOutput, responseLanguage(settingsState.preferences), first ? () => {
            timing.voice.started = elapsed(timing);
            if (answer.responseTiming && s === parts.sessions.active()) {
              parts.presentation.update();
              if (!s.incognito) parts.persistence.save();
            }
          } : undefined);
        }, settingsState.preferences.speakFirstTwo ? 2 : Infinity, kind === 'auto-reply');
      }
      parts.presentation.update();
      if (!s.incognito && !notesOnly) void parts.persistence.flush();
      try {
        timing.preparationMs = elapsed(timing);
        if (provider === 'codex') timing.profile = {
          mode: mode.id, inputTokens: estimate.inputTokens, effort: answerEffort, smart: !!smart,
          brief, sources: requestContext.knowledgeSources?.length || 0, mcp: !!mcp, project: !!projectFolders?.length,
          tier: selection.selectedServiceTier, spoken: !!target.voice,
          quick: answerModel !== selection.selectedModel, warmed: instructionTokens !== undefined && !fit.budget.instructionsIncluded,
        };
        if (autoReply?.wait) timing.wait = autoReply.wait;
        const result = await providersState.codex.ask(outgoing, provider === 'codex' ? {
          base: linkedProvider ? undefined : base,
          mark(stage) {
            timing.codex ??= {};
            timing.codex[stage] ??= elapsed(timing) - timing.preparationMs;
          },
        } : undefined);
        if (target.rejected || (result?.interrupted && !target.restartReady)) return false;
        if (!result?.interrupted && chatTurn && !direct && !s.incognito) recordDelivery(s, result, index);
        if (!result?.interrupted && chatTurn && !prepared.fromHistory) {
          const transcribed = consumeAttachments(s, prepared, activeAnswer === target ? target : undefined);
          for (const image of transcribed) await parts.attachments.deleteUnusedImage(image);
        }
      } catch(e) {
        answersState.busy = false;
        const error = answerError(e);
        rejectDelivery(target, e);
        if (activeAnswer === target) {
          stopAnswerVoice();
          activeAnswer = undefined;
        }
        target.completeStream?.('failed');
        finishAnswer(messages, index, 'failed', error);
        throw withNotice(e, error);
      }
    } finally {
      pendingKnowledge = undefined;
      if (restoredImage) await parts.attachments.deleteUnusedImage(restoredImage);
      requestingNotes = false;
      answersState.requesting=false;presentationState.status=null;parts.presentation.update();parts.persistence.save();
      if (!target?.restartReady) followups.sendPendingNotes();
    }
    if (target?.restartReady) return restartBriefly(target);
  }

  async function restartBriefly(target) {
    if (lifecycleState.quitting || parts.sessions.active()?.messages !== target.messages) return false;
    return ask({ retry: true }, [], { retryTarget: target.index, keepView: true, briefOnce: true });
  }

  function canRestartBriefly() {
    return !!activeAnswer?.canRestart && !activeAnswer.restartRequested && activeAnswer.firstTextMs === undefined &&
      !attachmentsState.capturing && !lifecycleState.quitting;
  }

  function briefRestartAction() {
    if (!canRestartBriefly()) return;
    const target = activeAnswer;
    // A native menu can stay open across a delta, completion or even a change of chat.
    return async () => {
      if (target !== activeAnswer || !canRestartBriefly()) return;
      target.restartRequested = true;
      parts.presentation.update();
      try { await providersState.codex.interrupt(); }
      catch (error) {
        target.restartRequested = false;
        parts.presentation.report(error);
      }
    };
  }

  function answerFailure(provider = providersState.selectedProvider) {
    return textMessage('{provider} could not complete this answer.', { provider: parts.providers.providerLabel(provider) });
  }

  function answerError(error, provider) {
    return isContextOverflow(typeof error === 'string' ? { message: error } : error)
      ? textMessage('The selected model ran out of context space. Shorten the message, untick some materials or choose a model with a larger context window.')
      : errorNotice(error, answerFailure(provider));
  }

  async function warnAboutContext({ inputTokens, reserve, window, assumed }, automatic) {
    const heading = textMessage('This request may exceed the model’s context window.');
    const size = textMessage(assumed
      ? 'Estimated input: {input} tokens. Planning limit: {window} tokens with {reserve} reserved for the reply. The actual limit may differ.'
      : 'Estimated input: {input} tokens. Available window: {window} tokens, including {reserve} reserved for the reply.', {
      input: inputTokens, window, reserve,
    });
    const advice = textMessage(contextAdvice);
    if (!automatic) {
      const { response } = await dialog.showMessageBox(parts.windows.dialogParent(), {
        type: 'warning', message: parts.presentation.showMessage(heading), detail: [size, advice].map(parts.presentation.showMessage).join('\n\n'), buttons: [parts.presentation.ui('Go back'), parts.presentation.ui('Send anyway')], defaultId: 0, cancelId: 0,
      });
      if (response === 1) return;
    }
    throw new UiError('{heading} {size} {advice}', { heading, size, advice });
  }

  const shouldTranscribe = request => settingsState.preferences.transcribeMode && !request?.retry && !request?.screenText
    && ['assist','quick-reply'].includes(request?.kind || 'assist') && parts.attachments.imagesForRequest(request,parts.sessions.active()).length>0;

  function screenResult(result) {
    switch (result.status) {
      case 'completed': {
        const content = result.text.trim();
        if (content) return content;
        throw new Error('No text was found in the screenshot.');
      }
      case 'interrupted':
        throw new Error('Screen transcription stopped before completion.');
      default: {
        const provider = parts.providers.providerLabel(providersState.selectedProvider);
        const notice = errorNotice(result.error, textMessage('{provider} could not transcribe the screen.', { provider }));
        throw new UiError(notice.key, notice.values);
      }
    }
  }

  async function readScreenshots(images, model, selection, timing) {
    const outgoing = {
      ...(parts.sessions.active().incognito && { ephemeral: true, incognito: true }),
      threadId: null, text: prompt('actions/read-screen'), images: images.map(imageInput),
      model: model?.model || selection.selectedModel, serviceTier: selection.selectedServiceTier,
      effort: model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === 'low') ? 'low' : selection.selectedEffort,
      smart: false, instructions: parts.settings.sharedPrompts().transcribeInstructions,
    };
    if (settingsState.preferences.previewRequests && !await waitForUser(timing, preview.confirm(outgoing, images))) return false;
    const pending = Promise.withResolvers();
    answersState.transcription = { text: '', resolve: pending.resolve };
    answersState.busy = true;
    presentationState.status = ['Transcribing screenshots…'];
    parts.presentation.update();
    try {
      await providersState.codex.ask(outgoing);
    } catch (error) {
      answersState.transcription = null;
      answersState.busy = false;
      throw error;
    }
    const result = await pending.promise;
    if (result.status === 'completed') {
      const response = { text: result.text, provider: providersState.selectedProvider, model: outgoing.model,
        completedAt: Date.now() / 1000 };
      recordUsage(response, result.usage, () => estimateInputTokens(outgoing), false);
    }
    return screenResult(result);
  }

  async function transcribeAndSend(request, mcp) {
    const timing = startTiming();
    if (!providersState.connected) {
      const provider = parts.providers.providerLabel(providersState.selectedProvider);
      throw new UiError('Connect to {provider} first.', { provider });
    }
    if (answersState.busy || answersState.requesting || attachmentsState.capturing || recordingState.audioBusy) {
      throw new Error('Stop the current answer or let screen capture finish before transcribing.');
    }
    const session = parts.sessions.active();
    answersState.requesting = true;
    presentationState.problem = '';
    parts.presentation.update();
    let images, screenText;
    try {
      const refresh = parts.providers.refreshStaleCodexModels();
      if (refresh) await refresh;
      const selection = parts.providers.answerSettings(session);
      const model = selectedModel(selection, session);
      if (!supportsImages(model)) throw new Error('Select a model that accepts images.');
      images = parts.attachments.imagesForRequest(request, session);
      screenText = await readScreenshots(images, model, selection, timing);
      if (screenText === false) return false;
    } finally {
      answersState.requesting = false;
      presentationState.status = null;
      parts.presentation.update();
      parts.persistence.save();
    }
    return ask({ ...request, screenText }, images, { timing, mcp });
  }

  function closeAnswerWork() {
    cancelRunCode();
    cancelKnowledgeRefinement();
    preview.cancel();
    activeAnswer?.notesRepair?.abort();
    answersState.codeGeneration?.abort();
    speechGeneration?.abort();
    followups.clearAutoReply();
  }

  const canSpeakAnswers = () => macOS && settingsState.preferences.speakAnswers && recordingState.audio && !parts.live.liveStatus() && !lifecycleState.quitting;

  function stopAnswerVoice() {
    if (activeAnswer) activeAnswer.voice = undefined;
    recordingState.audio?.stopVoice?.();
  }

  function speakAnswer(text) {
    recordingState.audio.playVoice(text, settingsState.preferences.voiceOutput, responseLanguage(settingsState.preferences));
  }

  function replayAnswer(target) {
    if (!canSpeakAnswers()) return;
    const session = parts.sessions.active();
    if (!session) return;
    let text;
    if (target === undefined) {
      for (let index = session.messages.length - 1; index >= 0; index--) {
        text = answerSpeechText(selectedAnswer(session.messages[index]));
        if (text) break;
      }
    } else {
      if (target?.sessionId !== session.id || !Number.isInteger(target.index)) return;
      text = answerSpeechText(selectedAnswer(session.messages[target.index]));
    }
    if (!text) return;
    if (recordingState.audio.computerSpeaking) throw new UiError('Wait for a pause in computer audio to replay the answer.');
    if (settingsState.preferences.speakFirstTwo) {
      const first = [];
      createSentenceStream(sentence => first.push(sentence), 2)(text, true);
      text = first.join(' ');
    }
    if (text) speakAnswer(text);
  }

  function quickReplyPrompt(index) {
    if (!Number.isInteger(index) || !QUICK_REPLY_PROMPTS[index]) throw new Error('Quick reply not found.');
    return modeActions(parts.settings.currentMode(), settingsState.preferences)[index].prompt;
  }

  function runQuickReply(index) {
    return parts.actions.action('ask',{kind:'quick-reply', quickReplyIndex:index, text:quickReplyPrompt(index)});
  }

  function codeLanguagePrompt(language) {
    if (!language) return '';
    const { codeLanguageName } = require('../renderer/panel/code-highlighting.mjs');
    const name = codeLanguageName(language);
    if (!name) return '';
    return prompt('system/code-language', 'en', { name, language }) + '\n\n';
  }

  function finishedMessage(sessionId, messageIndex) {
    const session = parts.sessions.active();
    if (session?.id !== sessionId || !Number.isSafeInteger(messageIndex)) return;
    const message = session?.messages[messageIndex];
    if (message?.role === 'assistant' && message.state !== 'working') return message;
  }

  function codeMessage(sessionId, messageIndex) {
    return selectedAnswer(finishedMessage(sessionId, messageIndex));
  }

  function codeFence(text, index) {
    const blocks = [];
    marked.walkTokens(marked.lexer(text), token => { if (token.type === 'code') blocks.push(token); });
    return blocks[index];
  }

  let execution;

  function startExecution(...blocks) {
    const controller = new AbortController();
    execution = { controller, blocks };
    return controller;
  }

  function cancelRunCode() {
    execution?.controller.abort();
  }

  function invalidateCode(message, fenceIndex) {
    if (execution?.blocks.some(block => block.message === message &&
        (fenceIndex === undefined || block.fenceIndex === fenceIndex))) cancelRunCode();
  }

  function verifiedBlock(payload) {
    const { sessionId, messageIndex, fenceIndex, version, language, code } = payload || {};
    const message = codeMessage(sessionId, messageIndex);
    if (execution || lifecycleState.quitting || !message?.text || (message.state && message.state !== 'completed') ||
        !Number.isSafeInteger(fenceIndex) || fenceIndex < 0) return false;
    const block = codeFence(message.text, fenceIndex);
    const history = message.codeVersions?.[fenceIndex];
    if (!block || (history?.selected || 0) !== version) return false;
    const selected = version ? history.versions[version - 1] : undefined;
    const source = selected?.code ?? block.text;
    const { resolveCodeLanguage, codeLanguageId } = require('../renderer/panel/code-highlighting.mjs');
    const actual = selected?.language ?? codeLanguageId(resolveCodeLanguage(source, block.lang, block.codeBlockStyle));
    if (language !== actual || code !== source.replace(/\n$/, '')) return false;
    return { message, source, actual };
  }

  async function executeBlock(payload) {
    const verified = verifiedBlock(payload);
    if (!verified) return false;
    const { message, source, actual } = verified;
    const { sessionId, messageIndex, fenceIndex, version } = payload;
    const controller = startExecution({ message, fenceIndex });
    try {
      const result = await runCode(actual, source, controller.signal);
      if (message !== codeMessage(sessionId, messageIndex) || (message.codeVersions?.[fenceIndex]?.selected || 0) !== version) return false;
      return result;
    } finally {
      execution = undefined;
    }
  }

  async function startCodeTask(payload) {
    const verified = verifiedBlock(payload);
    if (!verified || !runnableLanguages.includes(verified.actual) || !['tests', 'optimize'].includes(payload.action) ||
        answersState.busy || answersState.requesting || parts.live?.liveStatus()) return false;
    const instruction = payload.action === 'tests'
      ? 'Write self-contained runnable tests for this code, including edge cases. Include the implementation and assertions in one code block.'
      : 'Optimize this code while preserving its behavior. Return the complete implementation and explain the time and space tradeoffs.';
    const text = parts.presentation.ui(instruction) + '\n' +
      parts.presentation.ui('Use one complete fenced block in the same language. Run offline without input or dependencies.') +
      '\n\n' + JSON.stringify({ language: verified.actual, code: verified.source }, null, 2);
    return ask({ kind: 'assist', fromAnswer: true, text }, [], { codeTask: { ...verified, payload } });
  }

  async function finishCodeTask(task, answer, index) {
    const { actual, payload, source, message } = task;
    const current = () => codeMessage(payload.sessionId, index) === answer &&
      codeMessage(payload.sessionId, payload.messageIndex) === message &&
      (message.codeVersions?.[payload.fenceIndex]?.selected || 0) === payload.version &&
      !answer.codeVersions?.[0]?.selected && !lifecycleState.quitting;
    if (!current()) return;
    const { codeLanguageId } = require('../renderer/panel/code-highlighting.mjs');
    const block = codeFence(answer.text, 0);
    const candidate = block && !codeFence(answer.text, 1) && generatedCode(block.raw, actual, codeLanguageId);
    const publish = result => {
      answersState.evaluations.set(answer, { action: payload.action, ...result });
      parts.presentation.update();
    };
    if (!candidate || execution || verifiedBlock(payload)?.source !== source) {
      publish({ status: 'not-run' });
      return;
    }
    const controller = startExecution({ message, fenceIndex: payload.fenceIndex }, { message: answer, fenceIndex: 0 });
    try {
      publish({ status: 'running' });
      const run = code => {
        if (!current() || controller.signal.aborted) return { status: 'cancelled' };
        return runCode(actual, code, controller.signal);
      };
      const result = await evaluateCode(run, payload.action, source, candidate, controller.signal);
      publish(current() && !controller.signal.aborted ? result : { status: 'cancelled' });
    } catch (error) {
      publish({ status: 'not-run' });
      if (current()) parts.presentation.report(error);
    } finally {
      execution = undefined;
    }
  }

  function generatedCode(output, language, codeLanguageId) {
    const tokens = marked.lexer(output.trim());
    const [block] = tokens;
    if (tokens.length !== 1 || block.type !== 'code' || !block.text.trim() || codeLanguageId(block.lang) !== language) return;
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(block.raw);
    const closing = block.raw.trimEnd().split('\n').at(-1).trimStart();
    if (opening && closing.startsWith(opening[1]) && [...closing].every(marker => marker === opening[1][0])) return block.text;
  }

  async function regenerateCode(payload) {
    const { sessionId, messageIndex, fenceIndex, language } = payload || {};
    const message = codeMessage(sessionId, messageIndex);
    if (!message?.text || !Number.isSafeInteger(fenceIndex) || fenceIndex < 0
        || !providersState.connected || providersState.connecting || answersState.busy || answersState.requesting || attachmentsState.capturing) return false;
    const block = codeFence(message.text, fenceIndex);
    if (!block?.text.trim() || block.lang?.trim().toLowerCase() === 'artemio-diagram') return false;
    const session = parts.sessions.active();
    const selection = parts.providers.answerSettings(session);
    const controller = new AbortController();
    const maxOutput = 100_000;
    answersState.codeGeneration = controller;
    answersState.requesting = true;
    parts.presentation.update();
    try {
      const { codeLanguageId, codeLanguageName, resolveCodeLanguage } = require('../renderer/panel/code-highlighting.mjs');
      const name = codeLanguageName(language);
      if (!name || codeLanguageId(language) !== language) return false;
      const sourceLanguage = resolveCodeLanguage(block.text, block.lang, block.codeBlockStyle);
      const outgoing = {
        baseInstructions: prompt('system/translate-code'),
        instructions: prompt('actions/translate-code', 'en', { name, language }),
        text: JSON.stringify({ language: codeLanguageName(sourceLanguage), code: block.text }),
        model: selection.selectedModel || session.codexTarget?.model || undefined,
        effort: selection.selectedEffort || undefined, maxOutput: maxOutput + 1,
      };
      if (settingsState.preferences.previewRequests && !await preview.confirm(outgoing)) return false;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
      const output = await providersState.codex.generateText({ ...outgoing, signal, incognito: session.incognito });
      if (signal.aborted || lifecycleState.quitting || codeMessage(sessionId, messageIndex) !== message
          || typeof output !== 'string' || output.length > maxOutput) return false;
      const code = generatedCode(output, language, codeLanguageId);
      if (!code) return false;
      const history = ((message.codeVersions ||= {})[fenceIndex] ||= { versions: [], selected: 0 });
      invalidateCode(message, fenceIndex);
      history.versions.push({ language, code });
      history.selected = history.versions.length;
      session.codeLanguage = language;
      parts.persistence.save();
      return true;
    } catch {
      return false;
    } finally {
      answersState.codeGeneration = undefined;
      answersState.requesting = false;
      parts.presentation.update();
    }
  }

  async function generateSpeech(payload) {
    const session = parts.sessions.active();
    if (!session || session.id !== payload?.sessionId || lifecycleState.quitting) return null;
    checkConnection(session);
    if (answersState.busy || answersState.requesting || providersState.connecting || attachmentsState.capturing || parts.live.liveStatus()) {
      throw new UiError('Wait for the current operation to finish.');
    }
    const selection = parts.providers.answerSettings(session);
    const { decks } = payload;
    if (decks !== undefined) {
      validateDecks(decks, payload.slides?.length);
      if (!supportsImages(selectedModel(selection, session))) throw new UiError('Select a model that accepts images.');
    }
    const request = {
      ...speechRequest(payload, settingsState.preferences, !!decks),
      model: selection.selectedModel || session.codexTarget?.model || undefined,
      effort: selection.selectedEffort || undefined,
    };
    const { selectedProvider, codex } = providersState;
    const current = () => !lifecycleState.quitting && session === parts.sessions.active() &&
      providersState.connected && providersState.selectedProvider === selectedProvider && codex === providersState.codex;
    const controller = speechGeneration = new AbortController();
    answersState.requesting = true;
    parts.presentation.update();
    async function write(images, offset) {
      if (!current() || controller.signal.aborted) return null;
      const outgoing = images ? visualSpeechRequest(request, images.map(imageInput), offset) : request;
      if (settingsState.preferences.previewRequests && !await preview.confirm(outgoing, images)) return null;
      if (!current() || controller.signal.aborted) return null;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
      const output = await codex.generateText({ ...outgoing, signal, incognito: session.incognito });
      signal.throwIfAborted();
      if (!current()) return null;
      return readSpeech(output, images?.length ?? payload.slides.length, parts.presentation.ui, offset);
    }
    try {
      if (!decks) return await write(undefined, 0);
      let text = '', offset = 0;
      for await (const images of parts.teleprompter.renderSlides(decks, controller.signal)) {
        const passage = await write(images, offset);
        if (!passage) return null;
        text += (text ? '\n\n' : '') + passage;
        if (text.length > 100_000) throw new UiError('Use a shorter excerpt of up to 100,000 characters.');
        offset += images.length;
      }
      return text;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      return null;
    } finally {
      speechGeneration = undefined;
      answersState.requesting = false;
      parts.presentation.update();
    }
  }

  function workingAnswer() {
    const answer = activeAnswer?.messages[activeAnswer.index];
    if (answer?.state === 'working') return answer;
  }

  const spellingFailure = {
    status: 'failed', error: textMessage('Could not correct mixed-script words in the notes. Please generate the notes again.'),
  };

  async function repairNoteWords(target, answer, checked) {
    if (lifecycleState.quitting) return { status: 'interrupted' };
    const controller = target.notesRepair = new AbortController();
    const session = parts.sessions.active();
    const request = {
      instructions: prompt('actions/repair-note-words'),
      text: JSON.stringify(wordContexts(checked.text, checked.words)),
      model: answer.model || session.codexTarget?.model, maxOutput: 2048,
    };
    try {
      if (settingsState.preferences.previewRequests && !await waitForUser(target.timing, preview.confirm(request))) {
        return { status: 'interrupted' };
      }
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
      signal.throwIfAborted();
      const output = await providersState.codex.generateText({ ...request, signal, incognito: session.incognito });
      signal.throwIfAborted();
      const corrected = replaceWords(checked.text, checked.words, output);
      if (corrected && parts.sessions.active() === session && activeAnswer === target) {
        answer.text = corrected;
        return { status: 'completed' };
      }
    } catch {
      if (controller.signal.aborted) return { status: 'interrupted' };
    }
    return spellingFailure;
  }

  function receiveText(content, complete) {
    if (activeAnswer?.notesRepair) return;
    const transcription = answersState.transcription;
    const target = transcription || workingAnswer();
    if (target) {
      const offset = target.text.length;
      if (!complete) target.text += content;
      else if (!target.text) target.text = content.text || '';
      if (!transcription && activeAnswer.firstTextMs === undefined && target.text.trim()) {
        activeAnswer.firstTextMs = performance.now() - activeAnswer.started;
        activeAnswer.firstMs = elapsed(activeAnswer.timing);
        if (activeAnswer.chatTurn) {
          paintTarget = { id:++nextPaintId, ref:new WeakRef(target), index:activeAnswer.index,
            timing:activeAnswer.timing, firstMs:activeAnswer.firstMs };
        }
      }
      if (!transcription && target.text.length > offset) {
        const list = activeAnswer.chatTurn ? 'messages' : 'transcriptReplies';
        if (activeAnswer.voice) activeAnswer.voice(target.text.slice(offset));
        parts.presentation.streamText(target, activeAnswer.index, list, offset);
      }
    }
    if (target && !transcription && !activeAnswer.notesRequest) parts.persistence.save();
  }

  function recordUsage(answer, reported, estimateInput, chatTurn) {
    if (typeof reported?.model === 'string' && reported.model.trim()) answer.model = reported.model;
    const usage = requestUsage(answer, reported, estimateInput);
    if (chatTurn) answer.usage = usage;
    else {
      // Notes, transcript explanations and screenshot transcriptions can be
      // replaced or discarded. Retain only the measurements with their chat.
      const { provider, model, completedAt } = answer;
      (parts.sessions.active().additionalUsage ||= []).push({ provider, model, completedAt, usage });
    }
  }

  function bindProviderEvents() {
    const client = providersState.codex;
    client.on('diagnostic', text => {
      if (parts.sessions.active()?.incognito) return;
      const log = path.join(dataDir, 'connection-diagnostic.log');
      void fs.writeFile(log, text, { mode: 0o600 }).catch(() => {});
    });
    client.on('cancelError', error => {
      if (activeAnswer) activeAnswer.restartRequested = false;
      parts.presentation.report(error);
    });
    client.on('notice', parts.presentation.report);
    client.on('modelsChanged', () => { void parts.providers.refreshCodexModels(true); });
    client.on('thread', (id, forkedFromId) => {
      if (answersState.transcription || activeAnswer?.chatTurn === false) return;
      const session = parts.sessions.active();
      if (session.incognito) return;
      if (forkedFromId && session.codexTarget?.id === forkedFromId) {
        const title = parts.presentation.ui('Copy of {title}', { title: session.title }).slice(0, 120);
        session.codexTarget = { ...session.codexTarget, id, title };
        session.title = title;
        parts.presentation.update();
      }
      updateThread(session, routeState(session, providersState.selectedProvider), id);
      parts.persistence.save();
    });
    client.on('model', model => {
      if (answersState.transcription) return;
      const answer = workingAnswer();
      if (!answer) return;
      answer.model = model;
      parts.presentation.update();
    });
    client.on('delta', text => receiveText(text, false));
    client.on('message', item => receiveText(item, true));
    client.on('completed', async turn => {
      if (['usageLimitExceeded', 'rateLimitExceeded', 'modelNotFound'].includes(turn?.error?.codexErrorInfo)) {
        void parts.providers.refreshCodexModels(true);
      }
      // Keep the notes private and the turn busy until the whole draft passes.
      const pending = activeAnswer;
      const reported = turn?.usage;
      if (pending?.notesRepair) return;
      if (turn?.status === 'completed' && pending?.notesRequest && !pending.notesRequest.fromHistory) {
        const answer = workingAnswer();
        const checked = checkNoteSpelling(answer.text, pending.notesRequest.notesSource);
        if (!checked) turn = spellingFailure;
        else if (!checked.words.length) answer.text = checked.text;
        else {
          turn = await repairNoteWords(pending, answer, checked);
          if (activeAnswer !== pending) return;
        }
      }
      answersState.busy = false;
      if (answersState.transcription) {
        const t = answersState.transcription;
        answersState.transcription = null;
        t.resolve({ status: turn?.status || 'failed', error: turn?.error, text: t.text, usage: reported });
        parts.presentation.update();
        return;
      }
      if (!activeAnswer) return;
      const target = activeAnswer;
      const { messages, index, chatTurn, notesRequest } = target;
      activeAnswer = undefined;
      const s = parts.sessions.active();
      const status = turn?.status || 'failed';
      const error = status === 'failed' || turn?.error ? answerError(turn?.error, messages[index]?.provider) : undefined;
      target.completeStream?.(status);
      const a = finishAnswer(messages, index, status, error);
      if (status === 'failed') rejectDelivery(target, turn?.error);
      else for (const image of target.delivery?.transcribed || []) {
        void parts.attachments.deleteUnusedImage(image).catch(parts.presentation.report);
      }
      const finishedAnswer = a?.state === 'completed';
      if (finishedAnswer) {
        if (chatTurn && target.suggestions) completeSuggestions(messages, index, settingsState.preferences.uiLocale);
        void target.learn?.().catch(parts.presentation.report);
        a.completedAt = Date.now() / 1000;
        a.responseTiming = finishTiming(target);
        recordUsage(a, reported, () => target.estimate.inputTokens, chatTurn);
      }
      if (a && conversational(a.kind) && chatTurn) {
        const slow = (target.firstTextMs ?? performance.now() - target.started) >= SLOW_START_MS;
        if (finishedAnswer || (status === 'interrupted' && slow)) {
          recentTurns.set(s, { at: a.completedAt ?? Date.now() / 1000, slow });
        }
      }
      if (status === 'interrupted' && target.restartRequested && !lifecycleState.quitting) {
        // Streaming API clients finish inside ask(). CLI clients may finish long after ask() returned.
        if (answersState.requesting) target.restartReady = true;
        else void restartBriefly(target).catch(parts.presentation.report);
        return;
      }
      if (finishedAnswer && !chatTurn) delete a.answerVersions;
      if (finishedAnswer && notesRequest && a.text.trim() && !notesRequest.fromHistory) {
        const coverage = notesRequest.notesTranscriptKeys;
        // A retried request from an older build may have no list of supplied fragments.
        if (coverage) s.notesTranscriptKeys = coverage;
        else delete s.notesTranscriptKeys;
        s.notes=a.text; s.notesAt=Date.now(); s.notesTiming=a.responseTiming;
        target.saveMeeting?.(a.text);
        parts.webhooks.publish(target.session, 'notes.created', a.text.replace(/[ \t]*\[\[T\d+\]\]/g, ''));
      } else if (finishedAnswer && target.webhookEvent) {
        target.saveMeeting?.(a.text);
        parts.webhooks.publish(target.session, target.webhookEvent, a.text);
      }
      if (finishedAnswer && target.codeTask) void finishCodeTask(target.codeTask, a, index).catch(parts.presentation.report);
      if (finishedAnswer) target.voice?.('', true);
      else if (target.voice) recordingState.audio?.stopVoice?.();
      if (status === 'failed') parts.presentation.report(error);
      parts.presentation.update();
      if (!s.incognito && !lifecycleState.quitting) void parts.persistence.flush();
      followups.sendPendingNotes();
    });
    client.on('disconnected', message => {
      stopAnswerVoice();
      preview.cancel();
      activeAnswer?.notesRepair?.abort();
      void parts.live.endLive();
      followups.clearPendingNotes();
      providersState.connected = false; presentationState.status = null; providersState.account = undefined; providersState.connectionAuth = '';
      providersState.codexConnection=undefined;
      providersState.connectedAntigravityHome=undefined;
      if (answersState.transcription) { const t = answersState.transcription; answersState.transcription = null; answersState.busy = false; t.resolve({ status: 'failed', error: message, text: '' }); }
      if (answersState.busy) {
        answersState.busy = false;
        if (activeAnswer) {
          activeAnswer.completeStream?.('failed');
          const { messages, index, notesRequest } = activeAnswer;
          rejectDelivery(activeAnswer, message);
          activeAnswer = undefined;
          const error = errorNotice(message, answerFailure());
          const answer = finishAnswer(messages, index, 'failed', error);
          if (notesRequest || answer?.answerVersions?.length) parts.presentation.report(error);
          parts.persistence.save();
        }
      }
      parts.presentation.update();
    });
  }

  const actions = {
    'answer-painted': acknowledgePaint,
    'resolve-request-preview': preview.resolve,
    'teleprompter-generate': generateSpeech,
    'teleprompter-cancel': sessionId => {
      if (!speechGeneration || parts.sessions.active()?.id !== sessionId) return false;
      speechGeneration.abort();
      preview.cancel();
      return true;
    },
    'codex-project': codexFiles.updateProject,
    'regenerate-code': async (payload) => { return regenerateCode(payload); },
    'cancel-code-generation': async () => {
      answersState.codeGeneration?.abort();
      return;
    },
    'code-task': startCodeTask,
    'run-code': executeBlock,
    'cancel-run-code': cancelRunCode,
    'chat-code-language': async (payload) => {
      const { sessionId, language } = payload || {};
      const session = parts.sessions.active();
      if (!session || session.id !== sessionId || typeof language !== 'string' || answersState.codeGeneration) return false;
      if (language) {
        const { codeLanguageId, codeLanguageName } = require('../renderer/panel/code-highlighting.mjs');
        if (!codeLanguageName(language) || codeLanguageId(language) !== language) return false;
        session.codeLanguage = language;
      } else {
        delete session.codeLanguage;
      }
      parts.persistence.save(); parts.presentation.update();
      return true;
    },
    'select-code-version': async (payload) => {
      const { sessionId, messageIndex, fenceIndex, version, step } = payload || {};
      const message = codeMessage(sessionId, messageIndex);
      if (!Number.isSafeInteger(fenceIndex)) return false;
      const history = message?.codeVersions?.[fenceIndex];
      if (!history) return false;
      const last = history.versions.length;
      const next = step === -1 || step === 1 ? Math.max(0, Math.min(last, history.selected + step)) : version;
      if (!Number.isSafeInteger(next) || next < 0 || next > last) return false;
      if (next === history.selected) return true;
      invalidateCode(message, fenceIndex);
      history.selected = next;
      parts.persistence.save(); parts.presentation.update();
      return true;
    },
    'mcp-ask': async payload => {
      if (!payload?.selection || !payload.sessionId || payload.sessionId !== parts.sessions.active()?.id ||
          parts.sessions.active().incognito || parts.live.liveStatus() || typeof payload.text !== 'string' || !payload.text.trim()) return false;
      const mcp = parts.mcp.selectOperations(payload.selection);
      const request = { kind: 'assist', text: payload.text };
      const sent = shouldTranscribe(request) ? await transcribeAndSend(request, mcp) : await ask(request, [], { mcp });
      return sent === false ? false : parts.presentation.snapshot();
    },
    'ask': async (payload) => {
      if (payload?.sessionId && payload.sessionId !== parts.sessions.active()?.id) return false;
      if (payload?.detached === true) {
        return ask({ kind: 'assist', text: payload.text }, [], { detached: true, keepView: true });
      }
      if (shouldTranscribe(payload)) {
        if (await transcribeAndSend(payload) === false) return false;
        return parts.presentation.snapshot();
      }
      if (await ask(payload) === false) return false;
      return parts.presentation.snapshot();
    },
    'explain-transcript': async payload => {
      const { sessionId, transcriptEntries = [] } = payload || {};
      if (await ask({ kind: 'latest', sessionId, transcriptEntries }, [], { transcriptOnly: true }) === false) return false;
      return parts.presentation.snapshot();
    },
    'quick-reply': async (payload) => { await runQuickReply(payload); return parts.presentation.snapshot(); },
    'retry': async (payload) => {
      if (payload && !finishedMessage(payload.sessionId, payload.messageIndex)) return false;
      const options = { keepView: true, retryTarget: payload?.messageIndex, fulfill: payload?.fulfill === true };
      if (await ask({retry:true}, [], options) === false) return false;
      return parts.presentation.snapshot();
    },
    'select-answer-version': async (payload) => {
      const { sessionId, messageIndex, step } = payload || {};
      const message = finishedMessage(sessionId, messageIndex);
      if (!message?.answerVersions?.length || (step !== -1 && step !== 1)) return false;
      const latest = message.answerVersions.length;
      const next = selectedAnswerIndex(message) + step;
      if (next < 0 || next > latest) return false;
      invalidateCode(selectedAnswer(message));
      const { messages } = parts.sessions.active();
      if (next === latest) delete message.selectedAnswerVersion;
      else message.selectedAnswerVersion = next;
      showAnswerSources(messages, messageIndex);
      parts.persistence.save(); parts.presentation.update();
      return true;
    },
    'stop': async () => {
      if (parts.mcp.cancel()) return parts.presentation.snapshot();
      stopAnswerVoice();
      if (activeAnswer?.notesRepair) {
        activeAnswer.notesRepair.abort();
        preview.cancel();
        return parts.presentation.snapshot();
      }
      if (activeAnswer) {
        activeAnswer.canRestart = false;
        activeAnswer.restartRequested = false;
      }
      await providersState.codex.interrupt();
      return parts.presentation.snapshot();
    },
    'replay-answer': async (payload) => { replayAnswer(payload); return parts.presentation.snapshot(); },
    'stop-voice': async () => { stopAnswerVoice(); return parts.presentation.snapshot(); },
  };

  return {
    pendingPaint, cancelRunCode, confirmRequest: preview.confirm, stopAnswerVoice, closeAnswerWork, cancelKnowledgePreview, cancelKnowledgeRefinement,
    cancelScreenPreview: preview.cancelScreen, codexFolderContext: codexFiles.context,
    canRestartBriefly, briefRestartAction, briefReplyActive: () => !!activeAnswer?.brief,
    generatingNotes: () => requestingNotes || !!(activeAnswer?.notesRequest && !activeAnswer.chatTurn),
    ask, replayAnswer, answerError, quickReplyPrompt, bindProviderEvents, actions,
    sendAutomaticReply: followups.sendAutomaticReply, clearAutoReply: followups.clearAutoReply,
    onSpeech: followups.onSpeech, resetAutoReply: followups.resetAutoReply, queueTranscript: followups.queueTranscript,
    updateNotesAfterSession: followups.updateNotesAfterSession, clearPendingNotes: followups.clearPendingNotes, hasPendingNotes: followups.hasPendingNotes,
  };
}

module.exports = { createAnswers };
