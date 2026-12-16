const path = require('node:path');
const fs = require('node:fs/promises');
const { prompt } = require('../prompts/registry.cjs');
const { UiError } = require('../shared/errors.cjs');

function requestSource(prepared) {
  if (prepared.transcriptEntry || !['assist', 'screen', 'screen-transcript', 'latest', 'auto-reply'].includes(prepared.kind)) return;
  // Historical requests have a display label with transcript offsets instead of a separate input flag.
  const { transcriptLabel, label, labelKey, context } = prepared;
  const typed = prepared.hasUserText ?? (!labelKey && !context.screenTranscription &&
    (transcriptLabel ? transcriptLabel.offset > 0 : Boolean(label?.trim())));
  if (typed && prepared.kind !== 'auto-reply') return 'text';
  if (transcriptLabel?.lines?.at(-1)?.source === 'Me') return 'microphone';
}

function changeDescription({ path: file, kind }, ui) {
  const name = JSON.stringify(file);
  if (kind.type === 'add') return ui('Create {name}', { name });
  if (kind.type === 'delete') return ui('Delete {name}', { name });
  const destination = kind.move_path || kind.movePath;
  if (destination) return ui('Move {name} to {destination}', { name, destination: JSON.stringify(destination) });
  return ui('Edit {name}', { name });
}

function accessDescription({ command, cwd, reason, permissions, additionalPermissions, networkApprovalContext }, ui) {
  const changes = [];
  const show = (name, text) => changes.push({ name: ui(name), text });
  if (command) show('Command', command);
  show('Working folder', cwd);
  if (reason) show('Reason', reason);
  const rights = permissions || additionalPermissions;
  if (rights) {
    const { fileSystem, network } = rights;
    const lines = [];
    if (network?.enabled) lines.push(ui('Network access'));
    for (const [access, label] of [['read', 'Read files'], ['write', 'Change files']]) {
      for (const file of fileSystem?.[access] || []) lines.push(ui(label) + ' · ' + JSON.stringify(file));
    }
    // Keep glob patterns, special paths and any unfamiliar rules fully visible.
    const details = fileSystem?.entries?.length || !lines.length ? JSON.stringify(rights, null, 2) : lines.join('\n');
    show('Requested permissions', details);
  }
  if (networkApprovalContext) show('Network access', JSON.stringify(networkApprovalContext, null, 2));
  return {
    title: permissions ? 'Allow this access until the reply ends?' : 'Allow Codex to run this command outside the sandbox?',
    apply: permissions ? 'Allow for this reply' : 'Run once', changes,
  };
}

// A path can point to a different directory after a restart. Check the folder itself
// and its canonical path before using a grant, including after a symlink change.
async function folderIdentity(folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || folder === path.parse(folder).root) return;
  if (await fs.realpath(folder) !== folder) return;
  const stat = await fs.lstat(folder, { bigint: true });
  if (stat.isDirectory() && stat.ino) return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
}

function createCodexFiles(parts, { dialog, BrowserWindow }) {
  const active = session => !parts.lifecycle.state.quitting && session === parts.sessions.active() &&
    parts.providers.state.selectedProvider === 'codex';

  function saveProject(session, folders, withoutConfirmation = false) {
    if (folders.length) session.codexProject = { folders, withoutConfirmation };
    else delete session.codexProject;
    parts.presentation.update();
    return parts.persistence.flush();
  }

  async function currentProject(session) {
    const project = session.codexProject;
    if (!project) return;
    const valid = await Promise.all(project.folders.map(async entry => {
      const identity = await folderIdentity(entry.path).catch(() => undefined);
      return identity && entry.identity === identity;
    }));
    if (session.codexProject !== project || !active(session)) return;
    if (valid.every(Boolean)) return project;
    const folders = project.folders.filter((_, index) => valid[index]);
    await saveProject(session, folders, project.withoutConfirmation);
    parts.presentation.report(new UiError('A project folder was removed from this chat because it changed or is unavailable. Choose it again to use it.'));
    return session.codexProject;
  }

  async function review(session, source, { title, apply, changes }, signal) {
    if (!active(session) || signal.aborted) return false;
    const { ui } = parts.presentation;
    const { uiLocale, contentProtection } = parts.settings.state.preferences;
    const owner = parts.windows.dialogParent();
    const directory = path.resolve(__dirname, '../renderer/codex-review');
    const window = new BrowserWindow({
      ...(owner?.isVisible() && owner.isFocusable?.() !== false && { parent: owner, modal: true }),
      width: 720, height: 510, minWidth: 430, minHeight: 280, show: false, autoHideMenuBar: true,
      title: ui(title),
      webPreferences: { preload: path.join(directory, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const view = window.webContents;
    const result = Promise.withResolvers();
    const cancel = () => result.resolve(false);
    try {
      if (contentProtection) window.setContentProtection(true);
      signal.addEventListener('abort', cancel, { once: true });
      window.once('closed', cancel);
      view.once('render-process-gone', cancel);
      view.once('preload-error', cancel);
      view.on('will-navigate', event => event.preventDefault());
      view.setWindowOpenHandler(() => ({ action: 'deny' }));
      view.ipc.once('review-ready', () => {
        if (signal.aborted || !active(session)) return cancel();
        view.ipc.once('review-decision', (_, accepted) => result.resolve(accepted === true));
        window.show();
      });
      await window.loadFile(path.join(directory, 'index.html'));
      if (window.isDestroyed() || signal.aborted) return false;
      view.send('review', {
        locale: uiLocale, title: ui(title),
        source: ui(source === 'text' ? 'Typed request' : 'Voice message'),
        decline: ui('Decline'), apply: ui(apply), changes,
      });
      return await result.promise && active(session) && !signal.aborted;
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!window.isDestroyed()) window.destroy();
    }
  }

  function projectFolders(project) {
    return project?.folders.map(entry => entry.path) || [];
  }

  function folderContext(folders) {
    return folders.length ? prompt('system/codex-folders', 'en', { folders: JSON.stringify(folders) }) : '';
  }

  async function access(session, prepared, mode) {
    if (!active(session) || prepared.kind === 'notes') return {};
    const source = requestSource(prepared);
    const project = await currentProject(session);
    const folders = projectFolders(project);
    const context = folderContext(folders);
    if (!source) return { instructions: context, options: { projectFolders: folders } };
    const withoutConfirmation = !!folders.length && project.withoutConfirmation === true && !prepared.fromHistory;
    const instructions = (mode.id !== 'plain' || folders.length) && [
      prompt('system/codex-local-search', 'en', {
        source: source === 'text' ? "the user's typed message" : 'the latest Me utterance directed to you',
      }),
      context,
      prompt(withoutConfirmation ? 'system/codex-project' : 'system/codex-review'),
    ].filter(Boolean).join('\n');
    const { ui } = parts.presentation;
    const reviewFileChanges = (changes, signal) => {
      if (!changes.every(change => change.path && change.kind && typeof change.diff === 'string')) return false;
      return review(session, source, {
        title: 'Apply these file changes from Codex?', apply: 'Apply changes',
        changes: changes.map(change => ({ name: changeDescription(change, ui), diff: change.diff })),
      }, signal);
    };
    const options = { projectFolders: folders, withoutConfirmation, reviewFileChanges };
    if (folders.length) options.reviewAccess = (params, signal) => review(session, source, accessDescription(params, ui), signal);
    return { instructions, options };
  }

  function canChoose(session) {
    return active(session) && !parts.answers.state.busy && !parts.answers.state.requesting && !parts.attachments.state.capturing;
  }

  async function chooseFolders(session) {
    const { ui } = parts.presentation;
    const project = session.codexProject;
    const unchanged = () => canChoose(session) && session.codexProject === project;
    const defaultPath = project?.folders[0]?.path || await parts.attachments.fileSearchDirectory(session);
    if (!unchanged()) return false;
    const { canceled, filePaths } = await dialog.showOpenDialog(parts.windows.dialogParent(), {
      title: ui('Choose project folders for Codex'), buttonLabel: ui('Add folders'),
      properties: ['openDirectory', 'multiSelections'], defaultPath,
    });
    if (canceled || !filePaths?.length || !unchanged()) return false;
    const folders = [...(project?.folders || [])];
    for (const selected of filePaths) {
      const folder = await fs.realpath(selected);
      if (folder === path.parse(folder).root) throw new UiError('Choose a project folder instead of an entire drive.');
      const identity = await folderIdentity(folder);
      if (!identity) throw new UiError('This folder is unavailable. Choose another folder.');
      if (folders.some(entry => entry.identity === identity)) continue;
      folders.push({ path: folder, identity });
    }
    // A previous opt-in never covers a newly added folder.
    if (!unchanged() || folders.length === project?.folders.length) return false;
    return saveProject(session, folders);
  }

  async function updateProject({ sessionId, action, identity, identities, enabled } = {}) {
    const session = parts.sessions.active();
    if (!session || session.id !== sessionId || !canChoose(session)) return false;
    // Revoking access must also work if a saved directory is offline.
    const saved = session.codexProject;
    if (action === 'without-confirmation' && enabled === false && saved) return saveProject(session, saved.folders);
    if (action === 'remove' && saved?.folders.some(entry => entry.identity === identity)) {
      return saveProject(session, saved.folders.filter(entry => entry.identity !== identity), saved.withoutConfirmation);
    }
    const project = await currentProject(session);
    if (!canChoose(session) || session.codexProject !== project) return false;
    if (action === 'add') return chooseFolders(session);
    if (!project) return false;
    const { folders } = project;
    if (action === 'without-confirmation' && enabled === true &&
        Array.isArray(identities) && identities.length === folders.length &&
        folders.every((entry, index) => entry.identity === identities[index])) {
      return saveProject(session, folders, enabled);
    }
    return false;
  }

  return { access, updateProject, context: async session => folderContext(projectFolders(await currentProject(session))) };
}

module.exports = { createCodexFiles };
