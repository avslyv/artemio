const { randomUUID } = require('node:crypto');
const { chatMessageText, sessionTitle } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { defaultPreferences, restorePreferences, DEFAULT_SHORTCUTS } = require('./preferences.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { ATTACHED_TEXT_LIMIT } = require('../conversation/session-request.cjs');
const { defaultModes } = require('../conversation/mode-presets.cjs');
const { storePrompts, restorePrompts, PROFILE_VERSION } = require('../conversation/prompt-profile.cjs');
const { transcriptKey } = require('../conversation/transcript-groups.cjs');
const { markEdit } = require('../prompts/overrides.cjs');
const { compileVocabulary } = require('../speech/vocabulary.cjs');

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

function chatData(chat, image, ui) {
  record(chat);
  const transcript = list(chat.transcript ?? []).map(line => {
    check(['Me', 'Computer'].includes(record(line).source));
    const text = string(line.text);
    const entry = { id: string(ui ? transcriptKey(line) : line.id, 65536), source: line.source, text };
    for (const field of ['at', 'speaker', 'seconds', 'duration']) {
      if (Number.isFinite(line[field])) entry[field] = line[field];
    }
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
    if (item.live === true) row.live = true;
    if (item.transcriptQuote === true) row.transcriptQuote = true;
    if (item.codeVersions) row.codeVersions = codeHistory(item.codeVersions);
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
    transcriptReplies: list(chat.transcriptReplies ?? []).map(item => message(item)),
    notes: string(chat.notes ?? ''), draft: string(chat.draft ?? ''),
    notesTranscriptKeys: list(chat.notesTranscriptKeys ?? []).map(key => string(key, 65536)),
    attachments: files(chat.attachments, image),
  };
}

function portableSettings(input) {
  const result = strings(record(input), ['theme', 'uiLocale', 'language', 'speechToText', 'whisperLanguage', 'liveVoice', 'replyPace'], 60);
  for (const flag of ['autoUpdates', 'previewRequests', 'screenUse', 'transcribeMode', 'smart', 'autoNotes',
    'contentProtection', 'noFocusWhenPrivate', 'autoReply', 'speakAnswers', 'echoSuppression', 'diarization',
    'systemContext', 'knowledgeSearch', 'knowledgeAgent', 'multiScreenshot', 'showRequestDetails']) {
    if (typeof input[flag] === 'boolean') result[flag] = input[flag];
  }
  for (const [field, min, max] of [['panelOpacity', 35, 100], ['answerFontSize', 12, 24]]) {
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
    shared: strings(record(shared), ['baseInstructions', 'transcribeInstructions']),
    modes: list(modes, 1000).map(mode => {
      const id = string(record(mode).id, 128);
      check(id && !ids.has(id));
      ids.add(id);
      const fields = ['name', 'instructions', 'notesTemplate'];
      return builtinIds.has(id)
        ? { id, overrides: strings(record(mode.overrides), fields, 20000) }
        : { id, custom: true, ...strings(mode, fields, 20000) };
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
    return { profileId, name: string(row.name, 1024), text: string(row.text) };
  };
  const context = list(data.context, 10000).map(row => ({ ...item(row), enabled: row.enabled !== false }));
  const documents = list(data.documents, 10000).map(row => {
    const document = item(row);
    check(document.text.trim());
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
    chats: list(sessions, 10000).map(chat => chatData(chat, image, parts.presentation.ui)),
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
  const chats = list(raw.chats, 10000).map(row => chatData(row, image));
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
      title: chat.title, createdAt: chat.createdAt, messages: chat.messages.length, files: count(chat),
    })),
  };
}

function importPrompts(prompts, preferences, current, modeIds) {
  const defaults = defaultPreferences();
  for (const field of ['baseInstructions', 'transcribeInstructions']) {
    preferences[field] = defaults[field];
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
    notes: chat.notes, draft: chat.draft, materialProfileId: profileIds.get(chat.materialProfileId) ?? 'global',
    messages: chat.messages.map(restore), transcriptReplies: chat.transcriptReplies.map(restore),
    sentTranscriptKeys: session.transcript.map(line => line.id),
    notesTranscriptKeys: chat.notesTranscriptKeys.map(key => keys.get(key) || ''),
    attachments: attachments(chat.attachments),
  };
}

module.exports = { check, exportData, readData, previewData, importPrompts, importMaterials, importChat, builtinIds };
