window.createArtemioProjectFolders = function createProjectFolders({ $, act, t, getState }) {
  const { labelButton } = window.ArtemioControls;
  const button = $('codex-project');
  const menu = $('project-menu');
  const add = $('project-add');
  const list = $('project-list');
  const toggle = $('project-auto');
  let sessionId, listKey, choosing = false;

  function open() {
    if (button.hidden || button.disabled || getState().compact) return;
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    add.focus({ preventScroll: true });
  }

  function close(restore = false) {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (restore) button.focus();
  }

  button.onclick = () => menu.hidden ? open() : close(true);
  add.onclick = async () => {
    if (choosing) return;
    choosing = true;
    try { await act('codex-project', { sessionId, action: 'add' }); }
    finally { choosing = false; }
  };
  toggle.onchange = async () => {
    const folders = getState().session.codexProject?.folders || [];
    const result = await act('codex-project', {
      sessionId, action: 'without-confirmation', enabled: toggle.checked, identities: folders.map(entry => entry.identity),
    });
    if (!result.ok || result.value === false) toggle.checked = getState().session.codexProject?.withoutConfirmation === true;
  };

  function render(s, view) {
    button.hidden = view !== 'chat' || s.selectedProvider !== 'codex' || !!s.live;
    button.disabled = !!(s.busy || s.requesting || s.capturing);
    if (button.hidden || button.disabled || s.compact || sessionId !== s.session?.id) close();
    if (button.hidden || !s.session) return;
    sessionId = s.session.id;
    const project = s.session.codexProject;
    const folders = project?.folders || [];
    const enabled = !!folders.length && project.withoutConfirmation === true;
    const basename = path => path.split(s.windows ? /[\\/]/ : '/').at(-1);
    const name = folders.length ? basename(folders[0].path) : t('No folder selected');
    const status = t(enabled ? 'Without confirmation' : 'With confirmation');
    $('codex-project-name').textContent = name;
    $('project-count').hidden = folders.length < 2;
    $('project-count').textContent = folders.length > 1 ? '+' + (folders.length - 1) : '';
    $('project-status').textContent = status;
    $('project-status').classList.toggle('enabled', enabled);
    button.classList.toggle('has-folder', !!folders.length);
    labelButton(button, [t('Project folders'), ...folders.map(entry => entry.path), status].join('\n'));
    toggle.checked = enabled;
    toggle.disabled = !folders.length;
    $('project-empty').hidden = !!folders.length;
    $('project-hint').textContent = t(enabled
      ? 'Codex can edit files and run commands in these folders for text and microphone requests. The microphone can pick up other voices.'
      : 'Codex uses the folder paths as context and asks before changing files. This applies to text and microphone requests.');

    const key = JSON.stringify([s.preferences.uiLocale, sessionId, folders]);
    if (listKey === key) return;
    listKey = key;
    const focused = Array.from(list.querySelectorAll('button')).indexOf(document.activeElement);
    list.replaceChildren(...folders.map(({ path, identity }) => {
      const row = document.createElement('li');
      const info = document.createElement('div');
      info.title = path;
      const title = document.createElement('bdi');
      title.textContent = basename(path);
      const full = document.createElement('small');
      const location = document.createElement('span');
      location.dir = 'ltr';
      location.textContent = path;
      full.append(location);
      info.append(title, full);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '−';
      labelButton(remove, t('Remove {folder} from this chat', { folder: path }));
      remove.onclick = () => act('codex-project', { sessionId, action: 'remove', identity });
      row.append(info, remove);
      return row;
    }));
    if (focused >= 0) (list.querySelectorAll('button')[Math.min(focused, folders.length - 1)] || add).focus();
  }

  document.addEventListener('keydown', event => {
    if (!menu.hidden && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    }
  }, true);
  function closeOutside(event) {
    if (!menu.hidden && !button.contains(event.target) && !menu.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', closeOutside);
  document.addEventListener('focusin', closeOutside);
  window.addEventListener('blur', () => { if (!choosing) close(); });
  return { render, open, close };
};
