const { CliError, validateCommand } = require('../cli/commands.cjs');
const { errorNotice } = require('../shared/errors.cjs');
const { modeName, sessionTitle } = require('../shared/i18n.js');

function status(parts) {
  const { win, dashboard } = parts.windows.state;
  const { listening, sessionRunning, audioBusy, permissionsOnboarding } = parts.recording.state;
  const { connected, connecting, selectedProvider } = parts.providers.state;
  const { busy, requesting, requestPreview } = parts.answers.state;
  const { mini, compact } = parts.panelLayout.state;
  const chat = parts.sessions.active();
  return {
    sessionId: chat.id, mode: parts.settings.currentMode().id,
    provider: selectedProvider, model: parts.providers.answerSettings(chat).selectedModel || chat.codexTarget?.model || null,
    connected, connecting: !!connecting, busy: busy || requesting || audioBusy || parts.attachments.state.capturing,
    preview: !!requestPreview, setup: permissionsOnboarding, live: !!parts.live.liveStatus(),
    recording: listening ? 'recording' : sessionRunning ? 'paused' : 'idle',
    window: dashboard?.isVisible() ? 'dashboard' : !win.isVisible() ? 'hidden' : mini ? 'mini' : compact ? 'compact' : 'full',
  };
}

async function record(parts, operation) {
  const audio = parts.recording.state;
  if (audio.audioBusy || parts.answers.state.requesting) {
    throw new CliError('Wait for the current operation to finish before changing the recording.');
  }
  if (operation === 'stop') {
    if (audio.listening || audio.sessionRunning) await parts.actions.action('end-session');
    return;
  }
  const start = operation === 'start';
  if (audio.listening === start) return;
  if (start) parts.windows.showWindow({ focus: false });
  await parts.actions.action('listen');
  if (audio.listening !== start) throw new CliError('Could not change the recording. Check audio settings in Artёmio.');
}

// Streaming APIs finish during ask(), while some CLI providers only acknowledge
// the request there. Follow this turn, even if a later one starts immediately.
async function ask(parts, text, signal) {
  const session = parts.sessions.active();
  const index = session.messages.length + 1;
  const client = parts.providers.state.codex;
  if (await parts.actions.action('ask', { text }) === false) throw new CliError('Question cancelled.');
  const answer = session.messages[index];
  if (answer?.role !== 'assistant') throw new CliError('No answer was received.');
  if (answer.state === 'working') {
    signal?.throwIfAborted();
    const done = Promise.withResolvers();
    client.once('completed', done.resolve);
    client.once('disconnected', done.resolve);
    signal?.addEventListener('abort', done.resolve, { once: true });
    try { await done.promise; }
    finally {
      client.off('completed', done.resolve);
      client.off('disconnected', done.resolve);
      signal?.removeEventListener('abort', done.resolve);
    }
    signal?.throwIfAborted();
  }
  if (answer.state !== 'completed') {
    if (answer.error) throw new CliError(parts.presentation.showMessage(errorNotice(answer.error)));
    throw new CliError('Answer interrupted.');
  }
  return { sessionId: session.id, text: answer.text };
}

async function execute(parts, [name, arg], signal) {
  const { settings, sessions, providers, presentation, windows, actions, answers } = parts;
  if (name === 'models' || name === 'model') await providers.refreshCodexModels();
  const state = status(parts);
  if (name === 'status') return state;
  if (state.setup && name !== 'quit') throw new CliError('Finish setup in Artёmio first.');
  if (sessions.active().incognito) throw new CliError('Leave the incognito chat in Artёmio first.');
  if (name === 'chats') {
    return sessions.state.sessions.filter(sessions.hasHistory).map(chat => ({
      id: chat.id, title: sessionTitle(presentation.ui, chat), active: chat.id === state.sessionId,
    }));
  }
  if (name === 'export') {
    const chat = arg ? sessions.state.sessions.find(item => item.id === arg) : sessions.active();
    if (!chat) throw new CliError('Chat not found.');
    return { sessionId: chat.id, text: sessions.exportText(chat) };
  }
  if (name === 'modes') {
    return settings.state.modes.map(mode => ({
      id: mode.id, title: modeName(presentation.ui, settings.modeForEditor(mode)), active: mode.id === state.mode,
    }));
  }
  if (name === 'models') {
    return providers.state.models.filter(model => model.model).map(model => ({
      id: model.model, title: model.displayName || model.model, active: model.model === state.model,
    }));
  }
  if (state.live) throw new CliError('End GPT Live in Artёmio first.');
  switch (name) {
    case 'open':
      windows.openDashboard(!arg || arg === 'home' ? 'start' : arg);
      break;
    case 'show':
      if (arg) {
        parts.panelLayout.setMini(arg === 'mini');
        if (arg !== 'mini') parts.panelLayout.setCompact(arg !== 'full');
      }
      windows.showWindow();
      break;
    case 'hide':
      await actions.action('hide-windows');
      break;
    case 'new':
    case 'chat':
      if (state.busy || state.recording !== 'idle') throw new CliError('Finish the current operation or recording before switching chats.');
      // The desktop reuses an unsent draft. CLI callers expect an empty composer.
      if (name === 'new') await actions.action('new', { force: !!sessions.hasHistory(sessions.active()) });
      else if (arg !== state.sessionId) await actions.action('session', arg);
      windows.showWindow();
      break;
    case 'mode':
      if (!settings.supportsModes()) throw new CliError('Modes are unavailable in this chat.');
      await actions.action('mode', arg);
      break;
    case 'model':
      if (state.connecting || !state.connected) throw new CliError('Connect to a provider in Artёmio first.');
      await actions.action('answer-model', { model: arg });
      break;
    case 'record':
      await record(parts, arg);
      break;
    case 'ask':
      return ask(parts, arg, signal);
    case 'cancel':
      if (state.preview) await actions.action('resolve-request-preview', { id: answers.state.requestPreview.id, send: false });
      else if (answers.state.busy) await actions.action('stop');
      else throw new CliError('No answer to cancel.');
      break;
    case 'quit':
      if (state.busy || state.recording !== 'idle' || parts.recording.pendingAudio()) {
        throw new CliError('Finish the current operation or recording before quitting.');
      }
      if (!await parts.lifecycle.requestQuit({ interactive: false })) {
        throw new CliError('Could not quit. Check for unsaved changes in Artёmio.');
      }
      return { quitting: true };
    default:
      throw new CliError('Unknown command.');
  }
  return status(parts);
}

async function runCommand(parts, argv, signal) {
  validateCommand(argv);
  if (parts.lifecycle.state.quitting) throw new CliError('Artёmio is quitting.');
  signal?.throwIfAborted();
  try { return await execute(parts, argv, signal); }
  catch (error) {
    if (error instanceof CliError || signal?.aborted) throw error;
    throw new CliError(parts.presentation.showMessage(errorNotice(error)));
  }
}

module.exports = { runCommand };
