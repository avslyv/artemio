const { findProvider } = require('../providers/catalog.cjs');
const { codexThreadId } = require('../providers/codex/client.cjs');
const { claudeSessionId } = require('../providers/claude/client.cjs');
const { antigravityThreadId } = require('../providers/antigravity/client.cjs');
const { UiError, errorNotice } = require('../shared/errors.cjs');

const chatProviders = {
  codex: { parseId: codexThreadId, read: 'readCodexThread', invalidId: 'Enter a Codex chat ID or a codex://threads/ link.' },
  claude: { parseId: claudeSessionId, read: 'readClaudeThread', invalidId: 'Enter a Claude chat ID.' },
  antigravity: { parseId: antigravityThreadId, read: 'readAntigravityThread', invalidId: 'Enter an Antigravity chat ID.' },
};

function createProviderChats(parts, { profiles, desktop, providerLabel }) {
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const presentationState = parts.presentation.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const { legacyCodexHome, selectedClaudeHome, pinnedProfileHome, pinnedClaudeHome } = profiles;

  async function refreshCodexChatModel(session) {
    const target = session?.codexTarget;
    if (!target) return;
    try {
      const { model, cwd } = await providersState.codex.readCodexThread(target.id);
      target.model = model;
      if (cwd) target.cwd = cwd;
    } catch {
      // The metadata lookup is optional for connecting or opening saved history.
    }
  }

  async function openHistoryChat({ id, provider } = {}) {
    const session = sessionsState.sessions.find(session => session.id === id);
    if (!session) throw new Error('Chat not found.');
    if (!findProvider(provider)?.openInProvider) throw new Error('Unknown answer provider.');
    const thread = parts.sessions.externalThread(session, provider);
    if (!thread) throw new UiError('This chat has no saved session for {provider}.', { provider: providerLabel(provider) });
    if (id === sessionsState.activeId && (answersState.busy || answersState.requesting)) throw new Error('Wait for the current answer before opening this chat.');

    try {
      if (provider === 'codex') {
        return await desktop.openCodexThread(thread, await profiles.codexDesktopProfile(session));
      }
      return await desktop.openClaudeThread(thread, { home: pinnedClaudeHome(session), folder: session.claudeTarget?.cwd });
    } catch {
      if (provider === 'claude') throw new Error('Could not open this Claude chat. Check that Claude Code is installed and signed in.');
      throw new Error('Could not open this Codex chat. Check that the desktop app is installed.');
    }
  }

  async function useProviderChat(provider, payload, expectedHome) {
    if (providersState.selectedProvider !== provider || !providersState.connected || providersState.connecting) {
      throw new UiError('Connect to {provider} to choose a chat.', { provider: providerLabel(provider) });
    }
    if (answersState.busy || answersState.requesting || attachmentsState.capturing || recordingState.audioBusy || parts.recording.pendingAudio()) {
      throw new Error('Wait for the current answer or transcription to finish before changing sessions.');
    }
    const { parseId, read, invalidId } = chatProviders[provider];
    const id = parseId(payload);
    if (!id) throw new Error(invalidId);
    const home = parts.providers.connectedProfileHome(provider) || ({ codex: () => legacyCodexHome, claude: selectedClaudeHome })[provider]?.();
    if (provider === 'antigravity' && home !== expectedHome) throw new Error('The Antigravity profile changed. Choose a chat from the connected profile.');
    if (!home && provider === 'antigravity') throw new Error('Sign in to the selected Antigravity profile and reconnect.');

    answersState.requesting = true;
    parts.presentation.update();
    try {
      let target;
      try {
        target = await providersState.codex[read](id);
      } catch (error) {
        throw new UiError('Could not open this local {provider} chat. {error}', {
          provider: providerLabel(provider), error: errorNotice(error),
        }, { cause: error });
      }
      const key = `${provider}Target`;
      let session = sessionsState.sessions.find(candidate => candidate[key]?.id === id && pinnedProfileHome(provider, candidate) === home);
      if (session?.id !== sessionsState.activeId) {
        await recordingState.audio.stop();
        recordingState.sessionRunning = false;
        session ||= parts.sessions.newSession();
      }
      session[key] = home ? { ...target, home } : target;
      session.title = target.title;
      parts.sessions.activateSession(session);
      presentationState.problem = '';
      parts.windows.navigateToChat();
      parts.windows.showWindow();
    } finally {
      answersState.requesting = false;
      parts.persistence.save();
      parts.presentation.update();
    }
    return parts.presentation.snapshot();
  }

  const actions = {
    'list-codex-chats': async () => {
      if (providersState.selectedProvider !== 'codex' || !providersState.connected) throw new Error('Connect to Codex to list your chats.');
      return providersState.codex.listCodexThreads();
    },
    'list-claude-chats': async () => {
      if (providersState.selectedProvider !== 'claude' || !providersState.connected) throw new Error('Connect to Claude to list your chats.');
      return providersState.codex.listClaudeThreads();
    },
    'list-antigravity-chats': async home => {
      if (providersState.selectedProvider !== 'antigravity' || !providersState.connected || !providersState.connectedAntigravityHome) {
        throw new UiError('Connect to {provider} to choose a chat.', { provider: providerLabel('antigravity') });
      }
      if (home !== providersState.connectedAntigravityHome) throw new Error('The Antigravity profile changed. Choose a chat from the connected profile.');
      return providersState.codex.listAntigravityThreads();
    },
    'use-codex-chat': payload => useProviderChat('codex', payload),
    'use-claude-chat': payload => useProviderChat('claude', payload),
    'use-antigravity-chat': payload => useProviderChat('antigravity', payload?.id, payload?.home),
    'open-history-chat': async (payload) => { return openHistoryChat(payload || {}); },
  };

  return { refreshCodexChatModel, actions };
}

module.exports = { createProviderChats };
