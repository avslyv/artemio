const { responseStatistics } = require('../conversation/response-statistics.cjs');
const { usageStatistics } = require('../conversation/request-usage.cjs');
const { canvasImageIds } = require('../conversation/note-files.cjs');
const { searchMeetings, fold } = require('../conversation/meeting-search.cjs');
const { createHistoryMeaning } = require('./history-meaning.cjs');
const { searchTerm } = require('./history-search.cjs');
const { transcriptKey } = require('../conversation/transcript-groups.cjs');
const { selectedAnswer } = require('../conversation/answer-versions.cjs');
const { branchFamily, branchMessages, canBranchAt } = require('../conversation/branches.cjs');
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
  const meaning = createHistoryMeaning(parts);
  const settingsState = parts.settings.state;

  Object.assign(sessionsState, {
    activeId: undefined,
    sessions: [],
    deletingHistory: false,
  });

  // Only regular chats belong to the collection used by autosave, search,
  // exports and audio recovery. Keep the last regular selection for restart.
  let incognito;
  const sessionById = id => incognito && incognito.session.id === id
    ? incognito.session : sessionsState.sessions.find(session => session.id === id);
  const active = () => sessionById(sessionsState.activeId);
  function historyActiveId() {
    if (!incognito) return sessionsState.activeId;
    return sessionsState.sessions.find(session => session.id === incognito.previousId)?.id ?? sessionsState.sessions[0]?.id;
  }

  function externalThread(session, provider) {
    const id = session[`${provider}Target`]?.id || session.providerState?.[provider]?.threadId;
    return provider === 'claude' ? claudeSessionId(id) : codexThreadId(id || session.threadId);
  }

  function hasHistory(session) {
    if (session.incognito) return false;
    return session.title !== EMPTY_TITLE || session.messages.length || session.transcript.length ||
      session.agenda?.length || session.notes || session.noteFiles?.length || session.draft || session.teleprompter?.text || session.attachments?.length || session.threadId || session.codexProject ||
      linkedChatProvider(session) || externalThread(session, 'codex') || externalThread(session, 'claude');
  }

  const sessionSwitchLocked = ({ allowPendingAudio = false } = {}) =>
    answersState.busy || answersState.requesting || attachmentsState.capturing || recordingState.audioBusy ||
    providersState.connecting || (!allowPendingAudio && parts.recording.pendingAudio());

  function isFreshChat() {
    const session = active();
    if (!session) return session;
    if (session.incognito || session.agenda?.length || session.messages.length || session.transcript.length || session.threadId) return false;
    return !(linkedChatProvider(session) || session.notes || session.noteFiles?.length || session.teleprompter?.text || session.codexProject);
  }

  function newSession(session = sessionRecord(settingsState.modeId)) {
    if (!session.incognito) sessionsState.sessions.unshift(session);
    activateSession(session);
    return session;
  }

  // Streaming updates reuse the same tree. New chats extend the list, while
  // deletion, restore and import replace it. Titles are read from live records.
  let branchCache;
  function currentBranches(current) {
    if (!current || current.incognito) return [];
    const { sessions } = sessionsState;
    if (branchCache?.current !== current || branchCache.sessions !== sessions || branchCache.size !== sessions.length) {
      branchCache = { current, sessions, size: sessions.length, family: branchFamily(sessions, current) };
    }
    return branchCache.family;
  }

  function branchRecord(source, messageIndex) {
    // A provider thread already knows the rest of the conversation. Start
    // with an empty route so the first send replays only the local prefix.
    const session = sessionRecord(parts.settings.currentMode().id);
    const used = new Set(currentBranches(source).map(({ chat }) => chat.branch?.number));
    used.add(source.branch?.number);
    let number = 1;
    while (used.has(number)) number++;
    session.branch = { sessionId: source.id, messageIndex, number };
    session.messages = branchMessages(source.messages, messageIndex);
    const { ui } = parts.presentation;
    const question = session.messages.findLast(message => message.role === 'user' && !message.transcriptQuote);
    const title = (question && chatMessageText(ui, question)?.trim()) || sessionTitle(ui, source) || ui(EMPTY_TITLE);
    session.title = ui('Branch {number} · {title}', { number, title: title.replace(/\s+/g, ' ') }).slice(0, 120).toWellFormed();
    session.materialProfileId = parts.materials.activeMaterialProfileId(source);
    if (source.codeLanguage) session.codeLanguage = source.codeLanguage;
    const provider = providersState.selectedProvider;
    if (isDirectProvider(provider)) {
      session.apiSelection = { provider, model: parts.providers.answerSettings(source).selectedModel };
    } else {
      const home = parts.providers.profileChoice(provider, source);
      if (home) session.profileChoices = { [provider]: home };
      if (provider === 'antigravity') session.answerProvider = provider;
    }
    return session;
  }

  function activateSession(session) {
    const previous = active();
    const changed = sessionsState.activeId !== session.id;
    if (changed) {
      parts.tracker.reset();
      parts.backgroundTasks.cancelTools();
      parts.webhooks.reset();
      parts.answers.cancelRunCode();
      if (previous?.incognito) {
        parts.attachments.clearFileMentionSearch();
        parts.teleprompter.discard(previous);
        parts.answers.clearPendingNotes();
        parts.answers.resetAutoReply();
        parts.answers.stopAnswerVoice();
      } else if (previous) parts.persistence.historyStore.markChanged(previous);
      incognito = session.incognito ? { session, previousId: historyActiveId() } : undefined;
      recordingState.audio?.discardRefinement?.();
      recordingState.audioProcessingStatus = '';
    }
    if (previous?.codexTarget && previous !== session) {
      void providersState.codex.releaseCodexThread?.(previous.codexTarget.id);
    }
    // New links and older records inherited the last local mode. An explicit Plain choice stores false.
    if (session.codexTarget && session.codexModeSelected === undefined) {
      session.modeId = 'general';
      session.materialProfileId ??= GLOBAL_MATERIAL_PROFILE;
      session.codexModeSelected = true;
    }
    sessionsState.activeId = session.id;
    if (previous && changed && parts.screenContext.enabled()) parts.screenContext.refresh();
    settingsState.modeId = session.modeId || settingsState.modeId;
  }

  function restoreActiveSession({ newChat = false } = {}) {
    const session = active() || sessionsState.sessions[0];
    if (!session) return newSession();
    if (newChat && (hasHistory(session) || session.pendingAudio?.length || session.endedAt || session.listenedMs)) {
      const fresh = sessionRecord(session.modeId || settingsState.modeId);
      fresh.materialProfileId = parts.materials.activeMaterialProfileId(session);
      // The saved chat was never opened in this process, so there is no
      // provider thread or screen context to detach from it.
      sessionsState.activeId = undefined;
      return newSession(fresh);
    }
    activateSession(session);
    return session;
  }

  function seedPreview() {
    const { question, introduction, heading, steps, closing } = require('../conversation/preview.json');
    const outline = steps.map((step, index) => `${index + 1}. ${step}`).join('\n');
    const text = [introduction, `**${heading}**`, outline, closing].join('\n\n');
    // The fixture can be launched with an existing profile, which is saved on exit.
    const current = active();
    const { messages } = current;
    if (messages.length === 2 && messages[0].text === question && messages[1].text === text) return;
    const preview = hasHistory(current) ? newSession() : current;
    preview.messages = [
      { role: 'user', text: question },
      { role: 'assistant', state: 'completed', text },
    ];
  }

  function sessionImages(session) {
    return [...(session.attachments || []).filter(item => item.kind !== 'document'), ...session.messages.flatMap(message => message.images || []),
      ...(session.lastPreparedRequest?.images || []), ...(session.lastPreparedRequest?.transcribedImages || [])];
  }

  async function handleDelete(payload, name) {
    if (sessionsState.deletingHistory || lifecycleState.quitting) return null;
    let branch;
    if (name === 'delete-branch') {
      const current = active();
      if (!current || current.id !== payload?.sessionId || sessionSwitchLocked()) return null;
      branch = currentBranches(current).find(({ chat, depth }) => depth > 0 && chat.id === payload.branchId)?.chat;
      if (!branch) return null;
    }
    sessionsState.deletingHistory = true;
    try {
      const removed = await deleteHistory(branch ? [branch.id] : payload, branch);
      return removed ? parts.presentation.snapshot() : null;
    } finally { sessionsState.deletingHistory = false; }
  }

  async function deleteHistory(ids, branchChat) {
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('Select chats to delete.');
    const selected = new Set(ids);
    const checkActive = () => {
      if (selected.has(sessionsState.activeId) && parts.providers.profileChangeLocked()) throw new Error('Finish the answer and stop recording before deleting the current chat.');
    };
    checkActive();
    const count = sessionsState.sessions.filter(session => selected.has(session.id)).length;
    if (!count) throw new Error('Chat not found.');
    const current = active();
    const { ui } = parts.presentation;
    const owner = branchChat ? parts.windows.state.win : parts.windows.dialogParent();
    const detail = branchChat ? ui('This chat, its notes and its transcript will be deleted from Artёmio. Other branches will be kept.')
      : ui('This will delete the selected chats ({count}) along with their notes and transcripts in Artёmio.', {count});
    const synced = parts.sync.syncStatus().enabled && sessionsState.sessions.some(chat => selected.has(chat.id) && !chat.syncLocalOnly);
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning',
      message: branchChat ? ui('Delete branch “{title}”?', { title: sessionTitle(ui, branchChat) }) : ui('Delete chats from Artёmio history?'),
      detail: synced ? detail + '\n\n' + ui('Synced chats will also be deleted on your other devices.') : detail,
      buttons: [ui('Cancel'), ui('Delete')], defaultId: 0, cancelId: 0,
    });
    if (response !== 1 || lifecycleState.quitting) return false;
    if (branchChat && (current !== active() || sessionSwitchLocked())) return false;
    checkActive();

    const previous = sessionsState.sessions.slice();
    const deleted = previous.filter(session => selected.has(session.id));
    if (!deleted.length) return false;
    const previousId = sessionsState.activeId;
    const previousChoice = parts.providers.profileChoice(providersState.selectedProvider);
    const replacingActive = deleted.some(session => session.id === sessionsState.activeId);
    const parent = branchChat && sessionById(branchChat.branch.sessionId);
    const previousLinks = new Map();
    if (parent) {
      // Only the prefix up to the earlier fork is shared with the grandparent.
      for (const chat of previous) {
        if (chat.branch?.sessionId !== branchChat.id) continue;
        previousLinks.set(chat, chat.branch);
        chat.branch = {
          ...chat.branch, sessionId: parent.id,
          messageIndex: Math.min(chat.branch.messageIndex, branchChat.branch.messageIndex),
        };
        parts.persistence.historyStore.markChanged(chat);
      }
    }
    if (replacingActive) {
      answersState.requesting = true;
      // activateSession needs the outgoing chat to clear screen history and release its Codex thread.
      if (parent) activateSession(parent);
      else newSession();
    }
    sessionsState.sessions = sessionsState.sessions.filter(session => !selected.has(session.id));
    // Persist the removal before removing the image files referenced by the old history.
    if (!await parts.persistence.writeState()) {
      for (const [chat, link] of previousLinks) {
        chat.branch = link;
        parts.persistence.historyStore.markChanged(chat);
      }
      const restored = new Map([...previous, ...sessionsState.sessions].map(session => [session.id, session]));
      sessionsState.sessions = [...restored.values()];
      if (replacingActive) {
        const replacement = active();
        activateSession(restored.get(previousId));
        if (!parent) sessionsState.sessions = sessionsState.sessions.filter(session => session !== replacement);
        answersState.requesting = false;
      }
      parts.persistence.save();
      throw new Error('Could not delete chats from history.');
    }
    if (replacingActive) {
      recordingState.sessionRunning = false;
      parts.answers.clearPendingNotes();
      parts.answers.clearAutoReply();
      parts.windows.navigateToChat();
      try { await connectForSession(active(), previousChoice); }
      finally { answersState.requesting = false; }
    }
    parts.presentation.update();
    deleted.forEach(parts.teleprompter.discard);
    await parts.recording.discardPendingAudio(deleted);
    const imageDir = path.join(dataDir, 'images');
    const imagePaths = chat => [
      ...sessionImages(chat).map(image => image.path),
      ...canvasImageIds(chat.noteFiles).map(id => path.join(imageDir, id + '.png')),
    ];
    const inUse = new Set([...sessionsState.sessions.flatMap(imagePaths), ...attachmentsState.quickReplyAttachments.flat().map(image => image.path)]);
    const unused = new Set(deleted.flatMap(imagePaths));
    for (const file of unused) {
      if (typeof file === 'string' && path.dirname(file) === imageDir && !inUse.has(file)) {
        await fs.rm(file, {force:true}).catch(error => parts.presentation.report(error, 'Could not delete the attachment.'));
      }
    }
    return true;
  }

  async function connectForSession(session, previousChoice) {
    const provider = chatProvider(session);
    if (provider && provider !== providersState.selectedProvider) {
      await parts.providers.switchProvider(provider, { background: isDirectProvider(provider) });
    } else if (!await parts.providers.reconnectForChat(previousChoice) && providersState.connected && provider === 'codex') {
      await parts.providers.refreshCodexChatModel(session);
    }
  }

  async function handleNew(payload, name) {
    const closing = name === 'close-chat';
    const switching = name === 'session';
    const branching = name === 'branch-chat';
    const privateChat = name === 'new-incognito';
    if (closing && payload !== sessionsState.activeId) return parts.presentation.snapshot();
    if (name === 'new' && isFreshChat() && !payload?.force) return parts.windows.navigateToChat();
    const source = active();
    if (branching && (!source || source.incognito || source.id !== payload?.sessionId || lifecycleState.quitting ||
        !canBranchAt(source, payload.messageIndex))) return false;
    if (sessionSwitchLocked({ allowPendingAudio: closing })) throw new Error('Wait for the current answer or transcription to finish before changing sessions.');
    const s = privateChat ? { ...sessionRecord(settingsState.modeId), incognito: true, materialProfileId: parts.materials.activeMaterialProfileId() }
      : switching ? sessionsState.sessions.find(s => s.id === payload)
      : branching ? branchRecord(source, payload.messageIndex) : undefined;
    if (switching && !s) throw new Error('Chat not found.');
    const previousChoice = parts.providers.profileChoice(providersState.selectedProvider);
    answersState.requesting = true; presentationState.problem = ''; parts.presentation.update();
    try {
      await recordingState.audio.stop();
      recordingState.sessionRunning = false;
      if (branching && (source !== active() || lifecycleState.quitting)) return false;
      if (!switching) newSession(s);
      else {
        if (!sessionsState.sessions.includes(s)) throw new Error('Chat not found.');
        activateSession(s);
      }
      await connectForSession(s, previousChoice);
      parts.windows.navigateToChat();
    } finally { answersState.requesting = false; parts.persistence.save(); parts.presentation.update(); }
    return parts.presentation.snapshot();
  }

  async function searchableChats(query, profileId) {
    const { historyStore } = parts.persistence;
    const term = searchTerm(query);
    const indexed = term && await historyStore.candidates(query).catch(() => null);
    // The title is localized on demand. Newly created and edited chats may
    // still be waiting for the debounce timer or a database commit.
    return sessionsState.sessions.filter(s => hasHistory(s) &&
      (!profileId || parts.materials.activeMaterialProfileId(s) === profileId) &&
      (!indexed || s.id === sessionsState.activeId || !historyStore.isSaved(s) || indexed.has(s.id) ||
        fold(sessionTitle(parts.presentation.ui, s) || '').includes(term)));
  }

  function exportText(s) {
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
    const files = (s.noteFiles || []).map(file => `${file.name}.${file.format}\n${file.text}`);
    return [...messages, `${exportHeading('Notes')}\n${notes}`, ...files, `${exportHeading('Transcript')}\n${transcript}`].join('\n\n');
  }

  const actions = {
    'save-teleprompter': payload => {
      const session = active();
      if (!session || session.id !== payload?.sessionId || lifecycleState.quitting || typeof payload.text !== 'string') return false;
      if (payload.text.length > 100_000) throw new UiError('Use a shorter excerpt of up to 100,000 characters.');
      const layout = parts.teleprompter.saveDocuments(session, payload);
      if (payload.text.trim()) session.teleprompter = { text: payload.text, open: payload.open === true, ...layout };
      else delete session.teleprompter;
      parts.persistence.save();
      return true;
    },
    'usage-statistics': input => {
      const included = new Set(Array.isArray(input?.ids) ? input.ids : []);
      return usageStatistics(sessionsState.sessions.filter(session => included.has(session.id)), input?.days);
    },
    'response-statistics': ids => {
      if (!Array.isArray(ids)) return [];
      const included = new Set(ids);
      return responseStatistics(sessionsState.sessions.filter(session => included.has(session.id)));
    },
    'search-history': async input => {
      if (input?.semantic === true) {
        const { query, profileId = '' } = input;
        if (typeof query !== 'string' || !query.trim() || (profileId && !parts.materials.materialProfileExists(profileId))) {
          meaning.cancel();
          return { hits: [] };
        }
        const eligible = chat => hasHistory(chat) && (!profileId || parts.materials.activeMaterialProfileId(chat) === profileId);
        const chats = sessionsState.sessions.filter(eligible);
        return meaning.search(chats, query.trim(), () => new Set(sessionsState.sessions.filter(eligible)));
      }
      if (typeof input?.query === 'string') {
        meaning.cancel();
        const { query, profileId } = input;
        if (!query.trim() || (profileId !== '' && !parts.materials.materialProfileExists(profileId))) return [];
        const chats = await searchableChats(query, profileId);
        return searchMeetings(chats, query, parts.presentation.ui);
      }
      const query = typeof input === 'string' ? input.trim().toLowerCase() : '';
      if (!query) return [];
      const { ui } = parts.presentation;
      const matches = text => text?.toLowerCase().includes(query);
      const chats = await searchableChats(query);
      return chats.filter(session => (
        matches(sessionTitle(ui, session)) || matches(session.notes) ||
        session.noteFiles?.some(file => matches(file.name + '.' + file.format) || matches(file.text)) ||
        session.transcript?.some(line => matches(line.text)) ||
        session.messages.some(message => matches(chatMessageText(ui, selectedAnswer(message))))
      )).map(session => session.id);
    },
    'delete-history': handleDelete,
    'delete-branch': handleDelete,
    'rename-session': async (payload) => { if(typeof payload==='string'&&payload.trim()){active().title=payload.trim().slice(0,120);delete active().titleKey;active().titleFromTranscript=false;}parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot(); },
    'new': handleNew,
    'new-incognito': handleNew,
    'branch-chat': handleNew,
    'close-chat': handleNew,
    'session': handleNew,
    'export': async () => {
      const s = active();
      if (s.incognito) return false;
      try {
        const result = await dialog.showSaveDialog(parts.windows.dialogParent(), {
          title: parts.presentation.ui('Export chat'),
          defaultPath: `${sessionTitle(parts.presentation.ui, s).replace(/[/\\:]/g, '-')}.txt`,
          filters: [{ name: parts.presentation.ui('Text files'), extensions: ['txt'] }],
        });
        if (result.canceled) return parts.presentation.snapshot();
        await fs.writeFile(result.filePath, exportText(s));
      } catch (error) {
        throw new UiError('Could not export the chat. {detail}', {
          detail: errorNotice(error, 'Could not write changes to disk. Try again.'),
        }, { cause: error });
      }
      return parts.presentation.snapshot();
    },
  };

  return {
    activateSession, restoreActiveSession, seedPreview, historyMeaning: meaning,
    active, sessionById, historyActiveId, newSession, sessionRecord, hasHistory, externalThread, isFreshChat,
    sessionSwitchLocked, currentBranches, sessionImages, exportText, actions,
  };
}

module.exports = { createSessions };
