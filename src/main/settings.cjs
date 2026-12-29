const { copyRecord, markEdit, hasEdit } = require('../prompts/overrides.cjs');
const { historySeconds } = require('./screen-buffer.cjs');
const { isTheme, isAccent, normalizeCustomThemes, themeNameTaken } = require('../shared/themes.js');
const { randomUUID } = require('node:crypto');
const { defaultPreferences, readStartupView, DIARIZATION_ENGINES, WINDOWS_BACKDROPS, mergeShortcuts, PROCESS_NAME_MODES, windowTitle } = require('./preferences.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');
const { linkedChatProvider } = require('../providers/chat-routing.cjs');
const { hasLocale, modeName } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { SUPPORTED_ENGINES, WHISPER_LANGUAGES } = require('../speech/speech-model.cjs');
const { BROWSER_MICROPHONE_APPS } = require('../speech/browser-microphone.cjs');
const { SHARED_PROMPT_DEFAULTS, CUSTOM_MODE_NAME, defaultModes, newMode, localizeMode, localizeBaseInstructions, localizeTranscribeInstructions } = require('../conversation/mode-presets.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { REPLY_PACES } = require('../conversation/reply-pace.cjs');
const { cleanActions, actionPreset } = require('../conversation/mode-actions.cjs');
const { buildInstructions } = require('../conversation/prompts.cjs');

const WIDGET_FLAGS = ['alwaysOnTop', 'interactiveButtons', 'autoReply', 'speechCompletion', 'speechCompletionRepair', 'speechCompletionQuestion', 'autoSuggestions', 'speakFirstTwo', 'micQuestions', 'questionContext', 'ignoreLogistics', 'systemContext', 'knowledgeSearch', 'knowledgeAgent', 'multiScreenshot'];
const SETTINGS_FLAGS = [
  'autoUpdates', 'hardwareAcceleration', 'previewRequests', 'screenUse', 'transcribeMode', 'smart', 'autoNotes', 'contentProtection', 'noFocusWhenPrivate', 'showRequestDetails',
  'startInStealthMode', 'startInMiniMode',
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

  function sharedPrompts() {
    const prefs = settingsState.preferences;
    return {
      baseInstructions: localizeBaseInstructions(prefs.baseInstructions || SHARED_PROMPT_DEFAULTS.baseInstructions, prefs.uiLocale, prefs),
      transcribeInstructions: localizeTranscribeInstructions(prefs.transcribeInstructions || SHARED_PROMPT_DEFAULTS.transcribeInstructions, prefs.uiLocale, prefs),
      fulfillInstructions: prefs.fulfillInstructions || SHARED_PROMPT_DEFAULTS.fulfillInstructions,
    };
  }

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
    if (fields.quickActions) {
      const rows = cleanActions(fields.quickActions);
      if (rows.some(row => row.label || row.prompt)) edited.quickActions = rows;
      else delete edited.quickActions;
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

  function setAppearance(changes) {
    const { preferences } = settingsState;
    if (Object.keys(changes).some(key => preferences[key] !== changes[key])) {
      Object.assign(preferences, changes);
      parts.windows.applyTheme();
      parts.persistence.save();
      parts.presentation.update();
    }
    return parts.presentation.snapshot();
  }

  function saveCustomTheme(input) {
    const { customThemes } = settingsState.preferences;
    if (typeof input?.name !== 'string') throw new UiError('Invalid theme.');
    const index = customThemes.findIndex(theme => theme.id === input.id);
    if (input.id !== undefined && index < 0) throw new UiError('Invalid theme.');
    if (themeNameTaken(input.name.trim(), customThemes, input.id)) {
      throw new UiError('A theme with this name already exists.');
    }
    // Copies should remain usable even after deleting the theme they came from.
    const base = customThemes.find(theme => theme.id === input.base)?.base ?? input.base;
    const id = input.id ?? 'custom-' + randomUUID();
    const [theme] = normalizeCustomThemes([{ ...input, id, base }]);
    if (!theme) throw new UiError('Invalid theme.');
    const next = [...customThemes];
    if (index < 0) next.push(theme);
    else next[index] = theme;
    if (index >= 0 && input.activate === false) return setAppearance({ customThemes: next });
    return setAppearance({ customThemes: next, theme: id, accentColor: '' });
  }

  function deleteCustomTheme(id) {
    const { customThemes, theme } = settingsState.preferences;
    const removed = customThemes.find(item => item.id === id);
    if (!removed) throw new UiError('Invalid theme.');
    return setAppearance({
      customThemes: customThemes.filter(item => item.id !== id),
      theme: theme === id ? removed.base : theme,
    });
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
    'theme': theme => isTheme(theme, settingsState.preferences.customThemes) ? setAppearance({ theme }) : parts.presentation.snapshot(),
    'save-custom-theme': saveCustomTheme,
    'delete-custom-theme': deleteCustomTheme,
    'accent-color': accentColor => isAccent(accentColor) ? setAppearance({ accentColor }) : parts.presentation.snapshot(),
    'kde-blur': kdeBlur => environment.desktop === 'kde' && typeof kdeBlur === 'boolean'
      ? setAppearance({ kdeBlur }) : parts.presentation.snapshot(),
    'windows-backdrop': windowsBackdrop => windowsState.supportsBackdrop && WINDOWS_BACKDROPS.includes(windowsBackdrop)
      ? setAppearance({ windowsBackdrop }) : parts.presentation.snapshot(),
    'widget-preferences': async (payload) => {
      if (settingsState.preferences.knowledgeSearch && payload.knowledgeSearch === false) parts.materials.invalidateKnowledge();
      if (settingsState.preferences.knowledgeAgent && payload.knowledgeAgent === false) parts.answers.cancelKnowledgeRefinement();
      copyFlags(settingsState.preferences, payload, WIDGET_FLAGS);
      if (['mode', 'questions', 'all'].includes(payload.questionFilter)) settingsState.preferences.questionFilter = payload.questionFilter;
      if (Number.isInteger(payload.questionSensitivity)) settingsState.preferences.questionSensitivity = Math.min(100, Math.max(0, payload.questionSensitivity));
      if (Number.isFinite(payload.screenHistorySeconds)) {
        const seconds = historySeconds(payload.screenHistorySeconds);
        if (seconds !== settingsState.preferences.screenHistorySeconds) {
          settingsState.preferences.screenHistorySeconds = seconds;
          parts.screenContext.resize(seconds);
        }
      }
      if (Array.isArray(payload.contextDisplays)) {
        parts.attachments.cancelCapturePicker('context');
        const previous = settingsState.preferences.contextDisplays;
        const ids = payload.contextDisplays.filter(id => typeof id === 'string' && id &&
          (previous.includes(id) || parts.attachments.screenshotDisplay(id)));
        settingsState.preferences.contextDisplays = [...new Set(ids)];
        settingsState.preferences.contextTarget = null;
        parts.screenContext.refresh();
        parts.windows.updateTray();
      }
      if (REPLY_PACES.includes(payload.replyPace)) settingsState.preferences.replyPace = payload.replyPace;
      if (typeof payload.liveVoice === 'string' && /^[a-z]{0,40}$/.test(payload.liveVoice)) settingsState.preferences.liveVoice = payload.liveVoice;
      if (!settingsState.preferences.autoReply) parts.answers.clearAutoReply();
      if (macOS) {
        const { speakAnswers, voiceOutput } = payload;
        if (typeof speakAnswers === 'boolean' && speakAnswers !== settingsState.preferences.speakAnswers) {
          settingsState.preferences.speakAnswers = speakAnswers;
          if (!speakAnswers) parts.answers.stopAnswerVoice();
        }
        if (typeof voiceOutput === 'string' && voiceOutput !== settingsState.preferences.voiceOutput) {
          settingsState.preferences.voiceOutput = voiceOutput;
          parts.answers.stopAnswerVoice();
        }
      }
      // Removing a region can restore a monitor that is currently disconnected.
      const { displayId } = payload;
      if (typeof displayId === 'string' && (!displayId || displayId === settingsState.preferences.displayId ||
          parts.attachments.screenshotDisplay(displayId))) {
        parts.attachments.cancelCapturePicker('screenshot');
        settingsState.preferences.displayId = displayId;
        settingsState.preferences.screenshotTarget = null;
      }
      for (const [key,min,max] of [['panelOpacity',35,100],['answerFontSize',12,24]]) {
        if (Number.isFinite(payload[key])) settingsState.preferences[key]=Math.max(min,Math.min(max,Math.round(payload[key])));
      }
      if (typeof payload.alwaysOnTop === 'boolean') parts.windows.applyTopLevel();
      if (Number.isFinite(payload.panelOpacity)) parts.windows.applyAppearance();
      parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
    'preferences': async (payload) => {
      if(answersState.busy || answersState.requesting) throw new Error('Wait for the answer to finish before changing these settings.');
      const shortcuts = payload.shortcuts ? mergeShortcuts(payload.shortcuts) : null;
      if (shortcuts) await parts.shortcuts.saveShortcuts(shortcuts);
      const next = copyRecord(settingsState.preferences);
      copyFlags(next, payload, SETTINGS_FLAGS);
      next.startupView = readStartupView(payload) ?? next.startupView;
      if (PROCESS_NAME_MODES.includes(payload.processNameMode)) next.processNameMode = payload.processNameMode;
      if (typeof payload.customWindowTitle === 'string') next.customWindowTitle = windowTitle(payload.customWindowTitle);
      for (const key of ['echoSuppression', 'diarization', 'diarizationEngine', 'refineSpeakers']) {
        const valid = key === 'diarizationEngine' ? DIARIZATION_ENGINES.includes(payload[key]) : typeof payload[key] === 'boolean';
        if (!valid || payload[key] === settingsState.preferences[key]) continue;
        if (recordingState.listening || recordingState.audioBusy || parts.recording.pendingAudio()) throw new Error('Pause Listen in Artёmio to change audio processing.');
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
      const displayed = sharedPrompts();
      for (const [field, fallback] of Object.entries(SHARED_PROMPT_DEFAULTS)) {
        if (typeof payload[field] !== 'string' || payload[field] === displayed[field]) continue;
        const value = payload[field].trim();
        markEdit(next, field, Boolean(value));
        next[field] = value || fallback;
      }
      if(Array.isArray(payload.quickReplies)) next.quickReplies=QUICK_REPLY_PROMPTS.map((_,i)=>String(payload.quickReplies[i]||'').trim().slice(0,2000));
      const resumeUpdates = !settingsState.preferences.autoUpdates && next.autoUpdates;
      const speakerChanged = next.diarization !== settingsState.preferences.diarization ||
        next.diarizationEngine !== settingsState.preferences.diarizationEngine;
      if (next.previewRequests && !settingsState.preferences.previewRequests) parts.tracker.reset();
      settingsState.preferences = next;
      if (speakerChanged || browserChanged) {
        recordingState.audio?.prepareSpeakers?.(next.diarization && !next.microphoneBrowser ? next.diarizationEngine : null);
      }
      if (!next.diarization || !next.refineSpeakers || next.microphoneBrowser) recordingState.audio?.discardRefinement?.();
      if (resumeUpdates) parts.updates.automatic();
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
      delete mode.quickActions;
      delete mode.quickPreset;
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
      if (actionPreset(source)) copy.quickPreset = actionPreset(source);
      if (copy.quickActions) copy.quickActions = cleanActions(copy.quickActions);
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
    currentMode, supportsModes, BUILTIN_MODE_IDS, modeForEditor, sharedPrompts,
    modeDefaultName, actions,
  };
}

module.exports = { createSettings };
