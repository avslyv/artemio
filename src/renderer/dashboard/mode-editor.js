window.createArtemioModeEditor = function createModeEditor({ $, act, setOptions, modeName, t, getState, getLocale, isVisible, onChange }) {
  let editingModeId = null;
  let modeActionPending = false;
  let modeStatus = '', sharedPromptsStatus = '';
  let previewKey, previewTimer;

  function renderEditorField(id, value, reset = false) {
    const input = $(id);
    value ??= '';
    if ((reset || input.dataset.saved === undefined || input.value === input.dataset.saved) && input.value !== value) {
      input.value = value;
    }
    input.dataset.saved = value;
  }
  function render(s) {
    const busy = s.busy || s.requesting;
    const findMode = id => s.modes.find(entry => entry.id === id);
    const mode = findMode(editingModeId) ?? findMode(s.modeId) ?? s.modes[0];
    if (!mode) return;
    editingModeId = mode.id;
    setOptions($('mode-select'), s.modes.map(m => [m.id, m.id === s.modeId ? t('{mode} (active)', {mode:modeName(t,m)}) : modeName(t,m)]), mode.id);
    const reset = $('mode-name').dataset.mode !== mode.id;
    renderEditorField('mode-name', modeName(t, mode), reset);
    renderEditorField('mode-instructions', mode.instructions, reset);
    renderEditorField('mode-notes-template', mode.notesTemplate, reset);
    $('mode-name').dataset.mode = mode.id;
    const plain = mode.id === 'plain';
    $('mode-editor').hidden = $('duplicate-mode').hidden = $('mode-preview-help').hidden = plain;
    $('plain-mode-help').hidden = !plain;
    $('activate-mode').hidden = mode.id === s.modeId;
    const builtIn = s.builtinModeIds?.includes(mode.id);
    $('delete-mode').hidden = builtIn !== false;
    $('reset-mode').hidden = plain || !builtIn;
    $('mode-select').disabled = modeActionPending;
    for (const id of ['save-mode', 'reset-mode', 'duplicate-mode', 'activate-mode', 'delete-mode', 'new-mode', 'save-base']) $(id).disabled = !!busy || modeActionPending;
    for (const id of ['mode-name', 'mode-instructions', 'mode-notes-template', 'base-instructions', 'transcribe-instructions']) $(id).readOnly = modeActionPending;
    renderEditorField('base-instructions', s.preferences.baseInstructions);
    renderEditorField('transcribe-instructions', s.preferences.transcribeInstructions);
    $('mode-status').textContent = t(modeStatus);
    $('mode-status').hidden = !modeStatus;
    $('shared-prompts-status').textContent = t(sharedPromptsStatus);
    $('shared-prompts-status').hidden = !sharedPromptsStatus;
    updateModePreview();
  }

  function modeDraft() {
    const name = $('mode-name').value;
    const instructions = $('mode-instructions').value;
    const notesTemplate = $('mode-notes-template').value;
    return { id: editingModeId, name, instructions, notesTemplate };
  }

  function updateModePreview() {
    const state = getState();
    if (!state || !isVisible() || !$('mode-preview').open) return;
    const { id, name, instructions } = modeDraft();
    const draft = { id, name, instructions };
    const { baseInstructions, language, smart, systemContext } = state.preferences;
    const context = systemContext ? state.contextItems.filter(item => item.enabled) : [];
    const key = JSON.stringify([draft, baseInstructions, language, getLocale(), smart, context]);
    if (previewKey === key) return;
    previewKey = key;
    clearTimeout(previewTimer);
    $('mode-preview-text').value = '';
    previewTimer = setTimeout(async () => {
      const result = await act('preview-mode', draft);
      if (previewKey !== key) return;
      if (result.ok) $('mode-preview-text').value = result.value;
      else previewKey = undefined;
    }, 120);
  }

  async function changeModeSettings(name, payload, onSuccess) {
    if (modeActionPending) return;
    modeActionPending = true;
    render(getState());
    let next;
    try {
      const result = await act(name, payload);
      if (result.ok) {
        next = result.value;
        onSuccess(next);
      }
    } finally {
      modeActionPending = false;
      onChange(next || getState());
    }
  }
  $('mode-select').onchange = () => {
    editingModeId = $('mode-select').value;
    modeStatus = '';
    render(getState());
  };
  $('mode-preview').ontoggle = updateModePreview;
  for (const id of ['mode-name', 'mode-instructions', 'mode-notes-template']) $(id).oninput = () => {
    modeStatus = '';
    $('mode-status').hidden = true;
    updateModePreview();
  };
  $('new-mode').onclick = async () => {
    await changeModeSettings('new-mode', undefined, s => { editingModeId = s.modeId; modeStatus = ''; });
    $('mode-name').focus();
  };
  $('duplicate-mode').onclick = async () => {
    await changeModeSettings('duplicate-mode', modeDraft(), s => {
      editingModeId = s.createdModeId;
      modeStatus = 'Copy created. Make it active to use it in chat.';
    });
    $('mode-name').focus();
  };
  $('save-mode').onclick = () => changeModeSettings('save-mode', modeDraft(), () => {
    delete $('mode-name').dataset.mode;
    modeStatus = 'Saved';
  });
  $('reset-mode').onclick = async () => {
    const mode = getState().modes.find(m => m.id === editingModeId);
    if (window.confirm(t('Restore defaults for “{name}”? Changes to the name, instructions and notes template will be lost.', { name: modeName(t, mode) }))) {
      await changeModeSettings('reset-mode', mode.id, () => {
        delete $('mode-name').dataset.mode;
        modeStatus = 'Mode defaults restored.';
      });
    }
  };
  $('activate-mode').onclick = () => changeModeSettings('mode', editingModeId, () => { modeStatus = 'Active mode changed'; });
  $('delete-mode').onclick = async () => {
    const mode = getState().modes.find(m => m.id === editingModeId);
    if (window.confirm(t('Delete the mode “{name}”?',{name:modeName(t,mode)}))) {
      await changeModeSettings('delete-mode', mode.id, () => { editingModeId = null; modeStatus = ''; });
    }
  };
  for (const id of ['base-instructions', 'transcribe-instructions']) $(id).oninput = () => {
    sharedPromptsStatus = '';
    $('shared-prompts-status').hidden = true;
  };
  $('save-base').onclick = () => changeModeSettings('preferences', {
    baseInstructions: $('base-instructions').value,
    transcribeInstructions: $('transcribe-instructions').value,
  }, () => {
    delete $('base-instructions').dataset.saved;
    delete $('transcribe-instructions').dataset.saved;
    sharedPromptsStatus = 'Saved';
  });

  return { render };
};
