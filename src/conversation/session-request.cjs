const { prompt: template } = require('../prompts/registry.cjs');
const { UiError } = require('../shared/errors.cjs');
const { linkedChatProvider, routeRequest, routeState } = require('../providers/chat-routing.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { ACTIONS } = require('./answer-actions.cjs');
const { buildInstructions, buildRequest } = require('./prompts.cjs');
const { responseLanguage } = require('./mode-presets.cjs');
const { transcriptKey } = require('./transcript-window.cjs');
const { selectTranscriptGroup } = require('./transcript-groups.cjs');

const ATTACHED_TEXT_LIMIT = 200000;
const WITHOUT_ATTACHMENTS = new Set(['latest', 'auto-reply', 'notes', 'recap', 'email']);

function sessionFiles(session, request, quickReplies) {
  if (WITHOUT_ATTACHMENTS.has(request?.kind)) return [];
  const index = request?.quickReplyIndex;
  const shortcutFiles = request?.kind === 'quick-reply' && Number.isInteger(index) ? quickReplies[index] || [] : [];
  return [...(session.attachments || []), ...shortcutFiles];
}

function transcriptEntryIndex(session, key) {
  const index = session.transcript.findIndex(entry => transcriptKey(entry) === key);
  if (index < 0) throw new UiError('This transcript entry is no longer available.');
  return index;
}

function selectSessionEntry(session, request) {
  const transcriptGroup = selectTranscriptGroup(session, request);
  if (transcriptGroup) return { transcriptEntry: transcriptGroup.lastKey, transcriptGroup };
  if (typeof request.transcriptEntry === 'string') {
    transcriptEntryIndex(session, request.transcriptEntry);
    return { transcriptEntry: request.transcriptEntry };
  }
  if (!Number.isInteger(request.transcriptIndex)) return {};
  const entry = session.transcript[request.transcriptIndex];
  if (!entry || request.transcriptIndex < 0) throw new UiError('This transcript entry is no longer available.');
  return { transcriptEntry: transcriptKey(entry) };
}

function savedSessionRequest(message, answer) {
  if (message?.role !== 'user' || message.transcriptQuote) return;
  const { text, labelKey, transcriptLabel, images = [], knowledgeQuery = text?.slice(0, 4000) } = message;
  const { knowledgeSources: _sources, ...context } = message.context || {};
  const kind = Object.hasOwn(ACTIONS, answer.kind) ? answer.kind : 'assist';
  const fallbackPrompt = labelKey ? ACTIONS[kind].prompt : text || '';
  return {
    kind, label: text, labelKey, transcriptLabel, prompt: message.prompt ?? fallbackPrompt, context, images, knowledgeQuery,
    transcriptKeys: [], transcriptEntry: answer.transcriptEntry,
  };
}

// A retry of the latest turn replaces the answer. Replaying a historical
// question appends a turn with the current conversation as its history.
function retryForSession(session, requestedIndex) {
  const { messages, lastPreparedRequest } = session;
  const last = messages.findLastIndex(item => !item.transcriptQuote);
  const index = requestedIndex ?? last;
  const answer = messages[index];
  if (answer?.role !== 'assistant' || answer.live) return;
  const question = messages[index - 1];
  const replace = index === last;
  const saved = (replace && lastPreparedRequest) || savedSessionRequest(question, answer);
  if (!saved) return;

  const images = saved.images ?? question?.images ?? [];
  const inlineImage = images.length ? undefined : question?.image;
  if (!inlineImage && !images.length && !saved.prompt?.trim()) {
    throw new UiError('The original request is no longer available.');
  }
  const retry = {
    ...saved, images,
    historyEnd: replace ? saved.historyEnd ?? index - 1 : messages.length,
    fromHistory: !replace || saved.fromHistory,
  };
  return { retry, retryIndex: replace ? index : -1, inlineImage };
}

function needsScreen(kind, request, session, enabled, capable) {
  if (kind === 'screen' || kind === 'screen-transcript') {
    if (capable) return true;
    throw new Error('Choose a model that accepts images or send the question without the image.');
  }
  if (kind !== 'assist' || !enabled || !capable || request.screenText) return false;
  return Boolean((request.text || '').trim() && !session.attachments?.length);
}

function prepareSessionRequest({
  session, request, kind, mode, modeDefaultName, preferences, context, linkedProvider, retry,
  transcriptEntry, transcriptGroup, quickReplies, transcribedImages, autoReplyEnd,
}) {
  if (retry) {
    if (linkedProvider && linkedProvider !== 'codex' && retry.instructions !== undefined) return retry;
    return {
      ...retry,
      instructions: buildInstructions(mode, preferences, context),
      context: {
        ...retry.context, mode: mode.name, modeDefaultName, smart: !!preferences.smart,
        files: [...(mode.files || []), ...context].map(file => file.name),
      },
    };
  }

  const files = sessionFiles(session, request, quickReplies);
  const images = request.screenText ? [] : files.filter(item => item.kind !== 'document');
  const documents = files.filter(item => item.kind === 'document' || (!request.screenText && item.text));
  if (documents.reduce((total, file) => total + file.text.length, 0) > ATTACHED_TEXT_LIMIT) {
    throw new Error('Documents in one message are limited to 200,000 characters.');
  }

  const firstKey = transcriptGroup?.firstKey ?? transcriptEntry;
  const transcriptIndex = firstKey === undefined ? undefined : transcriptEntryIndex(session, firstKey);
  const built = buildRequest({ ...request, kind, session, mode, preferences, context, documents, transcriptIndex, transcriptGroup, autoReplyEnd, hasImage: images.length > 0 });
  if (!built.prompt.trim() && !images.length) {
    throw new Error('Type a message, attach files or use Listen to add new speech.');
  }
  const language = responseLanguage(preferences);
  const prompt = linkedProvider && mode.id === 'plain' && language !== 'Auto'
    ? [built.prompt, template('system/response-language', 'en', { language })].filter(Boolean).join('\n\n')
    : built.prompt;
  return {
    ...built, kind, prompt, hasUserText: Boolean(String(request.text ?? '').trim()), context: { ...built.context, modeDefaultName },
    images: images.map(({ text, ...image }) => ({ ...image, ...(text && { hasOcrText: true }) })),
    documentIds: documents.filter(item => item.kind === 'document').map(item => item.id),
    transcribedImages, historyEnd: session.messages.length,
    ...(transcriptEntry === undefined ? {} : { transcriptEntry }),
  };
}

function routeSessionRequest(session, provider, prepared, { acceptsImages, excerpts, codePrompt }) {
  const knowledgeSources = excerpts.map(({ name, number }, index) => ({ id: index + 1, name, number }));
  const knowledgePrompt = excerpts.length
    ? template('system/knowledge') + '\n'
      + JSON.stringify(excerpts.map(({ name, text }, index) => ({ sourceId: index + 1, name, text })))
      + '\n\nCurrent user message:\n'
    : '';
  const routed = routeRequest(session, provider, {
    ...prepared, images: acceptsImages ? prepared.images : [], prompt: codePrompt + knowledgePrompt + prepared.prompt,
  }, { acceptsImages });
  const history = isDirectProvider(provider) ? routed.history
    : routed.threadId && !linkedChatProvider(session)
      ? session.messages.slice(0, routeState(session, provider).through).filter(message => !message.transcriptQuote)
      : [];
  const context = excerpts.length ? { ...prepared.context, knowledgeSources } : prepared.context;
  return { routed, history, context };
}

module.exports = { ATTACHED_TEXT_LIMIT, retryForSession, needsScreen, prepareSessionRequest, routeSessionRequest, savedSessionRequest, selectSessionEntry, sessionFiles };
