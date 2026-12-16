const { prompt } = require('../prompts/registry.cjs');
const { localeResponseLanguage, interfaceLocales } = require('../shared/i18n.js');
const presets = require('./mode-presets.cjs');
const actions = require('./answer-actions.cjs');
const {
  coveredNotesKeys, selectTranscript, transcriptKey, usesWholeTranscript,
  TRANSCRIPT_HEADING, NEW_TRANSCRIPT_HEADING, SELECTED_TRANSCRIPT_HEADING, SELECTED_TRANSCRIPT_PROMPT,
} = require('./transcript-window.cjs');
const { PLAIN_INSTRUCTIONS, BASE_INSTRUCTIONS, localizeMode, localizeBaseInstructions, responseLanguage } = presets;
const { ACTIONS } = actions;

const MATH_INSTRUCTIONS = prompt('system/mathematics');
const DIAGRAM_INSTRUCTIONS = prompt('system/diagrams');

const paragraphs = chunks => chunks.filter(Boolean).join('\n\n');

function languageRule({ id }, settings) {
  const language = responseLanguage(settings);
  const automatic = language === 'Auto';
  if (id === 'interpreter') {
    const target = automatic
      ? prompt('system/interpreter-auto', 'en', { language: localeResponseLanguage(settings.uiLocale) })
      : language;
    return prompt('system/interpreter-language', 'en', { target });
  }
  if (automatic) return prompt('system/response-auto');
  return prompt('system/response-language', 'en', { language });
}

function references(title, files) {
  return Array.from(files, file => `${title}: ${file.name}\n${file.text}`);
}

function buildInstructions(mode, settings = {}, library = []) {
  const { id, name, files, context } = mode;
  if (id === 'plain') return PLAIN_INSTRUCTIONS;
  const { uiLocale, smart } = settings;
  const base = settings.baseInstructions || BASE_INSTRUCTIONS;
  const role = localizeMode(mode, uiLocale).instructions;
  return paragraphs([
    localizeBaseInstructions(base, uiLocale, settings),
    `Mode: ${name}\n${role}`,
    MATH_INSTRUCTIONS, DIAGRAM_INSTRUCTIONS,
    context && `Background:\n${context}`,
    ...references('Reference', files || []),
    library.length && prompt('system/document-context'),
    ...references('Context', library),
    languageRule(mode, settings),
    smart && prompt('system/web-research'),
  ]);
}

function notesLocale(settings) {
  switch (settings.language || 'Auto') {
    case 'Auto':
    case 'Interface':
      return settings.uiLocale;
    default: {
      const language = responseLanguage(settings);
      return interfaceLocales.find(item => localeResponseLanguage(item.id) === language)?.id;
    }
  }
}

function actionText({ kind, session, transcriptGroup }, selected) {
  if (kind === 'notes' && session.notes) return prompt('actions/update-notes');
  if (kind === 'latest' && selected) {
    return transcriptGroup ? prompt('actions/explain-utterance') : SELECTED_TRANSCRIPT_PROMPT;
  }
  return (ACTIONS[kind] || ACTIONS.assist).prompt;
}

function requestBody(input, speech, selected, incremental) {
  const { kind, mode, preferences, session, documents, screenText } = input;
  const sections = [];
  if (speech.text) {
    const heading = selected ? SELECTED_TRANSCRIPT_HEADING : incremental ? NEW_TRANSCRIPT_HEADING : TRANSCRIPT_HEADING;
    sections.push(heading + ':\n' + speech.text);
  }
  if (speech.latestSpeaker) sections.push('Latest speaker: ' + speech.latestSpeaker);
  if (session.notes && usesWholeTranscript(kind)) sections.push('Saved notes:\n' + session.notes);
  if (mode.notesTemplate && kind === 'notes') {
    const localized = localizeMode(mode, notesLocale(preferences));
    sections.push('Notes template:\n' + localized.notesTemplate);
  }
  if (screenText) sections.push('Screen transcription:\n' + screenText);
  if (documents.length) {
    // Limit document data to the two fields in the model contract.
    const sources = documents.map(doc => ({ name: doc.name, text: doc.text }));
    sections.push(prompt('system/attachments') + '\n' + JSON.stringify(sources) + '\n\nUser request:');
  }
  const task = input.text.trim() || actionText(input, selected);
  if (task) sections.push(task);
  return sections.join('\n\n');
}

function defaultTitle(input, selected, speech) {
  if (selected && input.kind === 'latest') return input.transcriptGroup ? 'Explain this utterance' : 'Ask about this line';
  if (input.hasImage) return ACTIONS.screen.label;
  if (!speech.text) return (ACTIONS[input.kind] || ACTIONS.assist).label;
}

// The chat label may quote a transcript even when the model gets much more context.
function messageTitle(input, speech, selected) {
  const question = input.text.trim();
  const quote = (input.hasImage || input.screenText) && speech.text;
  const visible = paragraphs([question, quote, input.screenText]);
  const labelKey = visible ? undefined : defaultTitle(input, selected, speech);
  const title = { label: visible || labelKey || speech.text, labelKey };
  if (quote || (speech.text && !visible && !labelKey)) {
    title.transcriptLabel = {
      offset: question ? question.length + 2 : 0,
      length: speech.text.length,
      lines: speech.lines,
    };
  }
  return title;
}

function knowledgeQuery({ mode, text, screenText }, speech) {
  if (mode.id === 'plain') return '';
  const excerpts = [text.slice(0, 4000), speech.text.slice(-1600), screenText.slice(0, 2400)];
  return excerpts.filter(Boolean).join('\n');
}

function requestDetails({ mode, preferences, hasImage, screenText, documents }, speech, library) {
  const names = files => files.map(file => file.name);
  return {
    screenTranscription: Boolean(screenText),
    transcriptCount: speech.count,
    omittedTranscriptSegments: speech.omitted,
    files: names([...(mode.files || []), ...library]),
    mode: mode.name,
    screen: hasImage,
    smart: Boolean(preferences.smart),
    ...(documents.length ? { attachedDocuments: names(documents) } : {}),
  };
}

function buildRequest(options) {
  const { text = '', kind = 'assist', session, mode, preferences = {}, context = [], documents = [],
    hasImage = false, transcriptIndex, transcriptGroup, screenText = '', newNotesOnly = false, autoReplyEnd } = options;
  const input = { kind, session, mode, preferences, documents, text: String(text), hasImage, screenText, transcriptGroup };
  const library = mode.id === 'plain' ? [] : context;
  const incremental = kind === 'notes' && Boolean(session.notes) && newNotesOnly;
  const speech = selectTranscript(session, kind, transcriptIndex, incremental, transcriptGroup, autoReplyEnd);
  const selected = Number.isInteger(transcriptIndex);
  const message = messageTitle(input, speech, selected);
  message.prompt = requestBody(input, speech, selected, incremental);
  message.instructions = buildInstructions(mode, preferences, library);
  message.transcriptKeys = speech.keys;
  message.knowledgeQuery = knowledgeQuery(input, speech);
  if (kind === 'notes') {
    const keys = [...coveredNotesKeys(session), ...speech.includedKeys];
    message.notesTranscriptKeys = [...new Set(keys)];
    message.notesSource = speech.text;
  }
  message.context = requestDetails(input, speech, library);
  return message;
}

module.exports = { ...presets, ...actions, buildRequest, buildInstructions, selectTranscript, transcriptKey };
