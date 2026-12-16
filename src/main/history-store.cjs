const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { storePrompts, restorePrompts, PROFILE_VERSION } = require('../conversation/prompt-profile.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { finishAnswer } = require('../conversation/answer-versions.cjs');
const { restoreTranscriptLabels } = require('../conversation/transcript-window.cjs');
const { PROVIDERS } = require('../providers/catalog.cjs');
const { restorePreferences } = require('./preferences.cjs');

const CONVERSATION_VERSION = 2;

function upgradeConversation(session) {
  if (session.conversationVersion === CONVERSATION_VERSION) return;
  // A legacy session could have two independent threads. Only the last assistant
  // turn decides which thread gets the next message, even if a draft follows.
  if (session.transcriptThreadId) {
    for (let index = session.messages.length - 1; index >= 0; index--) {
      const message = session.messages[index];
      if (message.role !== 'assistant') continue;
      if (message.kind === 'latest') session.threadId = session.transcriptThreadId;
      break;
    }
  }
  session.conversationVersion = CONVERSATION_VERSION;
  delete session.transcriptThreadId;
}

function restoreSession(session) {
  const records = items => Array.isArray(items) && items.every(item => item && typeof item === 'object' && !Array.isArray(item));
  if (!records(session?.messages) || !records(session.transcript ?? []) || !records(session.transcriptReplies ?? [])) {
    throw new Error('Invalid saved conversation.');
  }
  session.transcript ??= [];
  upgradeConversation(session);
  const project = session.codexProject;
  if (project) {
    // The old voice flag was not a choice to skip confirmation for all requests.
    const folders = Array.isArray(project.folders) ? project.folders : [{ path: project.folder, identity: project.identity }];
    const valid = folders.filter(entry => typeof entry?.path === 'string' && typeof entry.identity === 'string');
    if (valid.length) session.codexProject = {
      folders: valid, withoutConfirmation: Array.isArray(project.folders) && project.withoutConfirmation === true,
    };
    else delete session.codexProject;
  }
  session.attachments ||= [];
  session.sentTranscriptKeys ||= [];
  restoreTranscriptLabels(session);
  // Restore version selection only after resolving the original thread.
  for (const messages of [session.messages, session.transcriptReplies || []]) {
    for (const [index, message] of messages.entries()) {
      if (message?.state === 'working') finishAnswer(messages, index, 'interrupted');
    }
  }
}

function quickReplySlots(saved) {
  const slots = Array.isArray(saved) ? saved : [];
  return QUICK_REPLY_PROMPTS.map((_, index) => Array.isArray(slots[index]) ? slots[index] : []);
}

class HistoryStore {
  #writes = Promise.resolve();
  #loadError;

  constructor(directory, fileSystem = fs) {
    this.fileSystem = fileSystem;
    this.file = path.join(directory, 'history.json');
    this.temporary = path.join(directory, 'history.tmp');
  }

  async load(options) {
    // Never replace an unreadable history with the empty startup state.
    this.#loadError = new Error('History is still loading.');
    try {
      const content = await this.fileSystem.readFile(this.file, 'utf8');
      const state = this.#restore(JSON.parse(content), options);
      this.#loadError = undefined;
      return state;
    } catch (error) {
      this.#loadError = error.code === 'ENOENT' ? undefined : error;
      throw error;
    }
  }

  #restore(saved, { applicationAudio, systemLocale = 'en' }) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
        (Object.hasOwn(saved, 'sessions') && !Array.isArray(saved.sessions))) {
      throw new Error('Invalid saved history.');
    }
    if (saved.promptProfile != null && saved.promptProfile.version !== PROFILE_VERSION) {
      throw new Error('Unsupported prompt profile version.');
    }
    const preferences = restorePreferences(saved.preferences, systemLocale);
    const modes = restorePrompts(saved, preferences);
    const contextItems = Array.isArray(saved.contextItems) ? saved.contextItems : [];
    restoreModeContext(modes, contextItems);
    const materialProfiles = Array.isArray(saved.materialProfiles) ? saved.materialProfiles : [];
    const pendingKnowledgeRemovals = new Set(Array.isArray(saved.pendingKnowledgeRemovals)
      ? saved.pendingKnowledgeRemovals.filter(id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id))
      : []);

    const sessions = saved.sessions || [];
    for (const session of sessions) restoreSession(session);

    return {
      sessions, modes, contextItems, materialProfiles, pendingKnowledgeRemovals,
      activeId: saved.activeId,
      modeId: saved.modeId || 'general',
      preferences,
      selectedProvider: PROVIDERS.some(({ id }) => id === saved.selectedProvider) ? saved.selectedProvider : 'codex',
      providerSelections: saved.providerSelections || {},
      selectedModel: saved.selectedModel || '',
      selectedEffort: saved.selectedEffort || 'low',
      selectedServiceTier: saved.selectedServiceTier || 'default',
      microphone: saved.microphone || '',
      audioPid: applicationAudio ? saved.audioPid || '' : '',
      quickReplyAttachments: quickReplySlots(saved.quickReplyAttachments),
    };
  }

  async write(state) {
    if (this.#loadError) throw this.#loadError;
    const content = JSON.stringify(storePrompts(state));
    const pending = this.#writes.then(async () => {
      await this.fileSystem.writeFile(this.temporary, content, { mode: 0o600 });
      await this.fileSystem.rename(this.temporary, this.file);
    });
    this.#writes = pending.catch(() => {});
    await pending;
  }
}

function restoreModeContext(modes, contextItems) {
  // Earlier builds saved background and files inside each mode.
  function add(name, text, id = randomUUID()) {
    contextItems.push({ id, name, text, kind: 'text', chars: text.length, updatedAt: Date.now(), enabled: false });
  }
  for (const mode of modes) {
    const background = mode.context?.trim();
    if (background) add(`${mode.name} background`, background);
    for (const file of mode.files || []) add(file.name, file.text, file.id || undefined);
    mode.context = '';
    mode.files = [];
  }
}

module.exports = { HistoryStore };
