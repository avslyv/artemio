const { HistoryStore } = require('./history-store.cjs');
const { textMessage } = require('../shared/i18n.js');
const { errorNotice } = require('../shared/errors.cjs');

function createPersistence({ dataDir }, parts) {
  const attachmentsState = parts.attachments.state;
  const materialsState = parts.materials.state;
  const persistenceState = parts.persistence.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const historyStore = new HistoryStore(dataDir);

  Object.assign(persistenceState, { saveTimer: undefined, historyProblem: undefined });

  async function restoreHistory({ applicationAudio, systemLocale }) {
    persistenceState.readOnly = false;
    try {
      ({
        recovery: persistenceState.previousRun,
        sessions: sessionsState.sessions, activeId: sessionsState.activeId, selectedProvider: providersState.selectedProvider, providerSelections: providersState.providerSelections, selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier,
        microphone: recordingState.microphone, audioPid: recordingState.audioPid, preferences: settingsState.preferences, modes: settingsState.modes, modeId: settingsState.modeId, contextItems: materialsState.contextItems, materialProfiles: materialsState.materialProfiles, quickReplyAttachments: attachmentsState.quickReplyAttachments,
        pendingKnowledgeRemovals: materialsState.pendingKnowledgeRemovals,
        memoryPolicies: materialsState.memoryPolicies,
      } = await historyStore.load({ applicationAudio, systemLocale }));
      const { preferences } = settingsState;
      if (preferences.startInStealthMode) {
        preferences.contentProtection = true;
        preferences.noFocusWhenPrivate = true;
      }
    } catch {
      persistenceState.readOnly = true;
    }
  }

  let lastWrite, queued;
  // Keep at most one waiting draft/stream snapshot. Explicit flushes (such
  // as pausing a recording) must always see the current state immediately.
  function checkpoint() {
    if (parts.lifecycle.state.quitting || persistenceState.readOnly) return false;
    if (!lastWrite) return flush();
    return queued ??= lastWrite.then(() => {
      queued = undefined;
      return checkpoint();
    });
  }

  function save() {
    // A continuous stream of tokens or keystrokes must not postpone saving.
    if (persistenceState.readOnly || persistenceState.saveTimer || parts.lifecycle.state.quitting) return;
    persistenceState.saveTimer = setTimeout(() => {
      persistenceState.saveTimer = undefined;
      void checkpoint();
    }, 200);
  }

  function flush() {
    clearTimeout(persistenceState.saveTimer);
    persistenceState.saveTimer = undefined;
    const writing = lastWrite = writeState();
    void writing.then(() => { if (lastWrite === writing) lastWrite = undefined; });
    return writing;
  }

  function commitEdits() {
    if (persistenceState.readOnly) return false;
    if (persistenceState.saveTimer || persistenceState.historyProblem) return flush();
    return queued ?? lastWrite ?? true;
  }

  async function writeState() {
    if (persistenceState.readOnly) return false;
    providersState.providerSelections[providersState.selectedProvider] = { selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier };
    try {
      const modified = await historyStore.write({
        recovery: parts.recovery.captureRecovery(),
        sessions: sessionsState.sessions, activeId: parts.sessions.historyActiveId(), selectedProvider: providersState.selectedProvider, providerSelections: providersState.providerSelections, selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier,
        microphone: recordingState.microphone, audioPid: recordingState.audioPid, preferences: settingsState.preferences, modes: settingsState.modes, modeId: settingsState.modeId, contextItems: materialsState.contextItems, materialProfiles: materialsState.materialProfiles, quickReplyAttachments: attachmentsState.quickReplyAttachments,
        pendingKnowledgeRemovals: materialsState.pendingKnowledgeRemovals,
        memoryPolicies: materialsState.memoryPolicies,
      }, { incremental: true });
      parts.sessions.historyMeaning.refresh(modified);
      if (persistenceState.historyProblem) {
        persistenceState.historyProblem = undefined;
        parts.presentation.update();
      }
      return true;
    } catch (error) {
      persistenceState.historyProblem = textMessage('Could not save history. {detail}', {
        detail: errorNotice(error, 'Could not write changes to disk. Try again.'),
      });
      parts.presentation.update();
      return false;
    }
  }

  async function closeHistory() {
    clearTimeout(persistenceState.saveTimer);
    parts.sessions.historyMeaning.stop();
    await historyStore.close();
  }

  return { save, flush, checkpoint, commitEdits, writeState, restoreHistory, historyStore, closeHistory };
}

module.exports = { createPersistence };
