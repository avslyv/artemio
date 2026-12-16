const { resolveLocale, localeResponseLanguage } = require('../shared/i18n.js');
const { manifest, prompt, digest } = require('../prompts/registry.cjs');
const { hasEdit } = require('../prompts/overrides.cjs');
const legacy = require('../prompts/legacy-defaults.json');

const BASE_INSTRUCTIONS = prompt('system/base');
const TRANSCRIBE_INSTRUCTIONS = prompt('system/transcription');
const PLAIN_INSTRUCTIONS = prompt('system/plain');
const CUSTOM_MODE_NAME = 'Custom mode';
const catalog = new Map(manifest.modes.map(({ id, name, notes }) => [id, {
  id, name,
  instructions: id === 'plain' ? '' : prompt('modes/' + id),
  context: '',
  notesTemplate: notes === false ? '' : prompt('system/notes'),
}]));

const MODE_TEMPLATES = Array.from(catalog.values(), ({ id, name, instructions }) => [id, name, instructions]);

function defaultModes() {
  return Array.from(catalog.values(), preset => ({ ...preset, files: [] }));
}

function newMode(id) {
  return { id, name: CUSTOM_MODE_NAME, instructions: '', context: '', notesTemplate: prompt('system/custom-notes'), files: [] };
}

function localizeMode(mode, locale) {
  if (resolveLocale(locale) === 'en') return mode;
  const preset = catalog.get(mode.id);
  const result = { ...mode, instructions: mode.instructions, notesTemplate: mode.notesTemplate };
  if (preset?.instructions && !hasEdit(mode, 'instructions') && mode.instructions === preset.instructions) {
    result.instructions = prompt('modes/' + mode.id, locale);
  }
  const key = preset ? 'system/notes' : 'system/custom-notes';
  if (!hasEdit(mode, 'notesTemplate') && mode.notesTemplate === prompt(key)) {
    result.notesTemplate = prompt(key, locale);
  }
  return result;
}

function localizeBaseInstructions(value, locale, preferences) {
  return value === BASE_INSTRUCTIONS && !hasEdit(preferences, 'baseInstructions') ? prompt('system/base', locale) : value;
}

function localizeTranscribeInstructions(value, locale, preferences) {
  return value === TRANSCRIBE_INSTRUCTIONS && !hasEdit(preferences, 'transcribeInstructions')
    ? prompt('system/transcription', locale) : value;
}

// Only unversioned histories used a complete copy of the built-in text.
function refreshLegacyMode(mode) {
  const preset = catalog.get(mode.id);
  if (!preset) return mode;
  const changes = {};
  for (const [field, key] of [['instructions', 'modes/' + mode.id], ['notesTemplate', 'system/notes']]) {
    const value = mode[field];
    if (typeof value !== 'string' || value === preset[field] || hasEdit(mode, field)) continue;
    if (preset[field] && legacy[key]?.includes(digest(value))) changes[field] = preset[field];
  }
  return Object.keys(changes).length ? { ...mode, ...changes } : mode;
}

function upgradeModes(saved, { legacy = true } = {}) {
  const rows = legacy ? saved.map(refreshLegacyMode) : saved.slice();
  const present = new Set(rows.map(row => row.id));

  function insert(id, anchor) {
    if (present.has(id)) return;
    let index = rows.length;
    if (anchor) {
      const match = rows.findIndex(row => row.id === anchor);
      index = match < 0 ? rows.findIndex(row => row.id === 'plain') : match + 1;
    }
    rows.splice(index, 0, { ...catalog.get(id), files: [] });
    present.add(id);
  }

  insert('assessment');
  insert('plain');
  insert('exam', 'assessment');
  insert('exam-practice', 'exam');
  insert('project-defense', 'recruiter');
  insert('negotiations', 'project-defense');
  insert('troubleshooting', 'negotiations');
  insert('interpreter', 'troubleshooting');
  return rows;
}

function responseLanguage({ language, uiLocale }) {
  return language === 'Interface' ? localeResponseLanguage(uiLocale) : language || 'Auto';
}

module.exports = {
  PLAIN_INSTRUCTIONS, BASE_INSTRUCTIONS, TRANSCRIBE_INSTRUCTIONS, MODE_TEMPLATES, CUSTOM_MODE_NAME,
  defaultModes, newMode, upgradeModes, localizeMode, localizeBaseInstructions, localizeTranscribeInstructions, responseLanguage,
};
