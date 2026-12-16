const { copyRecord, markEdit, hasEdit } = require('../prompts/overrides.cjs');
const { screen, nativeTheme } = require('electron');
const { randomUUID } = require('node:crypto');
const { defaultPreferences, THEMES, mergeShortcuts } = require('./preferences.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider } = require('../providers/chat-routing.cjs');
const { hasLocale, modeName } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { SUPPORTED_ENGINES, WHISPER_LANGUAGES } = require('../speech/speech-model.cjs');
const { BROWSER_MICROPHONE_APPS } = require('../speech/browser-microphone.cjs');
const { BASE_INSTRUCTIONS, TRANSCRIBE_INSTRUCTIONS, CUSTOM_MODE_NAME, defaultModes, newMode, localizeMode, localizeBaseInstructions, localizeTranscribeInstructions } = require('../conversation/mode-presets.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { REPLY_PACES } = require('../conversation/reply-pace.cjs');
const { buildInstructions } = require('../conversation/prompts.cjs');

const WIDGET_FLAGS = ['autoReply', 'systemContext', 'knowledgeSearch', 'knowledgeAgent', 'multiScreenshot'];
const SETTINGS_FLAGS = [
  'autoUpdates', 'previewRequests', 'screenUse', 'transcribeMode', 'smart', 'autoNotes', 'contentProtection', 'noFocusWhenPrivate', 'showRequestDetails',
];

function copyFlags(target, input, allowed) {
  for (const key of allowed) {
    const value = input[key];
    if (typeof value === 'boolean') target[key] = value;
  }
}

function createSettings(environment, parts) {
  const { macOS } = environment;
  const answersState = parts.answers.state;
  const providersState = parts.providers.state;
  const recordingState = parts.recording.state;
  const sessionsState = parts.sessions.state;
  const settingsState = parts.settings.state;
  const windowsState = parts.windows.state;

  Object.assign(settingsState, {
    preferences: defaultPreferences(),
    modes: defaultModes(),
    modeId: 'general',
  });

  const BUILTIN_MODE_NAMES = Object.fromEntries(defaultModes().map(m=>[m.id,m.name]));
  const BUILTIN_MODE_IDS = Object.keys(BUILTIN_MODE_NAMES);
  const MODE_NAME_LIMIT = 80;

  const modeDefaultName = mode => {
    if (hasEdit(mode, 'name')) return undefined;
    return Object.hasOwn(BUILTIN_MODE_NAMES, mode.id) ? BUILTIN_MODE_NAMES[mode.id] : CUSTOM_MODE_NAME;
  };

  const modeForEditor = mode => ({...localizeMode(mode, settingsState.preferences.uiLocale), defaultName:modeDefaultName(mode)});

  const baseInstructionsForEditor = () => localizeBaseInstructions(settingsState.preferences.baseInstructions || BASE_INSTRUCTIONS, settingsState.preferences.uiLocale, settingsState.preferences);

  const screenshotInstructions = () => localizeTranscribeInstructions(settingsState.preferences.transcribeInstructions || TRANSCRIBE_INSTRUCTIONS, settingsState.preferences.uiLocale, settingsState.preferences);

  function editMode(mode, fields) {
    const edited = copyRecord(mode);
    const displayed = modeForEditor(mode);
    displayed.name = modeName(parts.presentation.ui, displayed);
    for (const key of ['name', 'instructions', 'context', 'notesTemplate']) {
      if (typeof fields[key] === 'string' && fields[key] !== displayed[key]) {
        markEdit(edited, key);
        edited[key] = fields[key].slice(0, key === 'name' ? MODE_NAME_LIMIT : 20000);
      }
    }
    if (!edited.name.trim()) {
      edited.name = CUSTOM_MODE_NAME;
      markEdit(edited, 'name', false);
    }
    return edited;
  }

  function findMode(id) {
    const mode = settingsState.modes.find(m => m.id === id);
    if (!mode) throw new Error('Mode not found.');
    return mode;
  }

  function supportsModes(session = parts.sessions.active()) {
    const linked = linkedChatProvider(session);
    return !linked || linked === 'codex';
  }

  function currentMode() {
    const session = parts.sessions.active();
    if (!supportsModes(session) || (session?.codexTarget && !session.codexModeSelected)) return findMode('plain');
    return settingsState.modes.find(mode => mode.id === settingsState.modeId) || settingsState.modes[0];
  }

  function requireModeIdle(message) {
    if (answersState.requesting || answersState.busy) throw new Error(message);
  }

  function editableMode(id) {
    requireModeIdle('Wait for the answer to finish before editing this mode.');
    const source = findMode(id);
    if (source.id !== 'plain') return source;
    throw new Error('Plain mode adds nothing to your request. There are no instructions to edit.');
  }

  function commitModes() {
    parts.persistence.save();
    parts.presentation.update();
    return parts.presentation.snapshot();
  }

  function activateMode(id) {
    const session = parts.sessions.active();
    settingsState.modeId = id;
    session.modeId = id;
    if (session.codexTarget) session.codexModeSelected = id !== 'plain';
    return commitModes();
  }

  const actions = {
    'ui-locale': async (payload) => {
      if (hasLocale(payload) && settingsState.preferences.uiLocale !== payload) {
        settingsState.preferences.uiLocale = payload;
        parts.windows.updateApplicationMenu();
        parts.windows.updateTray();
        if (windowsState.about && !windowsState.about.isDestroyed()) parts.windows.loadAbout(windowsState.about);
        parts.persistence.save(); parts.presentation.update();
      }
      return parts.presentation.snapshot();
    },
    'theme': async (payload) => {
      if (THEMES.includes(payload) && settingsState.preferences.theme !== payload) {
        nativeTheme.themeSource = payload;
        settingsState.preferences.theme = payload;
        parts.persistence.save();
        parts.presentation.update();
      }
      return parts.presentation.snapshot();
    },
    'widget-preferences': async (payload) => {
      copyFlags(settingsState.preferences, payload, WIDGET_FLAGS);
      if (REPLY_PACES.includes(payload.replyPace)) settingsState.preferences.replyPace = payload.replyPace;
      if (typeof payload.liveVoice === 'string' && /^[a-z]{0,40}$/.test(payload.liveVoice)) settingsState.preferences.liveVoice = payload.liveVoice;
      if (!settingsState.preferences.autoReply) parts.answers.clearAutoReply();
      if (macOS) {
        const { speakAnswers, voiceOutput } = payload;
        if (typeof speakAnswers === 'boolean' && speakAnswers !== settingsState.preferences.speakAnswers) {
          settingsState.preferences.speakAnswers = speakAnswers;
          if (!speakAnswers && recordingState.audio.voiceActive) recordingState.audio.stopVoice();
        }
        if (typeof voiceOutput === 'string' && voiceOutput !== settingsState.preferences.voiceOutput) {
          settingsState.preferences.voiceOutput = voiceOutput;
          if (recordingState.audio.voiceActive) recordingState.audio.stopVoice();
        }
      }
      if (typeof payload.displayId==='string' && (!payload.displayId || screen.getAllDisplays().some(d=>String(d.id)===payload.displayId))) {
        settingsState.preferences.displayId=payload.displayId;
      }
      for (const [key,min,max] of [['panelOpacity',35,100],['answerFontSize',12,24]]) {
        if (Number.isFinite(payload[key])) settingsState.preferences[key]=Math.max(min,Math.min(max,Math.round(payload[key])));
      }
      if (Number.isFinite(payload.panelOpacity)) parts.windows.applyAppearance();
      parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'preferences': async (payload) => {
      if(answersState.busy || answersState.requesting) throw new Error('Wait for the answer to finish before changing these settings.');
      const shortcuts = payload.shortcuts ? mergeShortcuts(payload.shortcuts) : null;
      if (shortcuts) await parts.shortcuts.saveShortcuts(shortcuts);
      const next = copyRecord(settingsState.preferences);
      copyFlags(next, payload, SETTINGS_FLAGS);
      for (const key of ['echoSuppression', 'diarization']) {
        if (typeof payload[key] !== 'boolean' || payload[key] === settingsState.preferences[key]) continue;
        if (recordingState.listening || recordingState.audioBusy) throw new Error('Pause Listen in Artёmio to change audio processing.');
        next[key]=payload[key];
      }
      const { language, speechToText, whisperLanguage } = payload;
      if (typeof language === 'string') next.language = language.slice(0, 60);
      if (SUPPORTED_ENGINES.includes(speechToText)) next.speechToText = speechToText;
      if (WHISPER_LANGUAGES.includes(whisperLanguage)) next.whisperLanguage = whisperLanguage;
      let browserChanged = false;
      if (macOS && (payload.microphoneBrowser === '' || BROWSER_MICROPHONE_APPS.includes(payload.microphoneBrowser)) &&
          payload.microphoneBrowser !== next.microphoneBrowser) {
        if (recordingState.listening || recordingState.audioBusy || parts.recording.pendingAudio()) throw new UiError('Pause Listen in Artёmio to change audio sources.');
        void parts.recording.stopAudioCheck();
        next.microphoneBrowser = payload.microphoneBrowser;
        browserChanged = true;
      }
      const speechChanged = next.speechToText !== settingsState.preferences.speechToText || next.whisperLanguage !== settingsState.preferences.whisperLanguage;
      if (speechChanged && (recordingState.listening || recordingState.audioBusy || parts.recording.pendingAudio())) {
        throw new Error('Pause recording and wait for transcription before changing the speech model or language.');
      }
      if (typeof payload.baseInstructions==='string' && payload.baseInstructions !== baseInstructionsForEditor()) {
        markEdit(next, 'baseInstructions', Boolean(payload.baseInstructions.trim()));
        next.baseInstructions = payload.baseInstructions.trim() || BASE_INSTRUCTIONS;
      }
      if (typeof payload.transcribeInstructions==='string' && payload.transcribeInstructions !== screenshotInstructions()) {
        markEdit(next, 'transcribeInstructions', Boolean(payload.transcribeInstructions.trim()));
        next.transcribeInstructions = payload.transcribeInstructions.trim() || TRANSCRIBE_INSTRUCTIONS;
      }
      if(Array.isArray(payload.quickReplies)) next.quickReplies=QUICK_REPLY_PROMPTS.map((_,i)=>String(payload.quickReplies[i]||'').trim().slice(0,2000));
      settingsState.preferences = next;
      if (speechChanged || browserChanged) {
        recordingState.audio.setEngine(parts.recording.speechEngine(next), next.whisperLanguage);
        recordingState.audioStatus = parts.recording.idleAudioStatus();
        if (!next.microphoneBrowser && next.speechToText !== 'codex') void parts.actions.action('download-speech-model');
      }
      parts.windows.applyPrivacy();parts.windows.updateTray();parts.persistence.save();parts.presentation.update();
      if (browserChanged && next.microphoneBrowser) await parts.recording.setupBrowserMicrophone(false);
      return parts.presentation.snapshot();
    },
    'mode': async id => {
      requireModeIdle('Wait for the answer to finish before choosing another mode.');
      return activateMode(findMode(id).id);
    },
    'preview-mode': async fields => {
      const mode = editMode(findMode(fields.id), fields);
      const { selectedProvider } = providersState;
      const { preferences } = settingsState;
      const disableResearch = isDirectProvider(selectedProvider) || selectedProvider === 'antigravity' || !!parts.sessions.active()?.codexTarget;
      const options = disableResearch ? copyRecord(preferences, { smart: false }) : preferences;
      return buildInstructions(mode, options, parts.materials.answerContext());
    },
    'save-mode': async fields => {
      const source = editableMode(fields.id);
      const { modes } = settingsState;
      modes[modes.indexOf(source)] = editMode(source, fields);
      return commitModes();
    },
    'reset-mode': async id => {
      requireModeIdle('Wait for the answer to finish before editing this mode.');
      const mode = findMode(id);
      const preset = defaultModes().find(candidate => candidate.id === id);
      if (!preset || id === 'plain') throw new Error('This mode has no editable defaults.');
      for (const field of ['name', 'instructions', 'notesTemplate']) {
        mode[field] = preset[field];
        markEdit(mode, field, false);
      }
      return commitModes();
    },
    'duplicate-mode': async fields => {
      const source = editableMode(fields.id);
      const copy = localizeMode(editMode(source, fields), settingsState.preferences.uiLocale);
      const label = modeName(parts.presentation.ui, { ...copy, defaultName: modeDefaultName(source) }).trim();
      const suffix = parts.presentation.ui(' (copy)');
      copy.name = label.slice(0, MODE_NAME_LIMIT - suffix.length) + suffix;
      copy.id = randomUUID();
      markEdit(copy, 'notesTemplate');
      copy.files = (copy.files || []).map(file => ({ ...file }));
      settingsState.modes.push(copy);
      return { ...commitModes(), createdModeId: copy.id };
    },
    'new-mode': async () => {
      requireModeIdle('Wait for the answer to finish before choosing another mode.');
      const mode = newMode(randomUUID());
      settingsState.modes.push(mode);
      return activateMode(mode.id);
    },
    'delete-mode': async id => {
      requireModeIdle('Wait for the answer to finish before removing a mode.');
      if (BUILTIN_MODE_IDS.includes(id)) throw new Error('You can edit built-in modes. Only custom modes can be deleted.');
      settingsState.modes = settingsState.modes.filter(mode => mode.id !== id);
      for (const owner of [settingsState, ...sessionsState.sessions]) {
        if (owner.modeId === id) owner.modeId = 'general';
      }
      return commitModes();
    },
  };

  return {
    currentMode, supportsModes, BUILTIN_MODE_IDS, modeForEditor, baseInstructionsForEditor, screenshotInstructions,
    modeDefaultName, actions,
  };
}

module.exports = { createSettings };
