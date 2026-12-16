const { selectedAnswer } = require('../conversation/answer-versions.cjs');
const { prompt: template } = require('../prompts/registry.cjs');
const { isDirectProvider } = require('./catalog.cjs');

// Earlier records can have several targets. Keep the historical precedence.
const links = [
  { provider: 'codex', key: 'codexTarget', flag: 'existingCodexChat' },
  { provider: 'claude', key: 'claudeTarget', flag: 'existingClaudeChat' },
  { provider: 'antigravity', key: 'antigravityTarget', flag: 'existingAntigravityChat' },
];
const linkFor = session => links.find(link => session?.[link.key]);
const linkedChatProvider = session => linkFor(session)?.provider;
const imagePath = image => image.path;

function chatProvider(session) {
  const target = linkFor(session);
  if (target) return target.provider;
  const direct = session?.apiSelection?.provider;
  if (session?.answerProvider === 'antigravity') return session.answerProvider;
  return isDirectProvider(direct) ? direct : undefined;
}

function routeState(session, provider) {
  const states = session.providerState || (session.providerState = {});
  const legacy = session.threadId;
  if (legacy && !states.codex) {
    states.codex = { threadId: legacy, through: session.messages.length };
  }
  if (!states[provider]) states[provider] = { threadId: null, through: 0 };
  return states[provider];
}

function routeRequest(session, provider, prepared, { acceptsImages = true } = {}) {
  const link = linkFor(session);
  if (!link) {
    return isDirectProvider(provider)
      ? directRequest(session, prepared, acceptsImages)
      : managedRequest(session, provider, prepared, acceptsImages);
  }
  const { id, cwd } = session[link.key];
  const request = { threadId: id, [link.flag]: true };
  if (link.provider !== 'codex') request.threadCwd = cwd;
  else if (session.codexModeSelected) request.codexModeSelected = true;
  request.text = prepared.prompt;
  request.images = prepared.images.map(imagePath);
  return request;
}

function directRequest(session, prepared, acceptsImages) {
  const history = session.messages.slice(0, prepared.historyEnd ?? session.messages.length).map(selectedAnswer);
  const failed = message => message?.role === 'assistant' && ['failed', 'interrupted', 'working'].includes(message.state);
  return {
    text: prepared.prompt,
    images: prepared.images.map(image => image.path),
    history: history.filter((message, index) => {
      if (message.transcriptQuote) return false;
      if (message.role === 'user') return !failed(history[index + 1]);
      return message.role === 'assistant' && message.text && !failed(message);
    }).map(message => ({
      role: message.role,
      text: message.prompt || message.text || '',
      images: acceptsImages && message.role === 'user' ? (message.images || []).map(image => image.path) : [],
    })).filter(message => message.text || message.images.length),
  };
}

function managedRequest(session, provider, prepared, acceptsImages) {
  const { threadId, through } = routeState(session, provider);
  const history = [];
  const images = [];
  for (const entry of session.messages.slice(through, prepared.historyEnd ?? session.messages.length)) {
    const { role, prompt, text, transcriptQuote } = selectedAnswer(entry);
    if (transcriptQuote || !(role === 'user' || (role === 'assistant' && text))) continue;
    const turn = { role, text: prompt || text || '' };
    // References in the quoted history use one-based positions in the combined upload.
    if (acceptsImages && entry.images?.length) {
      turn.images = entry.images.map(image => images.push(image.path));
    }
    history.push(turn);
  }
  let text = prepared.prompt;
  if (history.length) {
    text = [
      template('system/chat-history'),
      JSON.stringify(history), '', 'Current user message:', String(text),
    ].join('\n');
  }
  return { threadId, text, images: images.concat(prepared.images.map(imagePath)) };
}

module.exports = { linkedChatProvider, chatProvider, routeState, routeRequest };
