const { validSuggestions } = require('../shared/answer-voice.js');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { chatMessageText, sessionTitle } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { THEME_NAME_LIMIT, themeNameKey } = require('../shared/themes.js');
const { restorePreferences, readStartupView, DEFAULT_SHORTCUTS } = require('./preferences.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { ATTACHED_TEXT_LIMIT } = require('../conversation/session-request.cjs');
const { defaultModes, SHARED_PROMPT_DEFAULTS } = require('../conversation/mode-presets.cjs');
const { storePrompts, restorePrompts, PROFILE_VERSION } = require('../conversation/prompt-profile.cjs');
const { coveredNotesKeys, transcriptKey } = require('../conversation/transcript-window.cjs');
const { markEdit } = require('../prompts/overrides.cjs');
const { compileVocabulary } = require('../speech/vocabulary.cjs');
const { MEMORY_LIMIT } = require('../knowledge/library.cjs');
const { ensureAgendaIds } = require('./meeting-tracker.cjs');
const { validFolderPath } = require('../knowledge/folders.cjs');
const { noteFile, canvasImageIds } = require('../conversation/note-files.cjs');

const FORMAT = 'artemio';
const VERSION = 1;
const builtinIds = new Set(defaultModes().map(mode => mode.id));
const sections = ['settings', 'shortcuts', 'prompts', 'replies', 'materials'];

function check(valid) {
  if (!valid) throw new UiError('Invalid Artёmio JSON file.');
}

function record(value) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}

function list(value, limit = 100000) {
  check(Array.isArray(value) && value.length <= limit);
  return value;
}

function string(value, limit = 20000000) {
  check(typeof value === 'string' && value.length <= limit);
  return value;
}

function strings(input, fields, limit) {
  const values = {};
  for (const key of fields) if (input[key] !== undefined) values[key] = string(input[key], limit);
  return values;
}

// Both directions use the same allowlist. In particular, never transfer local paths,
// provider sessions, prepared prompts, permissions or a renderer-supplied preview.
function files(items, image) {
  return list(items ?? [], 1000).map(item => {
    const name = string(record(item).name ?? 'Screen', 1024);
    if (item.kind === 'document') return { kind: 'document', name, text: string(item.text) };
    return {
      kind: 'image', name, source: ['quick-reply', 'screen'].includes(item.source) ? item.source : 'file',
      ...strings(item, ['text']), image: image(item),
    };
  });
}

function codeHistory(input) {
  const result = {};
  for (const [index, history] of Object.entries(record(input))) {
    check(/^\d{1,6}$/.test(index));
    const versions = list(record(history).versions, 1000).map(version => ({
      language: string(record(version).language, 100), code: string(version.code),
    }));
    check(Number.isInteger(history.selected) && history.selected >= 0 && history.selected <= versions.length);
    result[index] = { versions, selected: history.selected };
  }
  return result;
}

function portableTeleprompter(input) {
  if (input == null) return;
  const text = string(record(input).text, 100_000);
  // PDF references and page layout belong to the original profile.
  if (text.trim()) return { text, open: input.open === true };
}

function chatData(chat, image, ui, withDocuments = false) {
  record(chat);
  const transcript = list(chat.transcript ?? []).map(line => {
    check(['Me', 'Computer'].includes(record(line).source));
    const text = string(line.text);
    const entry = { id: string(ui ? transcriptKey(line) : line.id, 65536), source: line.source, text };
    if (line.duringVoicePlayback === true) entry.duringVoicePlayback = true;
    for (const field of ['at', 'speaker', 'seconds', 'duration']) {
      if (Number.isFinite(line[field])) entry[field] = line[field];
    }
    if (line.duringVoicePlayback === true) entry.duringVoicePlayback = true;
    return { ...entry, ...strings(line, ['originalText', 'engine']) };
  });
  const message = (item, version = false) => {
    check(['user', 'assistant'].includes(record(item).role));
    const row = {
      role: item.role, text: string(ui ? chatMessageText(ui, item) : item.text),
      ...strings(item, ['model', 'provider', 'kind'], 512),
      ...strings(item, ['transcriptEntry'], 65536),
    };
    if (item.role === 'assistant') {
      row.state = ['failed', 'interrupted', 'working'].includes(item.state)
        ? (item.state === 'failed' ? 'failed' : 'interrupted') : 'completed';
    }
    if (typeof item.detectedQuestion === 'string' && Number.isInteger(item.questionConfidence) &&
        item.questionConfidence >= 0 && item.questionConfidence <= 100) {
      row.detectedQuestion = item.detectedQuestion;
      row.questionConfidence = item.questionConfidence;
    }
    if (item.role === 'assistant' && Array.isArray(item.suggestions)) {
      check(validSuggestions(item.suggestions));
      row.suggestions = item.suggestions.slice();
      if (typeof item.rawText === 'string') row.rawText = string(item.rawText);
    }
    if (item.live === true) row.live = true;
    if (item.transcriptQuote === true) row.transcriptQuote = true;
    if (item.codeVersions) row.codeVersions = codeHistory(item.codeVersions);
    if (withDocuments && item.role === 'user' && item.sentDocuments?.length) {
      row.sentDocuments = list(item.sentDocuments, 1000).map(doc =>
        ({ name: string(record(doc).name, 1024), text: string(doc.text, ATTACHED_TEXT_LIMIT) }));
      check(row.sentDocuments.reduce((sum, doc) => sum + doc.text.length, 0) <= ATTACHED_TEXT_LIMIT);
    }
    if (item.images?.length) {
      row.images = files(item.images, image);
      check(row.images.every(file => file.kind === 'image'));
    } else if (ui && item.image) {
      // Older versions kept one screenshot inline instead of a file reference.
      row.images = files([{ source: 'screen', inline: item.image }], image);
    }
    if (!version && item.answerVersions) {
      row.answerVersions = list(item.answerVersions, 1000).map(answer => message(answer, true));
      const index = item.selectedAnswerVersion;
      if (Number.isInteger(index) && index >= 0 && index < row.answerVersions.length) row.selectedAnswerVersion = index;
    }
    return row;
  };
  return {
    title: string(ui ? sessionTitle(ui, chat) : chat.title, 4096),
    createdAt: Number.isFinite(chat.createdAt) ? chat.createdAt : Date.now(),
    listenedMs: Number.isFinite(chat.listenedMs) ? chat.listenedMs : 0,
    ...strings(chat, ['codeLanguage'], 100),
    modeId: string(chat.modeId ?? 'general', 128), materialProfileId: string(chat.materialProfileId ?? 'global', 128),
    messages: list(chat.messages).map(item => message(item)), transcript,
    agenda: ensureAgendaIds(list(chat.agenda ?? [], 60).map(row => ({
      stage: string(record(row).stage, 300), text: string(row.text, 300), done: row.done === true,
      manual: row.manual === true, ...strings(row, ['id'], 128), ...strings(row, ['source'], 65536),
    }))),
    transcriptReplies: list(chat.transcriptReplies ?? []).map(item => message(item)),
    notes: string(chat.notes ?? ''), draft: string(chat.draft ?? ''),
    noteFiles: list(chat.noteFiles ?? []).map(value => {
      const file = noteFile(value, { mapImage: id => image({ kind: 'canvas', image: id }) });
      check(file);
      return file;
    }),
    teleprompter: portableTeleprompter(chat.teleprompter),
    notesTranscriptKeys: list(ui ? coveredNotesKeys(chat) : chat.notesTranscriptKeys ?? []).map(key => string(key, 65536)),
    attachments: files(chat.attachments, image),
  };
}

function portableChats(source, image, ui) {
  const chats = list(source, 10000).map(chat => chatData(chat, image, ui));
  // Canvas sync IDs belong to one chat and must not be imported into a new one.
  for (const chat of chats) for (const file of chat.noteFiles) delete file.canvasId;
  // Only positions within this export can link chats. Local IDs never cross profiles.
  const positions = ui && new Map(source.map(({ id }, index) => [id, index]));
  for (const [index, { branch }] of source.entries()) {
    if (branch === undefined) continue;
    const { messageIndex, number } = record(branch);
    const parentIndex = ui ? positions.get(branch.sessionId) : branch.parentIndex;
    if (ui && parentIndex === undefined) continue;
    check(Number.isInteger(parentIndex) && parentIndex >= 0 && parentIndex < chats.length);
    check(Number.isInteger(messageIndex) && messageIndex >= 0 &&
      messageIndex < chats[index].messages.length && messageIndex < chats[parentIndex].messages.length);
    check(Number.isSafeInteger(number) && number > 0);
    chats[index].branch = { parentIndex, messageIndex, number };
  }
  // A path may join an earlier path, but must never revisit one of its own chats.
  const visited = new Map();
  for (const start of chats.keys()) {
    let index = start;
    while (chats[index].branch && !visited.has(index)) {
      visited.set(index, start);
      index = chats[index].branch.parentIndex;
    }
    check(visited.get(index) !== start);
  }
  return chats;
}

function portableSettings(input) {
  const result = strings(record(input), ['theme', 'accentColor', 'windowsBackdrop', 'processNameMode', 'customWindowTitle', 'uiLocale', 'language', 'speechToText', 'whisperLanguage', 'liveVoice', 'questionFilter', 'replyPace', 'diarizationEngine'], 60);
  if (input.customThemes !== undefined) result.customThemes = list(input.customThemes);
  const startupView = readStartupView(input);
  if (startupView) result.startupView = startupView;
  for (const flag of ['autoUpdates', 'previewRequests', 'screenUse', 'transcribeMode', 'smart', 'autoNotes', 'kdeBlur',
    'startInStealthMode', 'startInMiniMode',
    'contentProtection', 'noFocusWhenPrivate', 'alwaysOnTop', 'interactiveButtons', 'autoReply', 'autoSuggestions', 'micQuestions', 'questionContext', 'ignoreLogistics', 'speakFirstTwo', 'speechCompletion', 'speechCompletionRepair', 'speechCompletionQuestion', 'speakAnswers', 'echoSuppression', 'diarization', 'refineSpeakers',
    'systemContext', 'knowledgeSearch', 'knowledgeAgent', 'multiScreenshot', 'showRequestDetails']) {
    if (typeof input[flag] === 'boolean') result[flag] = input[flag];
  }
  for (const [field, min, max] of [['questionSensitivity', 0, 100], ['panelOpacity', 35, 100], ['answerFontSize', 12, 24]]) {
    if (input[field] != null) {
      check(Number.isFinite(input[field]) && input[field] >= min && input[field] <= max);
      result[field] = input[field];
    }
  }
  const normalized = restorePreferences({ ...result, conversationVersion: 2, autoNotesVersion: 1 });
  for (const key of Object.keys(result)) result[key] = normalized[key];
  return result;
}

function portablePrompts(shared, modes) {
  const ids = new Set();
  return {
    shared: strings(record(shared), Object.keys(SHARED_PROMPT_DEFAULTS)),
    modes: list(modes, 1000).map(mode => {
      const id = string(record(mode).id, 128);
      check(id && !ids.has(id));
      ids.add(id);
      const fields = ['name', 'instructions', 'notesTemplate'];
      const value = builtinIds.has(id)
        ? { id, overrides: strings(record(mode.overrides), fields, 20000) }
        : { id, custom: true, ...strings(mode, fields, 20000) };
      if (mode.quickActions) value.quickActions = list(mode.quickActions, 9).map(row => ({
        label: string(record(row).label ?? '', 60), prompt: string(row.prompt ?? '', 4000),
      }));
      if (value.custom && builtinIds.has(mode.quickPreset)) value.quickPreset = mode.quickPreset;
      return value;
    }),
  };
}

function portableMaterials(data) {
  const ids = new Set(['global']);
  const profiles = list(record(data).profiles, 10000).map(profile => {
    const id = string(record(profile).id, 128);
    check(id && !ids.has(id));
    ids.add(id);
    return { id, name: string(profile.name, 1024), vocabulary: string(profile.vocabulary ?? '', 20000) };
  });
  const item = row => {
    const profileId = record(row).profileId ?? 'global';
    check(ids.has(profileId));
    return { profileId, name: string(row.name, 1024), text: string(row.text), enabled: row.enabled !== false };
  };
  const context = list(data.context, 10000).map(item);
  const documents = list(data.documents, 10000).map(row => {
    const document = item(row);
    check(document.text.trim());
    if (row.memory === true) {
      check(document.text.length <= MEMORY_LIMIT);
      return { ...document, memory: true, ...(row.automatic === true && { automatic: true }) };
    }
    if (row.folderPath !== undefined) {
      check(validFolderPath(row.folderPath) && validFolderPath(document.name) && !document.name.includes('/'));
      document.folderPath = row.folderPath;
    }
    return document;
  });
  return { profiles, context, documents, vocabulary: string(data.vocabulary ?? '', 20000) };
}

function profileData(input, image) {
  const { settings, shortcuts, prompts, replies, materials } = record(input);
  return {
    settings: portableSettings(settings),
    shortcuts: strings(record(shortcuts), Object.keys(DEFAULT_SHORTCUTS), 100),
    prompts: portablePrompts(record(prompts).shared, prompts.modes),
    replies: QUICK_REPLY_PROMPTS.map((_, i) => {
      const slot = record(list(replies, 100)[i]);
      const attachments = files(slot.attachments, image);
      check(attachments.reduce((n, file) => n + (file.text?.length || 0), 0) <= ATTACHED_TEXT_LIMIT);
      return { text: string(slot.text, 2000), attachments };
    }),
    materials: portableMaterials(materials),
  };
}

function exportData(parts, sessions, image, documents) {
  const data = {
    format: FORMAT, version: VERSION, createdAt: new Date().toISOString(),
    chats: portableChats(sessions, image, parts.presentation?.ui),
  };
  if (documents) {
    const { preferences, modes } = parts.settings.state;
    const saved = storePrompts({ preferences, modes });
    const materials = parts.materials.state;
    data.profile = profileData({
      settings: preferences, shortcuts: preferences.shortcuts,
      prompts: { shared: saved.promptProfile.shared, modes: saved.modes },
      replies: parts.attachments.state.quickReplyAttachments.map((attachments, i) => ({
        text: preferences.quickReplies[i] || '', attachments,
      })),
      materials: { profiles: materials.materialProfiles, context: materials.contextItems, documents, vocabulary: preferences.globalVocabulary },
    }, image);
  }
  return data;
}

function readData(raw, scope) {
  check(record(raw).format === FORMAT);
  if (raw.version !== VERSION) throw new UiError('Unsupported Artёmio JSON version.');
  const images = list(raw.images, 10000);
  const image = item => {
    check(Number.isInteger(item.image) && item.image >= 0 && typeof images[item.image] === 'string');
    return item.image;
  };
  const chats = portableChats(raw.chats, image);
  const profile = scope === 'profile' && raw.profile ? profileData(raw.profile, image) : undefined;
  if (!profile && !chats.length) throw new UiError('No chats in this file.');
  return { images, chats, profile };
}

function previewData({ chats, profile }) {
  const count = chat => [...chat.messages, ...chat.transcriptReplies].reduce((n, row) => n + (row.images?.length || 0), chat.attachments.length);
  const materials = profile?.materials;
  return {
    sections: profile ? sections : [],
    repliesFiles: profile?.replies.reduce((n, slot) => n + slot.attachments.length, 0) || 0,
    materials: materials ? materials.context.length + materials.documents.length : 0,
    chats: chats.map(chat => ({
      title: chat.title, createdAt: chat.createdAt, messages: chat.messages.length,
      files: count(chat) + canvasImageIds(chat.noteFiles).length,
    })),
  };
}

// Keep locally edited palettes. Reimporting the same file should also reuse
// the numbered copy created for an earlier naming conflict.
function importCustomThemes(next, current, onMatch) {
  const themes = new Map(current.map(item => [themeNameKey(item.name), item]));
  const ids = new Set(current.map(item => item.id));
  const incomingNames = new Set(next.customThemes.map(item => themeNameKey(item.name)));
  const selected = next.theme;
  for (const item of next.customThemes) {
    let name = item.name;
    for (let n = 1; ; n++) {
      if (n > 1) {
        const suffix = ' (' + n + ')';
        name = item.name.slice(0, THEME_NAME_LIMIT - suffix.length).trimEnd().toWellFormed() + suffix;
        if (incomingNames.has(themeNameKey(name))) continue;
      }
      const key = themeNameKey(name);
      const existing = themes.get(key);
      if (existing && ['base', 'bg', 'panel', 'ink', 'accent'].some(field => existing[field] !== item[field])) continue;
      const id = existing?.id ?? (ids.has(item.id) ? 'custom-' + randomUUID() : item.id);
      if (!existing) {
        ids.add(id);
        themes.set(key, { ...item, id, name });
      }
      if (item.id === selected) next.theme = id;
      onMatch?.(item, themes.get(key), !!existing);
      break;
    }
  }
  next.customThemes = [...themes.values()];
}

function importPrompts(prompts, preferences, current, modeIds) {
  for (const [field, value] of Object.entries(SHARED_PROMPT_DEFAULTS)) {
    preferences[field] = value;
    markEdit(preferences, field, false);
  }
  const modes = prompts.modes.map(mode => {
    if (!mode.custom) return mode;
    const id = randomUUID();
    modeIds.set(mode.id, id);
    return { ...mode, id };
  });
  const imported = restorePrompts({ promptProfile: { version: PROFILE_VERSION, shared: prompts.shared }, modes }, preferences);
  for (const preset of defaultModes()) {
    if (!imported.some(mode => mode.id === preset.id)) imported.push(preset);
  }
  return [...imported, ...current.filter(mode => !builtinIds.has(mode.id))];
}

function importMaterials(materials, preferences, profileIds) {
  compileVocabulary(materials.vocabulary);
  preferences.globalVocabulary = materials.vocabulary;
  const profiles = materials.profiles.map(profile => {
    compileVocabulary(profile.vocabulary);
    const id = randomUUID();
    profileIds.set(profile.id, id);
    return { ...profile, id };
  });
  const context = materials.context.map(row => ({
    ...row, id: randomUUID(), profileId: profileIds.get(row.profileId), kind: 'text', chars: row.text.length, updatedAt: Date.now(),
  }));
  const documents = materials.documents.map(row => ({ ...row, profileId: profileIds.get(row.profileId) }));
  return { profiles, context, documents };
}

function importChat(chat, sessionRecord, modeIds, profileIds, attachments) {
  const session = sessionRecord(modeIds.get(chat.modeId) || 'general');
  const keys = new Map();
  session.transcript = chat.transcript.map(entry => {
    const id = randomUUID();
    keys.set(entry.id, id);
    return { ...entry, id };
  });
  const restore = item => {
    const message = { ...item };
    if (item.transcriptEntry) message.transcriptEntry = keys.get(item.transcriptEntry);
    if (item.images) message.images = attachments(item.images);
    if (item.answerVersions) message.answerVersions = item.answerVersions.map(restore);
    return message;
  };
  return {
    ...session, title: chat.title, createdAt: chat.createdAt, listenedMs: chat.listenedMs, codeLanguage: chat.codeLanguage,
    agenda: chat.agenda?.map(row => ({ ...row, source: keys.get(row.source) })),
    notes: chat.notes, draft: chat.draft, materialProfileId: profileIds.get(chat.materialProfileId) ?? 'global',
    noteFiles: chat.noteFiles.map(file => file.format !== 'canvas' ? file : {
      ...file, shapes: file.shapes.flatMap(shape => {
        if (shape.tool !== 'image') return [shape];
        const [stored] = attachments([{ kind: 'image', image: shape.image }]);
        return stored ? [{ ...shape, image: path.basename(stored.path, '.png') }] : [];
      }),
    }),
    teleprompter: chat.teleprompter,
    messages: chat.messages.map(restore), transcriptReplies: chat.transcriptReplies.map(restore),
    sentTranscriptKeys: session.transcript.map(line => line.id),
    notesTranscriptKeys: chat.notesTranscriptKeys.map(key => keys.get(key) || ''),
    attachments: attachments(chat.attachments),
  };
}

function importChats(chats, indices, sessionRecord, modeIds, profileIds, attachments) {
  const sessions = chats.map((chat, index) => indices.has(index)
    ? importChat(chat, sessionRecord, modeIds, profileIds, attachments) : undefined);
  for (const index of indices) {
    const branch = chats[index].branch;
    const parent = branch && sessions[branch.parentIndex];
    if (parent) sessions[index].branch = { sessionId: parent.id, messageIndex: branch.messageIndex, number: branch.number };
  }
  return sessions.filter(Boolean);
}

module.exports = { portableMaterials, portableSettings, check, chatData, exportData, readData, previewData, importCustomThemes, importPrompts, importMaterials, importChats, builtinIds };
