const path = require('node:path');

// Native, sandboxed review shared by project access and MCP. Closing, quitting
// or losing the original request always rejects the proposed action.
async function reviewWindow(parts, BrowserWindow, { title, source, apply, changes }, signal, active) {
  if (!active() || signal.aborted) return false;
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
    parts.windows.bindDialogTheme(window);
    if (contentProtection) window.setContentProtection?.(true);
    signal.addEventListener('abort', cancel, { once: true });
    window.once('closed', cancel);
    view.once('render-process-gone', cancel);
    view.once('preload-error', cancel);
    view.on('will-navigate', event => event.preventDefault());
    view.setWindowOpenHandler(() => ({ action: 'deny' }));
    const ownFrame = event => !view.mainFrame || event?.senderFrame === view.mainFrame;
    view.ipc.once('review-ready', event => {
      if (!ownFrame(event) || signal.aborted || !active()) return cancel();
      view.ipc.once('review-decision', (event, accepted) => result.resolve(ownFrame(event) && accepted === true));
      window.show();
    });
    await window.loadFile(path.join(directory, 'index.html'));
    if (window.isDestroyed() || signal.aborted) return false;
    view.send('review', {
      locale: uiLocale, title: ui(title),
      source,
      decline: ui('Decline'), apply: ui(apply), changes,
    });
    return await result.promise && active() && !signal.aborted;
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!window.isDestroyed()) window.destroy();
  }
}

module.exports = { reviewWindow };
