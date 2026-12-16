const { defaultModes, newMode, BASE_INSTRUCTIONS, TRANSCRIBE_INSTRUCTIONS, upgradeModes } = require('./mode-presets.cjs');
const { version } = require('../prompts/registry.cjs');
const { applyEdits, editedValues, hasEdit } = require('../prompts/overrides.cjs');

const PROFILE_VERSION = 1;
const builtins = new Map(defaultModes().map(mode => [mode.id, mode]));
const shared = { baseInstructions: BASE_INSTRUCTIONS, transcribeInstructions: TRANSCRIBE_INSTRUCTIONS };
const fields = ['name', 'instructions', 'notesTemplate'];

function storeMode(mode) {
  const preset = builtins.get(mode.id);
  if (!preset) {
    // A copy is independent of its parent. Only a new, untouched notes template follows the locale.
    const custom = { ...mode, custom: true };
    const defaults = newMode(mode.id);
    for (const key of ['name', 'notesTemplate']) {
      if (!hasEdit(mode, key) && mode[key] === defaults[key]) delete custom[key];
    }
    return custom;
  }
  const record = { ...mode };
  for (const key of fields) delete record[key];
  const defaults = Object.fromEntries(fields.map(key => [key, preset[key]]));
  record.overrides = editedValues(mode, defaults);
  return record;
}

function readMode(stored) {
  const { overrides, custom, ...record } = stored;
  const preset = builtins.get(record.id);
  if (custom || !preset) {
    const mode = { ...newMode(record.id), ...record };
    return applyEdits(mode, custom ? record : overrides, fields);
  }
  return applyEdits({ ...preset, files: [], ...record }, overrides, fields);
}

function storePrompts(state) {
  if (!state.preferences && !state.modes) return state;
  const result = { ...state };
  result.promptProfile = {
    version: PROFILE_VERSION, catalogVersion: version,
    shared: editedValues(state.preferences || {}, shared),
  };
  if (state.preferences) {
    result.preferences = { ...state.preferences };
    for (const key of Object.keys(shared)) delete result.preferences[key];
  }
  if (state.modes) result.modes = state.modes.map(storeMode);
  return result;
}

function restorePrompts(saved, preferences) {
  const profile = saved.promptProfile;
  if (profile) {
    if (profile.version !== PROFILE_VERSION) throw new Error('Unsupported prompt profile version.');
    applyEdits(preferences, profile.shared, Object.keys(shared));
  }
  if (!saved.modes?.length) return defaultModes();
  if (!profile) return upgradeModes(saved.modes);
  return upgradeModes(saved.modes.map(readMode), { legacy: false });
}

module.exports = { storePrompts, restorePrompts, PROFILE_VERSION };
