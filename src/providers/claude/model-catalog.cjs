function modelEntry(model) {
  const effortLevels = model.supportedEffortLevels || [];
  return {
    model: model.value, displayName: model.displayName, description: model.description,
    isDefault: model.value === 'default', inputModalities: ['text', 'image'],
    defaultReasoningEffort: 'default',
    supportedReasoningEfforts: effortLevels.length
      ? [{ reasoningEffort: 'default', label: 'Model default' }, ...effortLevels.map(reasoningEffort => ({ reasoningEffort }))]
      : [],
    serviceTiers: model.supportsFastMode ? [{ id: 'fast', name: 'Fast', description: 'Extra usage' }] : [],
  };
}

function advertisedWindow({ value, resolvedModel, displayName, description }, env) {
  if (env.CLAUDE_CODE_DISABLE_1M_CONTEXT === '1') return 200000;
  const advertised = modelWindow(value) || modelWindow(resolvedModel);
  if (advertised === 1000000 || /\b1M[- ](?:token |tokens? of )?context\b/i.test(description || '')) return 1000000;
  return advertised || modelWindow(`${displayName || ''} ${description || ''}`);
}

function modelWindow(model = '') {
  if (/\[1m\]/i.test(model)) return 1000000;
  const version = model.match(/\b(opus|sonnet|haiku|fable|mythos)[ -](\d+)(?:[.-](\d+))?\b/i);
  if (!version) return;
  const [, name, major, minor] = version;
  const family = name.toLowerCase();
  const long = ['fable', 'mythos'].includes(family) || (family === 'opus' && (major >= 5 || (major === '4' && minor >= 7)))
    || (family === 'sonnet' && major >= 5) || (family === 'haiku' && (major >= 6 || (major === '5' && minor >= 5)));
  return long ? 1000000 : 200000;
}

module.exports = { modelEntry, advertisedWindow, modelWindow };
