const { DEFAULT_HISTORY_SECONDS, historySeconds } = require('./screen-buffer.cjs');
const { savedCaptureSources } = require('./capture-target.cjs');
const { savedWorkspaces } = require('./windows/named-workspaces.cjs');
const { digest } = require('../prompts/registry.cjs');
const legacy = require('../prompts/legacy-defaults.json');
const { SHARED_PROMPT_DEFAULTS } = require('../conversation/mode-presets.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { REPLY_PACES } = require('../conversation/reply-pace.cjs');
const { PROVIDERS } = require('../providers/catalog.cjs');
const { resolveLocale } = require('../shared/i18n.js');
const { THEMES, isAccent, isTheme, normalizeCustomThemes } = require('../shared/themes.js');
const { canonicalHome } = require('../providers/cli-paths.cjs');
const { SUPPORTED_ENGINES, WHISPER_LANGUAGES } = require('../speech/speech-model.cjs');
const { BROWSER_MICROPHONE_APPS } = require('../speech/browser-microphone.cjs');

const macOS = process.platform === 'darwin';
const DIARIZATION_ENGINES = ['community-1', 'sherpa'];
if (macOS && process.arch === 'arm64') DIARIZATION_ENGINES.push('fluidaudio');
const SHORTCUT_DEFAULTS_VERSION = 1;
const LEGACY_SHORTCUT_DEFAULTS = { assist: 'F16', screenshot: 'F19', previousAnswer: 'F13', nextAnswer: 'F14' };
function shortcutDefaults(apple) {
  const commands = {};
  const primary = apple ? 'Command' : 'Control';
  const action = apple ? primary : 'Control+Alt';
  const shifted = action + '+Shift';
  const bind = (modifier, mapping) => {
    for (const [id, key] of Object.entries(mapping)) commands[id] = modifier + '+' + key;
  };
  bind(action, { assist: 'Enter', screenshot: 'Shift+Enter', previousAnswer: 'Left', nextAnswer: 'Right' });
  if (apple) bind('Control+Alt', { replayAnswer: 'R' });
  commands.restoreInteraction = 'Control+Alt+Shift+T';
  commands.clickThrough = 'CommandOrControl+Shift+T';
  commands.findChat = 'CommandOrControl+F';
  commands.commandPalette = 'CommandOrControl+K';
  bind(primary, { scrollUp: 'Up', scrollDown: 'Down' });
  bind(shifted, { sessionToggle: 'S', hideWindows: 'H', moveLeft: 'Left', moveRight: 'Right' });
  for (let slot = 1; slot <= QUICK_REPLY_PROMPTS.length; slot++) {
    commands['quickReply' + slot] = primary + '+' + slot;
  }
  bind('Control+Alt', { focus: 'P', visibility: 'Space', notepad: 'M', listen: 'L', screenTranscript: '\\', transcribeMode: 'T', new: 'N' });
  bind(shifted, { moveUp: 'Up', moveDown: 'Down' });
  return commands;
}

const DEFAULT_SHORTCUTS = shortcutDefaults(macOS);
const DEFAULT_THEME = 'dark';
const WINDOWS_BACKDROPS = ['none', 'mica', 'tabbed', 'acrylic'];
const PROCESS_NAME_MODES = ['default', 'custom', 'random'];
const STARTUP_VIEWS = ['dashboard', 'last-chat', 'new-chat'];

function readStartupView(input) {
  if (STARTUP_VIEWS.includes(input?.startupView)) return input.startupView;
  // Older profiles only distinguished the dashboard from a new chat.
  if (input?.startupView === undefined && typeof input?.startNewChatOnLaunch === 'boolean') {
    return input.startNewChatOnLaunch ? 'new-chat' : 'dashboard';
  }
}

function windowTitle(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 60).toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, '').trim();
}

function defaultPreferences() {
  return {
    autoUpdates: true, previewRequests: false, conversationVersion: 2, speechToText: 'gigaam', whisperLanguage: 'auto', microphoneBrowser: '', screenUse: false, transcribeMode: false, smart: false,
    language: 'Auto', uiLocale: 'en', theme: DEFAULT_THEME, customThemes: [], accentColor: '', kdeBlur: false, autoNotes: false, autoNotesVersion: 1, contentProtection: false, noFocusWhenPrivate: false,
    startInStealthMode: false, startInMiniMode: false, startupView: 'dashboard',
    windowsBackdrop: 'none', processNameMode: 'default', customWindowTitle: '',
    workspaces: [], savedRegions: [], krunnerSearch: false,
    permissionsOnboardingComplete: false, replyPace: 'off', liveVoice: '', speechCompletion: false, speechCompletionRepair: true, speechCompletionQuestion: false,
    hardwareAcceleration: true, diarizationEngine: 'community-1', refineSpeakers: false,
    ...SHARED_PROMPT_DEFAULTS,
    shortcutDefaultsVersion: SHORTCUT_DEFAULTS_VERSION, shortcuts: {...DEFAULT_SHORTCUTS},
    autoReply: false, autoSuggestions: true, questionFilter: 'mode', micQuestions: false, questionContext: true, ignoreLogistics: true, questionSensitivity: 50, speakAnswers: false, speakFirstTwo: false, voiceOutput: '', echoSuppression: true, diarization: false, systemContext: true, knowledgeSearch: true, knowledgeAgent: false, multiScreenshot: true, displayId: '', screenshotTarget: null, contextDisplays: [], contextTarget: null,
    screenHistorySeconds: DEFAULT_HISTORY_SECONDS, alwaysOnTop: true, interactiveButtons: true, panelOpacity: 100, answerFontSize: 14,
    quickReplies: [], codexProfileHome: '', codexProfiles: [], claudeProfileHome: '', claudeProfiles: [],
    antigravityProfileHome: '', antigravityProfiles: [], connectedProviders: [],
  };
}

const primaryModifier = macOS ? 'command' : 'control';
const aliases = new Map([
  ['cmd', 'command'], ['meta', 'command'], ['super', 'command'],
  ['cmdorctrl', primaryModifier], ['commandorcontrol', primaryModifier],
  ['ctrl', 'control'], ['option', 'alt'],
]);

function shortcutKey(value) {
  if (value == null) return '';
  const tokens = value.toLowerCase().split('+');
  const key = tokens.pop().replace(/^arrow/, '');
  if (!key) return '';
  const modifiers = new Set();
  for (const token of tokens) modifiers.add(aliases.get(token) ?? token);
  return [...Array.from(modifiers).sort(), key === 'return' ? 'enter' : key].join('+');
}

function mergeShortcuts(saved = {}, migrateDefaults = false) {
  // Reserve all existing chords first, including entries unknown to this release.
  const occupied = new Set();
  for (const chord of Object.values(saved)) {
    if (typeof chord === 'string' && chord) occupied.add(shortcutKey(chord));
  }
  const shortcuts = {};
  for (const [command, standard] of Object.entries(DEFAULT_SHORTCUTS)) {
    const current = saved[command];
    const assigned = typeof current === 'string';
    const oldDefault = migrateDefaults && current === LEGACY_SHORTCUT_DEFAULTS[command];
    const available = !occupied.has(shortcutKey(standard));
    if (available && (!assigned || oldDefault)) shortcuts[command] = standard;
    else shortcuts[command] = assigned ? current : '';
  }
  return shortcuts;
}

function restorePreferences(saved = {}, systemLocale = 'en') {
  const defaults = defaultPreferences();
  const preferences = {
    ...defaults,
    ...saved,
    // Older builds stored true for everybody, including users who never opted in.
    autoNotesVersion: defaults.autoNotesVersion,
    autoNotes: saved?.autoNotesVersion === defaults.autoNotesVersion && saved.autoNotes === true,
    uiLocale: resolveLocale(saved?.uiLocale, systemLocale),
    systemContext: saved?.systemContext ?? saved?.knowledgeBase ?? defaults.systemContext,
    shortcutDefaultsVersion: SHORTCUT_DEFAULTS_VERSION,
    shortcuts: mergeShortcuts(saved?.shortcuts, saved?.shortcutDefaultsVersion !== SHORTCUT_DEFAULTS_VERSION),
  };
  delete preferences.knowledgeBase;
  delete preferences.stealthVersion;
  preferences.contentProtection = saved?.contentProtection === true;
  preferences.noFocusWhenPrivate = saved?.noFocusWhenPrivate === true;
  preferences.startInStealthMode = saved?.startInStealthMode === true;
  preferences.startupView = readStartupView(saved) ?? defaults.startupView;
  delete preferences.startNewChatOnLaunch;
  preferences.startInMiniMode = saved?.startInMiniMode === true;
  preferences.workspaces = savedWorkspaces(saved?.workspaces);
  preferences.krunnerSearch = saved?.krunnerSearch === true;
  preferences.screenHistorySeconds = historySeconds(saved?.screenHistorySeconds);
  Object.assign(preferences, savedCaptureSources(preferences));
  preferences.contextDisplays = !saved?.contextTarget && Array.isArray(saved?.contextDisplays)
    ? [...new Set(saved.contextDisplays.filter(value => typeof value === 'string' && value))] : [];
  if (!DIARIZATION_ENGINES.includes(preferences.diarizationEngine)) preferences.diarizationEngine = defaults.diarizationEngine;
  preferences.diarization = saved?.diarization === true;
  preferences.hardwareAcceleration = saved?.hardwareAcceleration !== false;
  preferences.speechCompletion = saved?.speechCompletion === true;
  preferences.speechCompletionRepair = saved?.speechCompletionRepair !== false;
  preferences.speechCompletionQuestion = saved?.speechCompletionQuestion === true;
  preferences.refineSpeakers = saved?.refineSpeakers === true;
  if (!SUPPORTED_ENGINES.includes(preferences.speechToText)) preferences.speechToText = defaults.speechToText;
  if (!WHISPER_LANGUAGES.includes(preferences.whisperLanguage)) preferences.whisperLanguage = defaults.whisperLanguage;
  if (!macOS || !BROWSER_MICROPHONE_APPS.includes(preferences.microphoneBrowser)) preferences.microphoneBrowser = '';
  if (typeof preferences.voiceOutput !== 'string') preferences.voiceOutput = '';
  if (typeof preferences.liveVoice !== 'string' || !/^[a-z]{0,40}$/.test(preferences.liveVoice)) preferences.liveVoice = '';
  preferences.speakFirstTwo = saved?.speakFirstTwo === true;
  if (typeof saved?.speakAnswers !== 'boolean') preferences.speakAnswers = !!preferences.voiceOutput;
  if (!['mode','questions','all'].includes(preferences.questionFilter)) preferences.questionFilter = 'mode';
  preferences.micQuestions = preferences.micQuestions === true;
  preferences.questionContext = preferences.questionContext !== false;
  preferences.autoSuggestions = preferences.autoSuggestions !== false;
  preferences.ignoreLogistics = preferences.ignoreLogistics !== false;
  if (!Number.isInteger(preferences.questionSensitivity) || preferences.questionSensitivity < 0 || preferences.questionSensitivity > 100) preferences.questionSensitivity = 50;
  preferences.customThemes = normalizeCustomThemes(saved?.customThemes);
  if (!isTheme(preferences.theme, preferences.customThemes)) preferences.theme = DEFAULT_THEME;
  if (!isAccent(preferences.accentColor)) preferences.accentColor = defaults.accentColor;
  preferences.kdeBlur = saved?.kdeBlur === true;
  if (!WINDOWS_BACKDROPS.includes(preferences.windowsBackdrop)) preferences.windowsBackdrop = defaults.windowsBackdrop;
  if (!PROCESS_NAME_MODES.includes(preferences.processNameMode)) preferences.processNameMode = defaults.processNameMode;
  preferences.customWindowTitle = windowTitle(saved?.customWindowTitle);
  if (!REPLY_PACES.includes(preferences.replyPace)) preferences.replyPace = defaults.replyPace;
  if (saved?.conversationVersion !== 2) {
    preferences.screenUse = false;
    preferences.conversationVersion = 2;
  }
  for (const [field, key] of [['baseInstructions', 'system/base'], ['transcribeInstructions', 'system/transcription']]) {
    const value = preferences[field];
    if (typeof value === 'string' && value !== defaults[field] && legacy[key].includes(digest(value))) {
      preferences[field] = defaults[field];
    }
  }
  if (!Array.isArray(preferences.quickReplies)) preferences.quickReplies = [];
  preferences.connectedProviders = Array.isArray(preferences.connectedProviders)
    ? preferences.connectedProviders.filter(id => PROVIDERS.some(provider => provider.id === id)) : [];
  for (const { id } of PROVIDERS) {
    const key = `${id}Profiles`;
    preferences[key] = Array.isArray(preferences[key]) ? preferences[key].map(canonicalHome).filter(Boolean) : [];
    preferences[`${id}ProfileHome`] = canonicalHome(preferences[`${id}ProfileHome`]);
  }
  return preferences;
}

module.exports = { defaultPreferences, restorePreferences, readStartupView, DEFAULT_SHORTCUTS, THEMES, WINDOWS_BACKDROPS, DIARIZATION_ENGINES, shortcutKey, mergeShortcuts, PROCESS_NAME_MODES, windowTitle };
