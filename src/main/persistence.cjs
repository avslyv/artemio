const fs = require('node:fs/promises');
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
  const historyStore = new HistoryStore(dataDir, fs);

  Object.assign(persistenceState, { saveTimer: undefined, historyProblem: undefined });

  async function restoreHistory({ applicationAudio, systemLocale }) {
    persistenceState.readOnly = false;
    try {
      ({
        sessions: sessionsState.sessions, activeId: sessionsState.activeId, selectedProvider: providersState.selectedProvider, providerSelections: providersState.providerSelections, selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier,
        microphone: recordingState.microphone, audioPid: recordingState.audioPid, preferences: settingsState.preferences, modes: settingsState.modes, modeId: settingsState.modeId, contextItems: materialsState.contextItems, materialProfiles: materialsState.materialProfiles, quickReplyAttachments: attachmentsState.quickReplyAttachments,
        pendingKnowledgeRemovals: materialsState.pendingKnowledgeRemovals,
      } = await historyStore.load({ applicationAudio, systemLocale }));
    } catch (e) {
      persistenceState.readOnly = e.code !== 'ENOENT';
    }
  }

  function save() {
    if (persistenceState.readOnly) return;
    clearTimeout(persistenceState.saveTimer);
    persistenceState.saveTimer = setTimeout(() => void writeState(), 200);
  }

  function flush() {
    clearTimeout(persistenceState.saveTimer);
    persistenceState.saveTimer = undefined;
    return writeState();
  }

  async function writeState() {
    if (persistenceState.readOnly) return false;
    providersState.providerSelections[providersState.selectedProvider] = { selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier };
    try {
      await historyStore.write({
        sessions: sessionsState.sessions, activeId: sessionsState.activeId, selectedProvider: providersState.selectedProvider, providerSelections: providersState.providerSelections, selectedModel: providersState.selectedModel, selectedEffort: providersState.selectedEffort, selectedServiceTier: providersState.selectedServiceTier,
        microphone: recordingState.microphone, audioPid: recordingState.audioPid, preferences: settingsState.preferences, modes: settingsState.modes, modeId: settingsState.modeId, contextItems: materialsState.contextItems, materialProfiles: materialsState.materialProfiles, quickReplyAttachments: attachmentsState.quickReplyAttachments,
        pendingKnowledgeRemovals: [...materialsState.pendingKnowledgeRemovals],
      });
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

  return { save, flush, writeState, restoreHistory, historyStore };
}

module.exports = { createPersistence };
