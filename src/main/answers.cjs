const { prompt } = require('../prompts/registry.cjs');
const { copyRecord } = require('../prompts/overrides.cjs');
const { createCodexFiles } = require('./codex-files.cjs');
const { createRequestPreview } = require('./request-preview.cjs');
const { createAnswerFollowups } = require('./answer-followups.cjs');
const { transcriptKey } = require('../conversation/transcript-window.cjs');
const { checkNoteSpelling, wordContexts, replaceWords } = require('../conversation/notes-spelling.cjs');
const { performance } = require('node:perf_hooks');
const { briefEffort } = require('./provider-models.cjs');
const { conversational, shouldReplyBriefly, SLOW_START_MS } = require('../conversation/reply-pace.cjs');
const { dialog, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { marked } = require('marked');
const { linkedChatProvider, routeState } = require('../providers/chat-routing.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { textMessage } = require('../shared/i18n.js');
const { answerSpeechText } = require('../shared/answer-voice.js');
const { UiError, withNotice, errorNotice } = require('../shared/errors.cjs');
const { retrieveKnowledge } = require('../knowledge/retrieval.cjs');
const { estimateContext, isContextOverflow } = require('../conversation/context-budget.cjs');
const { ACTIONS, QUICK_REPLY_PROMPTS, quickReplyPrompts } = require('../conversation/answer-actions.cjs');
const { carryAnswerVersions, finishAnswer, selectedAnswer, selectedAnswerIndex } = require('../conversation/answer-versions.cjs');
const { responseLanguage } = require('../conversation/mode-presets.cjs');
const { prepareSessionRequest, routeSessionRequest, retryForSession, needsScreen, selectSessionEntry } = require('../conversation/session-request.cjs');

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
  let activeAnswer, paintTarget;
  let requestingNotes = false;
  let nextPaintId = 0;
  const recentTurns = new WeakMap();

  Object.assign(answersState, {
    busy: false,
    requesting: false,
    transcription: null,
    requestPreview: undefined,
    codeGeneration: undefined,
  });

  const preview = createRequestPreview(parts);
  const followups = createAnswerFollowups(parts, ask);
  const codexFiles = createCodexFiles(parts, { dialog, BrowserWindow });
  const contextAdvice = 'Shorten the message, untick some materials or choose a model with a larger context window.';

  function consumeAttachments(session, request) {
    // The composer may already contain new items by the time the reply arrives.
    const consumed = new Set(request.documentIds || []);
    const transcribed = request.transcribedImages || [];
    for (const image of request.images) consumed.add(image.id);
    for (const image of transcribed) consumed.add(image.id);
    session.attachments = (session.attachments || []).filter(file => !consumed.has(file.id));

    const delivered = new Set(session.sentTranscriptKeys || []);
    for (const key of request.transcriptKeys) delivered.add(key);
    session.sentTranscriptKeys = Array.from(delivered);
    return transcribed;
  }

  function answerKind(retry, request) {
    const kind = retry?.kind || request.kind || 'assist';
    if (Object.hasOwn(ACTIONS, kind)) return kind;
    throw new Error('Unknown answer action.');
  }

  function selectedModel(selection) {
    const { selectedProvider, models } = providersState;
    const model = models.find(item => item.model === selection.selectedModel);
    if (!model && isDirectProvider(selectedProvider)) {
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

  function recordDelivery(session, result) {
    const route = routeState(session, providersState.selectedProvider);
    route.through = session.messages.length;
    if (result?.threadId) updateThread(session, route, result.threadId);
  }

  async function replySettings({ session, selection, model, prepared, text, preferences, briefOnce, mode }) {
    const linked = linkedChatProvider(session);
    const smart = preferences.smart && !linked;
    const selected = selection.selectedEffort;
    const efforts = parts.providers.reasoningEfforts(selection.selectedModel || session.codexTarget?.model);
    const reduced = briefEffort(efforts, selected);
    // Linked chats keep their own system instructions. Never put a style hint in user text.
    const available = !linked || reduced !== selected;
    const brief = available && shouldReplyBriefly({
      pace: briefOnce ? 'always' : preferences.replyPace, session, prepared, text,
      previous: recentTurns.get(session), now: Date.now() / 1000,
    });
    const files = await codexFiles.access(session, prepared, mode);
    const instructions = [
      (linked !== 'codex' || session.codexModeSelected) && prepared.instructions,
      files.instructions,
      brief && !linked && prompt('system/brief-reply'),
    ].filter(Boolean).join('\n\n');
    const effort = brief ? reduced : smart ? parts.providers.smartEffort(model, selected) : selected;
    return { available, brief, instructions, effort: effort || undefined, smart, fileOptions: files.options };
  }

  function startTiming() {
    return { start: performance.now(), wall: Date.now(), paused: 0 };
  }

  async function waitForUser(timing, pending) {
    const start = performance.now();
    try { return await pending; }
    finally { timing.paused += performance.now() - start; }
  }

  function measureSpeech(timing, session, prepared, entry) {
    const included = new Set(entry ? [entry] : prepared.transcriptKeys);
    if (!included.size) return;
    const last = session.transcript.findLast(line => included.has(transcriptKey(line)));
    if (!Number.isFinite(last?.speechEndedAt)) return;
    const lag = timing.wall - last.speechEndedAt * 1000;
    // Do not attribute a historical utterance or a clock adjustment to this response.
    if (lag >= -(performance.now() - timing.start) && lag <= 120000) timing.speechLag = lag;
  }

  function elapsed(timing) {
    return Math.max(0, Math.round(performance.now() - timing.start - timing.paused));
  }

  function finishTiming({ timing, firstMs }) {
    const totalMs = elapsed(timing);
    const result = { totalMs, ...(firstMs !== undefined && { firstMs }) };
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

  async function ask(input = {}, transcribedImages = [], options = {}) {
    const timing = options.timing || startTiming();
    const { automatic = false, keepView = false, autoReply, retryTarget, transcriptOnly = false } = options;
    const request = typeof input === 'string' ? { text: input } : input || {};
    const s = parts.sessions.active();
    const previous = request.retry ? retryForSession(s, retryTarget) : {};
    if (!previous) return false;
    const { retry, retryIndex = -1, inlineImage } = previous;
    const kind = answerKind(retry, request);
    // Older histories can still contain explicit retries of notes sent as chat turns.
    const notesOnly = kind === 'notes' && !retry;
    const chatTurn = !transcriptOnly && !notesOnly;
    const linkedProvider=linkedChatProvider(s);
    if(linkedProvider && providersState.selectedProvider!==linkedProvider) throw new UiError('Select {provider} to continue this chat.', {provider:parts.providers.providerLabel(linkedProvider)});
    if(!providersState.connected) throw new UiError('Connect to {provider} first.', {provider:parts.providers.providerLabel(providersState.selectedProvider)});
    const direct = isDirectProvider(providersState.selectedProvider);
    const antigravity = providersState.selectedProvider === 'antigravity';
    const selection=parts.providers.answerSettings(s);
    const model = selectedModel(selection);
    const acceptsImages = supportsImages(model);
    const home = parts.providers.connectedProfileHome();
    const boundHome = parts.providers.pinnedProfileHome(providersState.selectedProvider, s);
    if (linkedProvider && home && boundHome && home !== boundHome) {
      throw new UiError('Reconnect to the {provider} profile for this chat.', { provider: parts.providers.providerLabel(linkedProvider) });
    }
    if(answersState.busy || answersState.requesting || attachmentsState.capturing) throw new Error('Stop the current answer before sending. If a capture is in progress, wait for it to finish.');
    recordingState.audio.stopVoice?.();
    requestingNotes = notesOnly;
    answersState.requesting=true;presentationState.problem='';parts.presentation.update();
    let restoredImage, target;
    try {
      const mode = parts.settings.currentMode();
      const requestPreferences = (direct || antigravity || linkedProvider) && settingsState.preferences.smart ? copyRecord(settingsState.preferences, { smart: false }) : settingsState.preferences;
      let transcriptEntry;
      let transcriptGroup;
      if (!retry) {
        if(recordingState.audioBusy) throw new Error('Audio is starting. Wait for the Listening indicator.');
        // ASR may insert an older utterance while flushing. Resolve the selection before waiting.
        ({ transcriptEntry, transcriptGroup } = selectSessionEntry(s, request));
        if(kind !== 'auto-reply' && (recordingState.listening || parts.recording.pendingAudio())) {presentationState.status=['Finishing the transcript…'];parts.presentation.update();await recordingState.audio.flush();}
        if (needsScreen(kind, request, s, settingsState.preferences.screenUse, !direct || acceptsImages)) {
          await parts.attachments.captureScreen(true);
        }
      }
      if (inlineImage) {
        restoredImage = await parts.attachments.restoreMessageImage(inlineImage);
        retry.images = [restoredImage];
      }
      const prepared = prepareSessionRequest({
        session: s, request, kind, mode, modeDefaultName: parts.settings.modeDefaultName(mode), preferences: requestPreferences,
        context: mode.id === 'plain' ? [] : parts.materials.answerContext(s), linkedProvider, retry,
        transcriptEntry, transcriptGroup, quickReplies: attachmentsState.quickReplyAttachments, transcribedImages, autoReplyEnd: autoReply?.end,
      });
      if(linkedProvider && selection.selectedModel && !model) throw new Error('The selected model is unavailable. Reconnect to reload the model list.');
      if (!acceptsImages && prepared.images.some(image => !image.hasOcrText)) throw new Error(direct
        ? 'Choose a model that accepts images or send the question without the image.' : 'Select a model that accepts images.');
      if (chatTurn && !linkedProvider && home && boundHome && home !== boundHome) {
        delete s.providerState?.[providersState.selectedProvider];
        if (providersState.selectedProvider === 'codex') s.threadId = null;
      }
      const { available, brief, instructions, effort, smart, fileOptions } = await replySettings({
        session: s, selection, model, prepared, text: request.text, preferences: requestPreferences,
        briefOnce: options.briefOnce, mode,
      });
      const canSearchKnowledge = mode.id !== 'plain' && settingsState.preferences.knowledgeSearch;
      const refine = settingsState.preferences.knowledgeAgent && !requestPreferences.previewRequests && !automatic && !brief
        ? async (text, instructions, signal) => {
          presentationState.status = ['Refining the search query with {provider}…', {provider:parts.providers.providerLabel(providersState.selectedProvider)}];
          parts.presentation.update();
          const effort = model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === 'low') ? 'low' : undefined;
          try {
            return await providersState.codex.refineKnowledgeQuery({ text, instructions, model:selection.selectedModel || undefined, effort, signal });
          } finally { presentationState.status = null; parts.presentation.update(); }
        }
        : undefined;
      // Live replies use the keyword index without waiting for embeddings or a second model call.
      const excerpts = canSearchKnowledge
        ? await retrieveKnowledge(parts.materials.knowledgeBase, autoReply || brief ? null : materialsState.semanticIndex, prepared.knowledgeQuery, refine, parts.materials.activeMaterialProfileId(s))
        : [];
      const requestSession = chatTurn ? s : { messages: [] };
      const { routed, history, context: requestContext } = routeSessionRequest(requestSession, providersState.selectedProvider, prepared, {
        acceptsImages, excerpts, codePrompt: codeLanguagePrompt(s.codeLanguage),
      });
      if (notesOnly) routed.ephemeral = true;
      const projectFolders = fileOptions?.projectFolders;
      if (projectFolders?.length) requestContext.projectFolders = projectFolders;
      else delete requestContext.projectFolders;
      const budget = providersState.codex.contextBudget({ ...routed, projectFolders, instructions, model: selection.selectedModel || s.codexTarget?.model });
      const estimate = estimateContext({ ...routed, instructions, history, ...budget });
      if (estimate?.exceeds) await waitForUser(timing, warnAboutContext(estimate, automatic));
      if (!retry && chatTurn && !['recap', 'email'].includes(kind)) measureSpeech(timing, s, prepared, autoReply?.end);
      const outgoing = { ...routed, ...fileOptions, model: selection.selectedModel || undefined,
        serviceTier: selection.selectedServiceTier, effort, smart, instructions };
      if (requestPreferences.previewRequests && !await waitForUser(timing, preview.confirm(outgoing, prepared.images))) {
        if (autoReply) followups.consumeAutomaticReply(autoReply);
        return false;
      }
      if (autoReply && !followups.consumeAutomaticReply(autoReply)) return;
      const answerEntry = prepared.transcriptEntry ?? autoReply?.end ?? s.messages[retryIndex]?.transcriptEntry;
      const answer = { role: 'assistant', text: '', state: 'working', kind, provider: providersState.selectedProvider,
        model: selection.selectedModel || undefined, ...(answerEntry ? { transcriptEntry: answerEntry } : {}) };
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
          carryAnswerVersions(messages[retryIndex], answer);
          messages[retryIndex] = answer;
          if (projectFolders?.length || messages[retryIndex - 1]?.context?.projectFolders) {
            messages[retryIndex - 1].context = requestContext;
          }
          if (restoredImage) messages[retryIndex - 1].images = prepared.images;
        } else {
          messages.push({role:'user',text:prepared.label,labelKey:prepared.labelKey,transcriptLabel:prepared.transcriptLabel,
            images:prepared.images,context:requestContext,prompt:prepared.prompt,knowledgeQuery:prepared.knowledgeQuery}, answer);
        }
        s.lastPreparedRequest = prepared;
      }
      const index = retryIndex >= 0 ? retryIndex : messages.length - 1;
      paintTarget = undefined;
      target = activeAnswer = { messages, index, chatTurn, brief, timing, started: performance.now(),
        notesRequest: kind === 'notes' ? prepared : undefined,
        canRestart: available && !brief && chatTurn && conversational(kind) };
      parts.presentation.update();parts.persistence.save();
      try {
        const result = await providersState.codex.ask(outgoing);
        if (result?.interrupted && !target.restartReady) return false;
        if (!result?.interrupted && chatTurn && !direct) recordDelivery(s, result);
        if (!result?.interrupted && chatTurn && !prepared.fromHistory) {
          const transcribed = consumeAttachments(s, prepared);
          for (const image of transcribed) await parts.attachments.deleteUnusedImage(image);
        }
      } catch(e) {
        answersState.busy = false;
        const error = answerError(e);
        if (activeAnswer === target) activeAnswer = undefined;
        finishAnswer(messages, index, 'failed', error);
        throw withNotice(e, error);
      }
    } finally {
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

  async function warnAboutContext({ inputTokens, reserve, window }, automatic) {
    const heading = textMessage('This request may exceed the model’s context window.');
    const size = textMessage('Estimated input: {input} tokens. Available window: {window} tokens, including {reserve} reserved for the reply.', {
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
      threadId: null, text: prompt('actions/read-screen'), images: images.map(image => image.path),
      model: selection.selectedModel, serviceTier: selection.selectedServiceTier,
      effort: model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === 'low') ? 'low' : selection.selectedEffort,
      smart: false, instructions: parts.settings.screenshotInstructions(),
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
    return screenResult(await pending.promise);
  }

  async function transcribeAndSend(request) {
    const timing = startTiming();
    if (!providersState.connected) {
      const provider = parts.providers.providerLabel(providersState.selectedProvider);
      throw new UiError('Connect to {provider} first.', { provider });
    }
    if (answersState.busy || answersState.requesting || attachmentsState.capturing || recordingState.audioBusy) {
      throw new Error('Stop the current answer or let screen capture finish before transcribing.');
    }
    const selection = parts.providers.answerSettings();
    const model = selectedModel(selection);
    if (!supportsImages(model)) throw new Error('Select a model that accepts images.');
    answersState.requesting = true;
    presentationState.problem = '';
    parts.presentation.update();
    let images, screenText;
    try {
      images = parts.attachments.imagesForRequest(request, parts.sessions.active());
      screenText = await readScreenshots(images, model, selection, timing);
      if (screenText === false) return false;
    } finally {
      answersState.requesting = false;
      presentationState.status = null;
      parts.presentation.update();
      parts.persistence.save();
    }
    return ask({ ...request, screenText }, images, { timing });
  }

  function closeAnswerWork() {
    preview.cancel();
    activeAnswer?.notesRepair?.abort();
    answersState.codeGeneration?.abort();
    followups.clearAutoReply();
  }

  const canSpeakAnswers = () => macOS && settingsState.preferences.speakAnswers && recordingState.audio && !parts.live.liveStatus() && !lifecycleState.quitting;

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
    speakAnswer(text);
  }

  function quickReplyPrompt(index) {
    if (!Number.isInteger(index) || !QUICK_REPLY_PROMPTS[index]) throw new Error('Quick reply not found.');
    return settingsState.preferences.quickReplies[index] || quickReplyPrompts(settingsState.preferences.uiLocale)[index];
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
      const output = await providersState.codex.generateText({ ...outgoing, signal });
      if (signal.aborted || lifecycleState.quitting || codeMessage(sessionId, messageIndex) !== message
          || typeof output !== 'string' || output.length > maxOutput) return false;
      const code = generatedCode(output, language, codeLanguageId);
      if (!code) return false;
      const history = ((message.codeVersions ||= {})[fenceIndex] ||= { versions: [], selected: 0 });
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
      const output = await providersState.codex.generateText({ ...request, signal });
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
    }
    if (!transcription && (target || complete)) parts.presentation.update();
  }

  function bindProviderEvents() {
    const client = providersState.codex;
    client.on('diagnostic', text => {
      const log = path.join(dataDir, 'connection-diagnostic.log');
      void fs.writeFile(log, text, { mode: 0o600 }).catch(() => {});
    });
    client.on('cancelError', error => {
      if (activeAnswer) activeAnswer.restartRequested = false;
      parts.presentation.report(error);
    });
    client.on('notice', parts.presentation.report);
    client.on('thread', id => {
      if (answersState.transcription || activeAnswer?.chatTurn === false) return;
      const session = parts.sessions.active();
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
      // Keep the notes private and the turn busy until the whole draft passes.
      const pending = activeAnswer;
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
      if (answersState.transcription) { const t = answersState.transcription; answersState.transcription = null; t.resolve({ status: turn?.status || 'failed', error: turn?.error, text: t.text }); parts.presentation.update(); return; }
      if (!activeAnswer) return;
      const target = activeAnswer;
      const { messages, index, chatTurn, notesRequest } = target;
      activeAnswer = undefined;
      const s = parts.sessions.active();
      const status = turn?.status || 'failed';
      const error = status === 'failed' || turn?.error ? answerError(turn?.error, messages[index]?.provider) : undefined;
      const a = finishAnswer(messages, index, status, error);
      const finishedAnswer = a?.state === 'completed';
      if (finishedAnswer) {
        a.completedAt = Date.now() / 1000;
        a.responseTiming = finishTiming(target);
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
      }
      if (finishedAnswer && canSpeakAnswers() && !recordingState.audio.computerSpeaking && !recordingState.audio.microphoneSpeaking && !['notes','recap','email'].includes(a.kind)) {
        const text = answerSpeechText(a);
        if (text) speakAnswer(text);
      }
      if (status === 'failed') parts.presentation.report(error);
      parts.presentation.update(); parts.persistence.save();
      followups.sendPendingNotes();
    });
    client.on('disconnected', message => {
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
          const { messages, index, notesRequest } = activeAnswer;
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
    'codex-project': codexFiles.updateProject,
    'regenerate-code': async (payload) => { return regenerateCode(payload); },
    'cancel-code-generation': async () => {
      answersState.codeGeneration?.abort();
      return;
    },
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
      history.selected = next;
      parts.persistence.save(); parts.presentation.update();
      return true;
    },
    'ask': async (payload) => {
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
      if (await ask({retry:true}, [], { keepView: true, retryTarget: payload?.messageIndex }) === false) return false;
      return parts.presentation.snapshot();
    },
    'select-answer-version': async (payload) => {
      const { sessionId, messageIndex, step } = payload || {};
      const message = finishedMessage(sessionId, messageIndex);
      if (!message?.answerVersions?.length || (step !== -1 && step !== 1)) return false;
      const latest = message.answerVersions.length;
      const next = selectedAnswerIndex(message) + step;
      if (next < 0 || next > latest) return false;
      if (next === latest) delete message.selectedAnswerVersion;
      else message.selectedAnswerVersion = next;
      parts.persistence.save(); parts.presentation.update();
      return true;
    },
    'stop': async () => {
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
    'stop-voice': async () => { recordingState.audio.stopVoice?.(); return parts.presentation.snapshot(); },
  };

  return {
    pendingPaint, closeAnswerWork, codexFolderContext: codexFiles.context,
    canRestartBriefly, briefRestartAction, briefReplyActive: () => !!activeAnswer?.brief,
    generatingNotes: () => requestingNotes || !!(activeAnswer?.notesRequest && !activeAnswer.chatTurn),
    ask, replayAnswer, answerError, quickReplyPrompt, bindProviderEvents, actions,
    sendAutomaticReply: followups.sendAutomaticReply, clearAutoReply: followups.clearAutoReply,
    onSpeech: followups.onSpeech, resetAutoReply: followups.resetAutoReply, queueTranscript: followups.queueTranscript,
    updateNotesAfterSession: followups.updateNotesAfterSession, clearPendingNotes: followups.clearPendingNotes, hasPendingNotes: followups.hasPendingNotes,
  };
}

module.exports = { createAnswers };
