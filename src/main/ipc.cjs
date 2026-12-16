const { ipcMain } = require('electron');

function createIpc(parts) {
  const lifecycleState = parts.lifecycle.state;
  const windowsState = parts.windows.state;

  function registerHandlers() {
    ipcMain.handle('snapshot', () => parts.presentation.snapshot());
    ipcMain.handle('record-shortcut', event => {
      if (!lifecycleState.quitting && event.sender === windowsState.dashboard?.webContents && windowsState.dashboard.isFocused()) return parts.shortcuts.startShortcutRecording();
      return null;
    });
    ipcMain.handle('cancel-shortcut-recording', event => {
      if (event.sender === windowsState.dashboard?.webContents) parts.shortcuts.finishShortcutRecording();
    });
    ipcMain.handle('save-draft', (_, text) => {
      if (typeof text !== 'string') return;
      const current = parts.sessions.active();
      if (!current) return;
      current.draft = text;
      parts.persistence.save();
    });
    ipcMain.handle('file-mention-search', (event, request) => {
      if (event.sender !== windowsState.win?.webContents) return;
      if (request === null) parts.attachments.clearFileMentionSearch();
      else if (request && typeof request === 'object') return parts.attachments.startFileMentionSearch(event.sender, request);
    });
    ipcMain.handle('attach-files', async (event, sessionId, files) => {
      if (!windowsState.win || event.sender !== windowsState.win.webContents || lifecycleState.quitting ||
          !sessionId || parts.sessions.active()?.id !== sessionId || !Array.isArray(files) || !files.length) return false;
      try { return await parts.attachments.attachFilesToChat(files); }
      catch (error) { parts.presentation.report(error); return false; }
    });
    ipcMain.handle('action', async (event, name, payload) => {
      if (['export-json', 'preview-import', 'import-json', 'cancel-import'].includes(name) &&
          (!windowsState.dashboard || event.sender !== windowsState.dashboard.webContents)) {
        return { ok: false, error: parts.presentation.ui('Access was denied. Check your permissions and try again.') };
      }
      if (typeof name === 'string' && name.startsWith('live-') && (!windowsState.win || event.sender !== windowsState.win.webContents)) {
        return { ok: false, error: parts.presentation.ui('Access was denied. Check your permissions and try again.') };
      }
      if (['test-vocabulary', 'save-vocabulary', 'check-updates', 'install-update', 'response-statistics', 'search-history', 'configure-api', 'setup-browser-microphone', 'export-browser-microphone'].includes(name) && event.sender !== windowsState.dashboard?.webContents) return { ok: false, error: parts.presentation.ui('Access was denied. Check your permissions and try again.') };
      if (['answer-painted', 'resolve-request-preview', 'quick-settings', 'preview-panel-opacity', 'preview-display', 'attach-file-mention', 'choose-file-search-directory', 'codex-project', 'check-audio', 'stop-audio-check'].includes(name) && event.sender !== windowsState.win?.webContents) return { ok: false, error: parts.presentation.ui('Access was denied. Check your permissions and try again.') };
      try { return { ok: true, value: await parts.actions.action(name, payload) }; }
      catch (error) {
        const notice = parts.presentation.report(error);
        return { ok: false, error: parts.presentation.showMessage(notice), notice };
      }
    });
  }

  return { registerHandlers };
}

module.exports = { createIpc };
