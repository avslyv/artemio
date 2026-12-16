window.createArtemioTransferView = function createTransferView({ $, act, t, number, getLocale, onImport, onStatus }) {
  const dialog = $('transfer-dialog');
  const options = $('transfer-options');
  const confirm = $('transfer-confirm');
  const cancel = $('transfer-cancel');
  const all = $('transfer-all');
  const chatsToggle = $('transfer-chats');
  const files = $('transfer-files');
  const error = $('transfer-error');
  let current, busy = false;
  const labels = {
    settings: 'App settings', shortcuts: 'Keyboard shortcuts', prompts: 'Modes and instructions',
    replies: 'Quick reply prompts', materials: 'Materials, dictionaries and knowledge base',
  };

  function status(scope, key) {
    if (scope === 'history') return onStatus(key);
    $('profile-status').hidden = !key;
    $('profile-status').textContent = key ? t(key) : '';
  }

  function option(label, detail, checked, meta) {
    const row = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = checked;
    const copy = document.createElement('span');
    copy.className = 'history-copy';
    const title = document.createElement('span');
    title.textContent = label;
    title.title = label;
    copy.append(title);
    if (detail) {
      const note = document.createElement('small');
      note.textContent = detail;
      copy.append(note);
    }
    row.append(box, copy);
    options.append(row);
    current.items.push({ box, ...meta });
  }

  function update() {
    const selected = current.items.filter(item => item.box.checked);
    $('transfer-count').textContent = t('Selected {count}', { count: number(selected.length) });
    all.textContent = t(selected.length === current.items.length ? 'Deselect all' : 'Select all');
    const chats = current.items.filter(item => !item.section);
    chatsToggle.hidden = !chats.length || chats.length === current.items.length;
    chatsToggle.textContent = t(chats.every(item => item.box.checked) ? 'Deselect chats ({count})' : 'Select all chats ({count})', { count: number(chats.length) });
    $('transfer-files-row').hidden = !current.token || !selected.some(item => item.files);
    confirm.disabled = busy || !selected.length;
    all.disabled = chatsToggle.disabled = files.disabled = cancel.disabled = busy;
    options.inert = busy;
  }

  function show(scope, data, selected) {
    const { token, sections = [], chats, name } = data;
    current = { scope, token, items: [] };
    const profile = sections.length > 0;
    $('transfer-title').textContent = t(!token ? 'Export chats' : profile ? 'Import profile' : 'Import chats');
    $('transfer-file').hidden = !name;
    $('transfer-file').textContent = name || '';
    $('transfer-help').textContent = t(!token
      ? 'The unencrypted JSON file includes messages, transcripts, notes and attachments.'
      : profile
        ? 'Chats, materials and custom modes are added as copies. Selected settings, built-in modes, instructions, quick replies and the global dictionary replace current values.'
        : 'Chats are added as independent copies. Existing chats stay in place.');
    confirm.textContent = t(token ? 'Import selected' : 'Export selected');
    options.replaceChildren();
    error.hidden = true;
    files.checked = true;
    for (const section of sections) {
      const detail = section === 'materials' ? t('Documents and context items · {count}', { count: number(data.materials) }) : '';
      option(t(labels[section]), detail, true, { section, files: section === 'replies' && data.repliesFiles });
    }
    if (profile && chats.length) {
      const heading = document.createElement('h3');
      heading.textContent = t('Chats · {count}', { count: number(chats.length) });
      options.append(heading);
    }
    chats.forEach((chat, index) => {
      const date = new Date(chat.createdAt).toLocaleString(getLocale());
      const detail = token ? date + ' · ' + t('Messages {messages} · Attachments {files}', {
        messages: number(chat.messages), files: number(chat.files),
      }) : date;
      option(chat.title, detail, token ? true : selected.has(chat.id), { index, id: chat.id, files: chat.files });
    });
    update();
    dialog.showModal();
    options.scrollTop = 0;
  }

  function close() {
    dialog.close();
    current = undefined;
    options.replaceChildren();
  }

  function dismiss() {
    if (busy || !current) return;
    if (current.token) void act('cancel-import', current.token);
    close();
  }
  dialog.oncancel = event => { event.preventDefault(); dismiss(); };
  cancel.onclick = dismiss;
  options.onchange = update;
  function toggle(items) {
    const checked = items.some(item => !item.box.checked);
    for (const { box } of items) box.checked = checked;
    update();
  }
  all.onclick = () => toggle(current.items);
  chatsToggle.onclick = () => toggle(current.items.filter(item => !item.section));

  confirm.onclick = async () => {
    if (!current || busy || confirm.disabled) return;
    const { scope, token, items } = current;
    const selected = items.filter(item => item.box.checked);
    busy = true;
    error.hidden = true;
    update();
    try {
      const result = token ? await act('import-json', {
        token, sections: selected.filter(item => item.section).map(item => item.section),
        chats: selected.filter(item => !item.section).map(item => item.index), includeFiles: files.checked,
      }) : await act('export-json', { scope, ids: selected.map(item => item.id) });
      if (!result.ok) {
        error.textContent = result.error;
        error.hidden = false;
      } else if (result.value) {
        close();
        if (token) onImport(result.value);
        status(scope, token ? 'Selected data imported.' : 'JSON file saved.');
      }
    } finally {
      busy = false;
      if (current) update();
    }
  };

  async function choose(scope, save = false) {
    if (busy || current) return;
    busy = true;
    status(scope, '');
    try {
      const result = save ? await act('export-json', { scope }) : await act('preview-import', scope);
      if (!result.ok) return;
      if (save && result.value) status(scope, 'JSON file saved.');
      if (!save && result.value) {
        busy = false;
        show(scope, result.value);
      }
    } finally { busy = false; }
  }

  $('profile-export').onclick = () => choose('profile', true);
  $('profile-import').onclick = () => choose('profile');
  $('history-import').onclick = () => choose('history');
  return {
    exportChats(chats, selected) {
      if (busy || current) return;
      status('history', '');
      show('history', { chats }, selected);
    },
  };
};
