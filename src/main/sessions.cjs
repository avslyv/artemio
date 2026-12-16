const { responseStatistics } = require('../conversation/response-statistics.cjs');
const { searchMeetings } = require('../conversation/meeting-search.cjs');
const { transcriptKey } = require('../conversation/transcript-groups.cjs');
const { selectedAnswer } = require('../conversation/answer-versions.cjs');
const { dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { linkedChatProvider, chatProvider } = require('../providers/chat-routing.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { codexThreadId } = require('../providers/codex/client.cjs');
const { sessionTitle, transcriptLine, chatMessageText } = require('../shared/i18n.js');
const { UiError, errorNotice } = require('../shared/errors.cjs');
const { claudeSessionId } = require('../providers/claude/client.cjs');
const { GLOBAL_MATERIAL_PROFILE } = require('../knowledge/library.cjs');

const EMPTY_TITLE = 'New conversation';

function emptyConversation() {
  // Allocate mutable collections for each chat, including the transcript delivery cursor.
  return {
    messages: [],
    transcript: [],
    threadId: null,
    conversationVersion: 2,
    attachments: [],
    sentTranscriptKeys: [],
  };
}

function sessionRecord(modeId) {
  return {
    id: randomUUID(),
    title: EMPTY_TITLE,
    createdAt: Date.now(),
    ...emptyConversation(),
    modeId,
    materialProfileId: GLOBAL_MATERIAL_PROFILE,
    notes: '',
    listenedMs: 0,
  };
}

function createSessions(environment, parts) {
  const { dataDir } = environment;
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const presentationState = parts.presentation.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;

  Object.assign(sessionsState, {
    activeId: undefined,
    sessions: [],
    deletingHistory: false,
  });

  const active = () => sessionsState.sessions.find(s => s.id === sessionsState.activeId);

  function externalThread(session, provider) {
    const id = session[`${provider}Target`]?.id || session.providerState?.[provider]?.threadId;
    return provider === 'claude' ? claudeSessionId(id) : codexThreadId(id || session.threadId);
  }

  function hasHistory(session) {
    return session.title !== EMPTY_TITLE || session.messages.length || session.transcript.length ||
      session.notes || session.draft || session.attachments?.length || session.threadId || session.codexProject ||
      linkedChatProvider(session) || externalThread(session, 'codex') || externalThread(session, 'claude');
  }

  const sessionSwitchLocked = ({ allowPendingAudio = false } = {}) =>
    answersState.busy || answersState.requesting || attachmentsState.capturing || recordingState.audioBusy ||
    providersState.connecting || (!allowPendingAudio && parts.recording.pendingAudio());

  function isFreshChat() {
    const session = active();
    if (!session) return session;
    if (session.messages.length || session.transcript.length || session.threadId) return false;
    return !(linkedChatProvider(session) || session.notes || session.codexProject);
  }

  function newSession() {
    const session = sessionRecord(settingsState.modeId);
    sessionsState.sessions.unshift(session);
    activateSession(session);
    return session;
  }

  function activateSession(session) {
    // New links and older records inherited the last local mode. An explicit Plain choice stores false.
    if (session.codexTarget && session.codexModeSelected === undefined) {
      session.modeId = 'general';
      session.materialProfileId ??= GLOBAL_MATERIAL_PROFILE;
      session.codexModeSelected = true;
    }
    sessionsState.activeId = session.id;
    settingsState.modeId = session.modeId || settingsState.modeId;
  }

  function restoreActiveSession() {
    const session = active() || sessionsState.sessions[0];
    if (!session) return newSession();
    activateSession(session);
    return session;
  }

  function seedPreview() {
    const { question, introduction, heading, steps, closing } = require('../conversation/preview.json');
    const outline = steps.map((step, index) => `${index + 1}. ${step}`).join('\n');
    const text = [introduction, `**${heading}**`, outline, closing].join('\n\n');
    active().messages = [
      { role: 'user', text: question },
      { role: 'assistant', state: 'completed', text },
    ];
  }

  function sessionImages(session) {
    return [...(session.attachments || []).filter(item => item.kind !== 'document'), ...session.messages.flatMap(message => message.images || []),
      ...(session.lastPreparedRequest?.images || []), ...(session.lastPreparedRequest?.transcribedImages || [])];
  }

  async function deleteHistory(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('Select chats to delete.');
    const selected = new Set(ids);
    const checkActive = () => {
      if (selected.has(sessionsState.activeId) && parts.providers.profileChangeLocked()) throw new Error('Finish the answer and stop recording before deleting the current chat.');
    };
    checkActive();
    const count = sessionsState.sessions.filter(session => selected.has(session.id)).length;
    if (!count) throw new Error('Chat not found.');
    const { response } = await dialog.showMessageBox(parts.windows.dialogParent(), {
      type: 'warning', message: parts.presentation.ui('Delete chats from Artёmio history?'),
      detail: parts.presentation.ui('This will delete the selected chats ({count}) along with their notes and transcripts in Artёmio.', {count}),
      buttons: [parts.presentation.ui('Cancel'), parts.presentation.ui('Delete')], defaultId: 0, cancelId: 0,
    });
    if (response !== 1 || lifecycleState.quitting) return false;
    checkActive();

    const previous = sessionsState.sessions;
    const deleted = previous.filter(session => selected.has(session.id));
    if (!deleted.length) return false;
    const previousId = sessionsState.activeId;
    const previousChoice = parts.providers.profileChoice(providersState.selectedProvider);
    const replacingActive = selected.has(sessionsState.activeId);
    sessionsState.sessions = previous.filter(session => !selected.has(session.id));
    if (replacingActive) {
      answersState.requesting = true;
      newSession();
    }
    // Persist the removal before removing the image files referenced by the old history.
    if (!await parts.persistence.writeState()) {
      const restored = new Map([...previous, ...sessionsState.sessions].map(session => [session.id, session]));
      if (replacingActive) {
        restored.delete(sessionsState.activeId);
        sessionsState.activeId = previousId;
        answersState.requesting = false;
      }
      sessionsState.sessions = [...restored.values()];
      parts.persistence.save();
      throw new Error('Could not delete chats from history.');
    }
    if (replacingActive) {
      answersState.requesting = false;
      recordingState.sessionRunning = false;
      parts.answers.clearPendingNotes();
      parts.answers.clearAutoReply();
      parts.windows.navigateToChat();
      await parts.providers.reconnectForChat(previousChoice);
    }
    parts.presentation.update();
    const inUse = new Set([...sessionsState.sessions.flatMap(sessionImages), ...attachmentsState.quickReplyAttachments.flat()].map(image => image.path));
    const imageDir = path.join(dataDir, 'images');
    const unused = new Set(deleted.flatMap(sessionImages).map(image => image.path));
    for (const file of unused) {
      if (typeof file === 'string' && path.dirname(file) === imageDir && !inUse.has(file)) {
        await fs.rm(file, {force:true}).catch(error => parts.presentation.report(error, 'Could not delete the attachment.'));
      }
    }
    return true;
  }

  async function handleNew(payload, name) {
    const closing = name === 'close-chat';
    const switching = name === 'session';
    if (closing && payload !== sessionsState.activeId) return parts.presentation.snapshot();
    if (name === 'new' && isFreshChat()) return parts.windows.navigateToChat();
    if (sessionSwitchLocked({ allowPendingAudio: closing })) throw new Error('Wait for the current answer or transcription to finish before changing sessions.');
    const s = switching ? sessionsState.sessions.find(s => s.id === payload) : null;
    if (switching && !s) throw new Error('Chat not found.');
    const provider=chatProvider(s);
    const previousChoice = parts.providers.profileChoice(providersState.selectedProvider);
    answersState.requesting = true; presentationState.problem = ''; parts.presentation.update();
    try {
      await recordingState.audio.stop();
      recordingState.sessionRunning = false;
      if (!switching) newSession();
      else {
        if (!sessionsState.sessions.includes(s)) throw new Error('Chat not found.');
        activateSession(s);
      }
      if (provider && provider !== providersState.selectedProvider) await parts.providers.switchProvider(provider, { background: isDirectProvider(provider) });
      else if (!await parts.providers.reconnectForChat(previousChoice) && providersState.connected && provider === 'codex') await parts.providers.refreshCodexChatModel(s);
      parts.windows.navigateToChat();
    } finally { answersState.requesting = false; parts.persistence.save(); parts.presentation.update(); }
    return parts.presentation.snapshot();
  }

  const actions = {
    'response-statistics': ids => {
      if (!Array.isArray(ids)) return [];
      const included = new Set(ids);
      return responseStatistics(sessionsState.sessions.filter(session => included.has(session.id)));
    },
    'search-history': async input => {
      if (typeof input?.query === 'string') {
        const { query, profileId } = input;
        if (!query.trim() || (profileId !== '' && !parts.materials.materialProfileExists(profileId))) return [];
        const chats = sessionsState.sessions.filter(s => hasHistory(s) &&
          (!profileId || parts.materials.activeMaterialProfileId(s) === profileId));
        return searchMeetings(chats, query, parts.presentation.ui);
      }
      const query = typeof input === 'string' ? input.trim().toLowerCase() : '';
      if (!query) return [];
      const { ui } = parts.presentation;
      const matches = text => text?.toLowerCase().includes(query);
      return sessionsState.sessions.filter(session => hasHistory(session) && (
        matches(sessionTitle(ui, session)) || matches(session.notes) ||
        session.transcript?.some(line => matches(line.text)) ||
        session.messages.some(message => matches(chatMessageText(ui, selectedAnswer(message))))
      )).map(session => session.id);
    },
    'delete-history': async (payload) => {
      if (sessionsState.deletingHistory) return null;
      sessionsState.deletingHistory = true;
      try { return await deleteHistory(payload) ? parts.presentation.snapshot() : null; }
      finally { sessionsState.deletingHistory = false; }
    },
    'rename-session': async (payload) => { if(typeof payload==='string'&&payload.trim()){active().title=payload.trim().slice(0,120);delete active().titleKey;active().titleFromTranscript=false;}parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot(); },
    'new': handleNew,
    'close-chat': handleNew,
    'session': handleNew,
    'export': async () => {
      const s = active();
      try {
        const result = await dialog.showSaveDialog(parts.windows.dialogParent(), {
          title: parts.presentation.ui('Export chat'),
          defaultPath: `${sessionTitle(parts.presentation.ui, s).replace(/[/\\:]/g, '-')}.txt`,
          filters: [{ name: parts.presentation.ui('Text files'), extensions: ['txt'] }],
        });
        if (result.canceled) return parts.presentation.snapshot();
        const exportHeading = key => parts.presentation.ui(key).toLocaleUpperCase(settingsState.preferences.uiLocale);
        const messages = s.messages.map(m => {
          const label = exportHeading(m.role === 'user' ? 'User (chat export)' : 'Assistant (chat export)');
          return `${label}\n${chatMessageText(parts.presentation.ui, selectedAnswer(m))}`;
        });
        // Plain text exports use matching line numbers instead of internal model markers.
        const numbers = new Map(s.transcript.map((line, i) => [transcriptKey(line), i + 1]));
        const cited = new Set();
        const notes = (s.notes || '').replace(/\[\[T(\d+)\]\]/g, (_, ref) => {
          const number = numbers.get(s.notesTranscriptKeys?.[Number(ref) - 1]);
          if (!number) return '';
          cited.add(number);
          return '[' + number + ']';
        });
        const transcript = s.transcript.map((line, i) => {
          const marker = cited.has(i + 1) ? '[' + (i + 1) + '] ' : '';
          return marker + transcriptLine(parts.presentation.ui, line);
        }).join('\n');
        await fs.writeFile(result.filePath, [...messages, `${exportHeading('Notes')}\n${notes}`, `${exportHeading('Transcript')}\n${transcript}`].join('\n\n'));
      } catch (error) {
        throw new UiError('Could not export the chat. {detail}', {
          detail: errorNotice(error, 'Could not write changes to disk. Try again.'),
        }, { cause: error });
      }
      return parts.presentation.snapshot();
    },
  };

  return {
    activateSession, restoreActiveSession, seedPreview,
    active, newSession, sessionRecord, hasHistory, externalThread, isFreshChat,
    sessionSwitchLocked, sessionImages, actions,
  };
}

module.exports = { createSessions };
