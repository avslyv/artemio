window.createArtemioMaterialsView = function createMaterialsView({ $, act, setOptions, escape, chars, t, getState, getLocale, isVisible, onChange }) {
  let editingTextId = null, editingMaterialProfileId = null, editingProfileNameId = null;
  let materialProfileActionPending = false;
  const shortDate = ms => ms ? new Date(ms).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' }) : '';

  function materialsForProfile(items, id, s) {
    const globalId = s.materialProfiles[0].id;
    return items.filter(item => (item.profileId ?? globalId) === id);
  }
  function editedMaterialProfile(s = getState()) {
    return s.materialProfiles.find(profile => profile.id === (editingMaterialProfileId || s.materialProfileId)) || s.materialProfiles[0];
  }
  const drafts = new Map();
  const dictionary = $('vocabulary-source');
  const sample = $('vocabulary-sample');
  const output = $('vocabulary-output');
  let sampleRevision = 0;
  function resetSample() {
    sampleRevision++;
    output.textContent = '';
  }
  sample.oninput = resetSample;
  $('vocabulary-check').onsubmit = async event => {
    event.preventDefault();
    resetSample();
    if (!sample.value.trim()) return sample.focus();
    const revision = sampleRevision;
    const result = await act('test-vocabulary', {source:dictionary.value, text:sample.value});
    if (result.ok && revision === sampleRevision) output.textContent = result.value;
  };
  const savedText = (profile, s) => (profile.builtIn ? s.preferences.globalVocabulary : profile.vocabulary) || '';
  function renderVocabulary(profile, s) {
    for (const id of drafts.keys()) if (!s.materialProfiles.some(p => p.id === id)) drafts.delete(id);
    const source = drafts.get(profile.id) ?? savedText(profile, s);
    if (dictionary.dataset.profile !== profile.id) {
      $('vocabulary-status').textContent = '';
      sample.value = '';
      resetSample();
    }
    dictionary.dataset.profile = profile.id;
    if (dictionary.value !== source) dictionary.value = source;
    $('vocabulary-reset').disabled = $('vocabulary-save').disabled = !drafts.has(profile.id) || materialProfileActionPending;
  }
  dictionary.oninput = () => {
    resetSample();
    drafts.set(dictionary.dataset.profile, dictionary.value);
    $('vocabulary-status').textContent = '';
    renderVocabulary(editedMaterialProfile(), getState());
  };
  $('vocabulary-reset').onclick = () => {
    resetSample();
    drafts.delete(dictionary.dataset.profile);
    renderVocabulary(editedMaterialProfile(), getState());
  };
  $('vocabulary-save').onclick = async () => {
    const profileId = dictionary.dataset.profile;
    const source = dictionary.value;
    await changeMaterialProfile('save-vocabulary', { profileId, source }, () => {
      if (drafts.get(profileId) !== source) return;
      drafts.delete(profileId);
      if (profileId === dictionary.dataset.profile) $('vocabulary-status').textContent = t('Dictionary saved');
    });
    renderVocabulary(editedMaterialProfile(), getState());
  };
  function render(s) {
    const profile = editedMaterialProfile(s);
    renderVocabulary(profile, s);
    setOptions($('materials-select'), s.materialProfiles.map(item => [item.id, item.name]), profile.id);
    $('rename-material-profile').hidden = !!profile.builtIn;
    $('delete-material-profile').hidden = !!profile.builtIn;
    $('delete-material-profile').disabled = materialProfileActionPending;
    $('save-material-profile').disabled = materialProfileActionPending;
    const items = materialsForProfile(s.contextItems, profile.id, s);
    renderContext(items);
    renderKnowledge(s, materialsForProfile(s.knowledgeDocuments, profile.id, s));
  }
  function startItem(item, disabled) {
    const row = document.createElement('label');
    row.className = 'check';
    const box = materialCheckbox(item);
    box.toggleAttribute('disabled', disabled);
    const description = document.createElement('span');
    const details = document.createElement('small');
    const parts = [t(item.kind === 'file' ? 'File' : 'Text'), chars(item.chars)];
    if (item.missing) parts.push(t('file not found'));
    details.textContent = parts.join(' · ');
    description.textContent = item.name ?? '';
    description.append(details);
    row.append(box, description);
    return row;
  }

  function renderStart(snapshot) {
    const { materialProfiles, materialProfileId, contextItems, modeId, contextChars } = snapshot;
    const profile = materialProfiles.find(entry => entry.id === materialProfileId);
    const items = materialsForProfile(contextItems, materialProfileId, snapshot);
    const plain = modeId === 'plain';
    $('start-material-profile').textContent = t('Materials profile: {name}', { name: profile.name });
    $('start-plain').hidden = !plain;
    const list = $('start-context');
    list.classList.toggle('muted', plain);
    if (items.length) {
      list.replaceChildren(...items.map(item => startItem(item, plain)));
    } else {
      list.innerHTML = `<p class="empty">${t('No context yet.')} <button class="link" data-goto="materials">${t('Add files or text')}</button></p>
       <p class="hint">${t('You can also add files to the knowledge base on the Context page.')}</p>`;
    }
    clearChat.hidden = plain || !items.some(entry => entry.enabled);
    $('start-context-total').textContent = items.length ? t('Ticked: {characters}', { characters: chars(contextChars) }) : '';
  }

  const clearChat = document.querySelector('[data-untick-all="chat"]');
  clearChat.onclick = () => act('untick-all-context', getState().materialProfileId);
  function materialCheckbox(item) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.toggle = item.id;
    input.toggleAttribute('checked', Boolean(item.enabled));
    return input;
  }

  async function changeSelection(event) {
    const input = event.target.closest('[data-toggle]');
    if (input) {
      const selection = { id: input.dataset.toggle, enabled: input.checked };
      const { ok } = await act('update-context', selection);
      if (!ok) input.checked = !input.checked;
    }
  }
  for (const id of ['start-context', 'context-list']) {
    $(id).addEventListener('change', changeSelection);
  }

  function contextRow(item) {
    const row = document.createElement('div');
    row.className = 'item';
    const box = materialCheckbox(item);
    box.setAttribute('aria-label', t('Include “{name}” in user context', { name: item.name }));

    const body = document.createElement('span');
    body.className = 'item-main';
    const name = document.createElement('strong');
    name.textContent = item.name;
    const details = document.createElement('small');
    const origin = item.kind === 'file' ? item.path : t('Pasted text');
    details.textContent = [origin, chars(item.chars), t('updated {date}', { date: shortDate(item.updatedAt) })].join(' · ');
    if (item.missing) {
      const warning = document.createElement('em');
      warning.textContent = t('file not found, using the last copy');
      details.append(' · ', warning);
    }
    body.append(name, details);
    row.append(box, body);
    function button(action, label) {
      const control = document.createElement('button');
      control.className = 'secondary';
      control.dataset[action] = item.id;
      control.textContent = label;
      row.append(control);
    }
    if (item.kind === 'text') button('edit', t('Edit'));
    button('remove', t('Remove'));
    return row;
  }

  function renderContext(items) {
    const list = $('context-list');
    if (items.length) list.replaceChildren(...items.map(contextRow));
    else {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = t('No context yet.');
      list.replaceChildren(empty);
    }
    const selected = items.filter(item => item.enabled);
    document.querySelector('[data-untick-all="profile"]').hidden = !selected.length;
    const total = selected.reduce((sum, item) => sum + item.chars, 0);
    $('context-total').textContent = items.length ? t('Checked in this profile: {characters}.', {characters:chars(total)}) : '';
  }
  function renderKnowledge(s, documents) {
    $('add-knowledge-files').disabled = !!s.importingKnowledge;
    $('knowledge-import-status').hidden = !s.importingKnowledge;
    $('knowledge-agent').checked = !!s.preferences.knowledgeAgent;
    const status = {
      idle: 'The local semantic model downloads once when you add documents (135 MB).',
      downloading: 'Downloading the local semantic model (135 MB). Keyword search is available.',
      indexing: 'Indexing documents for semantic search. Keyword search is available.',
      ready: 'Local keyword and semantic search are ready.',
      unavailable: 'Semantic search is unavailable. Keyword search is still available.',
    }[s.knowledgeIndexStatus || 'idle'];
    const indexStatus = $('knowledge-index-status');
    if (indexStatus.textContent !== t(status)) indexStatus.textContent = t(status);
    $('retry-knowledge-index').hidden = s.knowledgeIndexStatus !== 'unavailable';
    const list = $('knowledge-list');
    const signature = JSON.stringify([getLocale(), documents]);
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.innerHTML = documents.map(({id, name, chars: length}) => `<div class="item">
      <span class="item-main"><strong>${escape(name)}</strong><small>${chars(length)}</small></span>
      <button class="secondary" data-remove-knowledge="${escape(id)}" aria-label="${escape(t('Remove knowledge base document “{name}”',{name}))}">${t('Remove')}</button>
      </div>`).join('') || `<p class="empty">${t('No files in the knowledge base yet.')}</p>`;
  }

  function selectMaterialProfileForEditing(id) {
    editingMaterialProfileId = id;
    $('material-profile-editor').hidden = true;
    closeTextEditor();
  }
  function openProfileNameEditor(profile) {
    editingProfileNameId = profile?.id ?? null;
    $('material-profile-name').value = profile?.name ?? '';
    $('material-profile-editor').hidden = false;
    $('material-profile-name').focus();
  }
  async function changeMaterialProfile(name, payload, onSuccess) {
    if (materialProfileActionPending) return;
    materialProfileActionPending = true;
    $('save-material-profile').disabled = true;
    $('delete-material-profile').disabled = true;
    try {
      const result = await act(name, payload);
      if (result.ok && result.value) {
        onSuccess(result.value);
        onChange(result.value);
      }
    } finally {
      materialProfileActionPending = false;
      $('save-material-profile').disabled = false;
      $('delete-material-profile').disabled = false;
    }
  }
  $('materials-select').onchange = () => {
    selectMaterialProfileForEditing($('materials-select').value);
    render(getState());
  };
  $('new-material-profile').onclick = () => openProfileNameEditor();
  $('rename-material-profile').onclick = () => openProfileNameEditor(editedMaterialProfile());
  $('delete-material-profile').onclick = () => {
    const profile = editedMaterialProfile();
    if (profile.builtIn) return;
    return changeMaterialProfile('delete-material-profile', profile.id, next => {
      if (!editingMaterialProfileId || editingMaterialProfileId === profile.id) {
        selectMaterialProfileForEditing(next.materialProfiles[0].id);
        if (isVisible()) $('materials-select').focus();
      }
    });
  };
  $('cancel-material-profile').onclick = () => { $('material-profile-editor').hidden = true; };
  $('material-profile-editor').onsubmit = event => {
    event.preventDefault();
    const id = editingProfileNameId;
    return changeMaterialProfile('save-material-profile', { id, name: $('material-profile-name').value },
      next => selectMaterialProfileForEditing(next.createdMaterialProfileId || id));
  };
  function openTextEditor(item, content = '') {
    editingTextId = item?.id ?? null;
    const title = $('text-name');
    title.value = item?.name ?? '';
    $('text-body').value = content;
    $('text-editor').hidden = false;
    title.focus();
  }
  function closeTextEditor() {
    editingTextId = null;
    $('text-editor').hidden = true;
  }

  async function saveText() {
    const id = editingTextId;
    const name = $('text-name').value;
    const text = $('text-body').value;
    const result = id
      ? await act('update-context', { id, name, text })
      : await act('add-context-text', { profileId: editedMaterialProfile().id, name, text });
    if (result.ok) closeTextEditor();
  }

  $('add-files').onclick = () => act('add-context-files', editedMaterialProfile().id);
  $('add-text').onclick = () => openTextEditor();
  $('text-cancel').onclick = closeTextEditor;
  $('text-save').onclick = saveText;

  async function editItem(item) {
    const response = await act('context-text', item.id);
    if (!response.ok) return;
    // The user can switch profiles while the main process reads the text.
    const state = getState();
    const profileId = item.profileId ?? state.materialProfiles[0].id;
    if (profileId === editedMaterialProfile(state).id) {
      openTextEditor(item, response.value);
    }
  }

  $('context-list').onclick = async ({ target }) => {
    const edit = target.closest('[data-edit]');
    const remove = target.closest('[data-remove]');
    if (!edit && !remove) return;
    const id = edit ? edit.dataset.edit : remove.dataset.remove;
    const item = getState().contextItems.find(entry => entry.id === id);
    if (!item) return;
    if (edit) return editItem(item);
    const question = item.kind === 'file' ? 'Unlink “{name}” from your context?' : 'Remove “{name}” from your context?';
    if (window.confirm(t(question, { name: item.name }))) await act('remove-context', id);
  };

  // Knowledge base
  $('add-knowledge-files').onclick = () => act('add-knowledge-files', editedMaterialProfile().id);
  $('retry-knowledge-index').onclick = () => act('retry-knowledge-index');
  $('knowledge-agent').onchange = () => act('widget-preferences', {knowledgeAgent:$('knowledge-agent').checked});
  $('knowledge-list').onclick = async event => {
    const button = event.target.closest('[data-remove-knowledge]');
    const document = getState()?.knowledgeDocuments?.find(item => item.id === button?.dataset.removeKnowledge);
    if (document && window.confirm(t('Remove “{name}” from the knowledge base?', {name:document.name}))) {
      await act('remove-knowledge-document', document.id);
    }
  };
  document.querySelector('[data-untick-all="profile"]').onclick = () => act('untick-all-context', editedMaterialProfile().id);

  return {
    render,
    resetEditor: () => selectMaterialProfileForEditing(null),
    renderStart,
  };
};
