const { linkedChatProvider } = require('../providers/chat-routing.cjs');
const { isDirectProvider } = require('../providers/catalog.cjs');

function normalizeServiceTier(model, tier) {
  return model?.serviceTiers?.some(option => option.id === tier) ? tier : 'default';
}

function normalizeEffort(model, effort) {
  return model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === effort)
    ? effort : model?.defaultReasoningEffort || 'low';
}

function smartEffort(model, effort) {
  const supportsHigh = model?.supportedReasoningEfforts?.some(option => option.reasoningEffort === 'high');
  return supportsHigh && !['high', 'xhigh', 'max'].includes(effort) ? 'high' : effort;
}

function briefEffort(options, selected) {
  const levels = ['none', 'minimal', 'low', 'medium'];
  for (const level of levels) {
    if (level === selected) break;
    if (level === 'medium' && !['high', 'xhigh', 'max', 'ultra'].includes(selected)) break;
    if (options.some(option => option.reasoningEffort === level)) return level;
  }
  return selected;
}

// Only use a visible, text-capable Mini advertised by the same Codex account.
// Prefer the exact model family. Never change the selected service tier.
function quickModel(state, selection) {
  if (state.selectedProvider !== 'codex') return;
  const id = selection.selectedModel || '';
  const family = /^(gpt-\d+)(?:\.\d+)?(?:-codex)?$/u.exec(id);
  if (!family) return;
  const choices = state.models.filter(model => !model.hidden && !model.disabled &&
    /^(gpt-\d+)(?:\.\d+)?(?:-codex)?-mini$/u.exec(model.model)?.[1] === family[1] &&
    (!model.inputModalities || model.inputModalities.includes('text')) &&
    (!selection.selectedServiceTier || normalizeServiceTier(model, selection.selectedServiceTier) === selection.selectedServiceTier));
  return choices.find(model => model.model === id + '-mini') || choices[0];
}

function createProviderModels(parts) {
  const providersState = parts.providers.state;
  const answersState = parts.answers.state;

  function preferredSettings(session) {
    const provider = linkedChatProvider(session);
    if (!provider) {
      const saved = session?.apiSelection;
      return {
        selectedModel: saved?.provider === providersState.selectedProvider && saved.model ? saved.model : providersState.selectedModel,
        selectedEffort: providersState.selectedEffort,
        selectedServiceTier: providersState.selectedServiceTier,
      };
    }
    const selection = session[`${provider}ModelSettings`] || { selectedModel: '', selectedEffort: '', selectedServiceTier: 'default' };
    if (provider === 'codex' && !selection.selectedModel && selection.selectedEffort &&
        !reasoningEfforts(session.codexTarget.model).some(option => option.reasoningEffort === selection.selectedEffort)) {
      return { ...selection, selectedEffort: '' };
    }
    return selection;
  }

  // A quota change can be temporary. Keep the saved provider and chat choices intact.
  function answerSettings(session = parts.sessions.active()) {
    const { selectedProvider, codexConnection, models } = providersState;
    if (selectedProvider !== 'codex' || !codexConnection) return preferredSettings(session);
    const preferred = codexConnection.temporarySettings?.get(session?.codexTarget ? session : codexConnection)
      || preferredSettings(session);
    if (!preferred.selectedModel && session?.codexTarget && canInheritModel(session)) return preferred;
    const model = modelById(preferred.selectedModel) || models.find(m => m.isDefault) || models[0];
    return model ? selectionForModel(preferred, { model: model.model })
      : { selectedModel: '', selectedEffort: '', selectedServiceTier: 'default' };
  }

  function canInheritModel(session) {
    const target = session?.codexTarget;
    if (!target || !providersState.codexConnection) return true;
    return !providersState.codexConnection.restricted && (!target.model || !!modelById(target.model));
  }

  function modelById(id) {
    return providersState.models.find(entry => entry.model === id);
  }

  function reasoningEfforts(modelId) {
    return modelById(modelId)?.supportedReasoningEfforts || [];
  }

  function selectionForModel(current, change) {
    const model = modelById(change.model || current.selectedModel);
    if (!model) throw new Error('The selected model is unavailable. Reconnect to reload the model list.');
    const tier = normalizeServiceTier(model, change.serviceTier || current.selectedServiceTier);
    // Stale inherited choices fall back to standard. Reject unsupported explicit changes.
    if (change.serviceTier && tier !== change.serviceTier) {
      throw new Error('The requested speed is not available with this model.');
    }
    return {
      selectedModel: model.model,
      selectedServiceTier: tier,
      selectedEffort: normalizeEffort(model, change.effort || current.selectedEffort),
    };
  }

  function selectAnswerModel(payload) {
    if (answersState.busy || answersState.requesting) throw new Error('Wait for the answer to finish before selecting another model.');
    const session = parts.sessions.active();
    const provider = linkedChatProvider(session);
    const key = `${provider}ModelSettings`;
    if (provider && payload.model === '') {
      if (!canInheritModel(session)) throw new Error('The selected model is unavailable. Reconnect to reload the model list.');
      delete session[key];
      return;
    }

    const selection = answerSettings(session);
    if (provider === 'codex' && !payload.model && !selection.selectedModel && Object.hasOwn(payload, 'effort')) {
      if (payload.effort === '') {
        delete session[key];
        return;
      }
      if (!reasoningEfforts(session.codexTarget.model).some(option => option.reasoningEffort === payload.effort)) {
        throw new Error('This reasoning effort is not available for the selected model.');
      }
      session[key] = { ...selection, selectedEffort: payload.effort };
      return;
    }
    const next = selectionForModel(selection, payload);
    const { codexConnection } = providersState;
    if (providersState.selectedProvider === 'codex' && codexConnection?.restricted) {
      codexConnection.temporarySettings ??= new WeakMap();
      codexConnection.temporarySettings.set(provider ? session : codexConnection, next);
      return;
    }
    if (provider) {
      session[key] = next;
      return;
    }
    Object.assign(providersState, next);
    if (isDirectProvider(providersState.selectedProvider)) session.apiSelection = { provider: providersState.selectedProvider, model: next.selectedModel };
  }

  const actions = {
    'answer-model': async payload => {
      const session = parts.sessions.active();
      const model = answerSettings(session).selectedModel;
      selectAnswerModel(payload);
      if (answerSettings(session).selectedModel !== model) parts.tracker.reset();
      parts.persistence.save();
      parts.presentation.update();
      return parts.presentation.snapshot();
    },
  };

  return { answerSettings, canInheritModel, reasoningEfforts, actions };
}

module.exports = { createProviderModels, normalizeServiceTier, normalizeEffort, smartEffort, briefEffort, quickModel };
