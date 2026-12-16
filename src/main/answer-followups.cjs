const { performance } = require('node:perf_hooks');
const { newNotesTranscript } = require('../conversation/transcript-window.cjs');
const { planAutomaticReply } = require('../conversation/automatic-replies.cjs');

// Capture already waits for 900 ms of quiet before emitting speech end.
const DEFAULT_PAUSE_MS = 1100;
const MIN_PAUSE_MS = 850;
const MAX_PAUSE_MS = 1800;

function createAnswerFollowups(parts, ask) {
  const answersState = parts.answers.state;
  const attachmentsState = parts.attachments.state;
  const lifecycleState = parts.lifecycle.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;
  const speakingSources = new Set();
  const lastPause = new Map();
  const pauseBySource = new Map();
  let autoReplyTimer, pendingAutoReply, pendingNotesFor;
  let pauseElapsed = false;
  let speechRevision = 0;

  function cancelPause() {
    clearTimeout(autoReplyTimer);
    autoReplyTimer = null;
    pauseElapsed = false;
  }

  function clearAutoReply() {
    cancelPause();
    pendingAutoReply = null;
  }

  function resetAutoReply() {
    clearAutoReply();
    speakingSources.clear();
    lastPause.clear();
    pauseBySource.clear();
  }

  function waitForPause(source) {
    if (autoReplyTimer || pauseElapsed || speakingSources.size) return;
    autoReplyTimer = setTimeout(() => {
      autoReplyTimer = null;
      pauseElapsed = true;
      sendAutomaticReply();
    }, pauseBySource.get(source) ?? DEFAULT_PAUSE_MS);
  }

  function onSpeech(speaking, source = 'Computer') {
    const now = performance.now();
    if (speaking) {
      if (speakingSources.has(source)) return;
      const lastPauseAt = lastPause.get(source) ?? -Infinity;
      const gap = now - lastPauseAt;
      const pause = pauseBySource.get(source) ?? DEFAULT_PAUSE_MS;
      if (gap >= 0 && gap < pause) {
        const target = Math.max(MIN_PAUSE_MS, Math.min(MAX_PAUSE_MS, gap * 2 + 450));
        pauseBySource.set(source, Math.round(pause * 0.55 + target * 0.45));
      }
      speakingSources.add(source);
      lastPause.delete(source);
      speechRevision++;
      cancelPause();
      if (source === 'Computer') recordingState.audio.stopVoice?.();
      return;
    }
    if (!speakingSources.delete(source) && lastPause.has(source)) return;
    lastPause.set(source, now);
    if (recordingState.listening && settingsState.preferences.autoReply) waitForPause(source);
  }

  function sendAutomaticReply() {
    if (!pendingAutoReply || answersState.busy || answersState.requesting || attachmentsState.capturing || !automaticSpeechReady()) return;
    const turn = pendingAutoReply;
    const session = parts.sessions.active();
    if (session?.id !== turn.sessionId) {
      clearAutoReply();
      return;
    }
    const sent = new Set(session.sentTranscriptKeys);
    const entries = new Set([...turn.entries].filter(id => !sent.has(id)));
    const plan = entries.size && planAutomaticReply(session, entries);
    if (plan?.awaitContinuation) {
      cancelPause();
      return;
    }
    if (!plan) {
      clearAutoReply();
      return;
    }
    const autoReply = { turn, end: plan.end, entryCount: turn.entries.size, revision: speechRevision };
    void ask({ kind: 'auto-reply' }, [], { automatic: true, autoReply }).catch(error => {
      for (const id of entries) turn.entries.delete(id);
      if (pendingAutoReply === turn && !turn.entries.size) clearAutoReply();
      parts.presentation.report(error);
    });
  }

  function automaticSpeechReady() {
    return pauseElapsed && !speakingSources.size && !lifecycleState.quitting && settingsState.preferences.autoReply && recordingState.listening &&
      providersState.connected && !recordingState.audioBusy && !parts.recording.pendingAudio();
  }

  async function updateNotesAfterSession() {
    const session = parts.sessions.active();
    if (lifecycleState.quitting || !settingsState.preferences.autoNotes || !providersState.connected || !newNotesTranscript(session).length) return;
    if (answersState.busy || answersState.requesting) {
      pendingNotesFor = session.id;
      return;
    }
    await ask({ kind: 'notes', newNotesOnly: true }, [], { automatic: !windowsState.win.isVisible(), keepView: true });
  }

  function sendPendingNotes() {
    if (lifecycleState.quitting || !pendingNotesFor || answersState.busy || answersState.requesting) return;
    const sessionId = pendingNotesFor;
    clearPendingNotes();
    if (sessionsState.activeId === sessionId) {
      void updateNotesAfterSession().catch(error => parts.presentation.report(error));
    }
  }

  function queueTranscript(sessionId, entryId, item) {
    if (!settingsState.preferences.autoReply || !recordingState.listening || recordingState.audioBusy ||
        sessionId !== sessionsState.activeId || !['Me', 'Computer'].includes(item.source) || item.duringVoicePlayback || !item.text.trim()) return;
    if (pendingAutoReply?.sessionId !== sessionId) pendingAutoReply = { sessionId, entries: new Set() };
    pendingAutoReply.entries.add(entryId);
    // Older capture helpers may provide a microphone transcript without activity events.
    waitForPause(item.source);
    sendAutomaticReply();
  }

  function consumeAutomaticReply({ turn, entryCount, revision }) {
    if (pendingAutoReply !== turn || turn.sessionId !== sessionsState.activeId || turn.entries.size !== entryCount ||
        revision !== speechRevision || !automaticSpeechReady()) return false;
    clearAutoReply();
    return true;
  }

  function clearPendingNotes() { pendingNotesFor = null; }

  return {
    clearAutoReply, resetAutoReply, onSpeech, sendAutomaticReply, queueTranscript, consumeAutomaticReply,
    updateNotesAfterSession, clearPendingNotes, hasPendingNotes: () => !!pendingNotesFor, sendPendingNotes,
  };
}

module.exports = { createAnswerFollowups };
