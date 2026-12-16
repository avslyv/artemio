const { screen } = require('electron');

const PANEL_WIDTH = 690;
const COMPACT_HEIGHT = 44 + 56 + 32 + 48; // Command bar, composer, status row and toolbar.
const EXPANDED_HEIGHT = 500;
const CHAT_REVEAL_MARGIN = 48;
const QUICK_SETTINGS_RESTORE_DELAY = 180;

function createPanelLayout({ wayland, getWindow, getControls, isQuitting, onChange }) {
  const state = { compact: false };
  let quickSettingsResize;
  let restoreTimer;

  function compactHeight({ attachments, fileMentions, problem, modelDownload } = getControls()) {
    return COMPACT_HEIGHT + (attachments ? 66 : 0) + (fileMentions ? 172 : 0)
      + (problem ? 72 : 0) + (modelDownload ? 92 : 0);
  }

  function initialSize() {
    return {
      width: PANEL_WIDTH,
      minWidth: PANEL_WIDTH,
      maxWidth: PANEL_WIDTH,
      height: EXPANDED_HEIGHT,
      minHeight: compactHeight(),
    };
  }

  function syncPanelLayout(height) {
    const compact = height < compactHeight() + CHAT_REVEAL_MARGIN;
    if (state.compact === compact) return false;
    state.compact = compact;
    return true;
  }

  function fitPanelControls() {
    const win = getWindow();
    const controls = getControls();
    const minimum = compactHeight(controls);
    const [, previousMinimum] = win.getMinimumSize();
    if (minimum !== previousMinimum) {
      const { height } = win.getBounds();
      const expandedMinimum = controls.fileMentions ? minimum + CHAT_REVEAL_MARGIN : minimum;
      const target = state.compact ? minimum + Math.max(0, height - previousMinimum) : Math.max(height, expandedMinimum);
      win.setMinimumSize(PANEL_WIDTH, minimum);
      if (target !== height) win.setSize(PANEL_WIDTH, target);
      syncPanelLayout(win.getBounds().height);
    }
    return minimum;
  }

  function setCompact(value) {
    clearQuickSettingsResize();
    const win = getWindow();
    const minimum = fitPanelControls();
    const { height } = win.getBounds();
    const target = value ? minimum : state.compact ? EXPANDED_HEIGHT : height;
    if (target !== height) win.setSize(PANEL_WIDTH, target, win.isVisible());
    syncPanelLayout(win.getBounds().height);
    onChange();
  }

  function clearQuickSettingsResize() {
    clearTimeout(restoreTimer);
    restoreTimer = undefined;
    quickSettingsResize = undefined;
  }

  function resizeForQuickSettings(win, bounds) {
    if (wayland) win.setSize(bounds.width, bounds.height);
    else win.setBounds(bounds);
    syncPanelLayout(win.getBounds().height);
    onChange();
  }

  function fitY(y, height, workArea) {
    return Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - height));
  }

  function restoreQuickSettingsSize() {
    if (!quickSettingsResize) return;
    const { original, expanded } = quickSettingsResize;
    clearQuickSettingsResize();
    const win = getWindow();
    if (isQuitting() || win.isDestroyed()) return;

    const bounds = win.getBounds();
    if (bounds.height !== expanded.height) return; // Keep a size the user dragged to.
    const height = Math.max(original.height, compactHeight());
    const moved = bounds.x !== expanded.x || bounds.y !== expanded.y;
    const { workArea } = screen.getDisplayMatching(bounds);
    const y = fitY(moved ? bounds.y : original.y, height, workArea);
    resizeForQuickSettings(win, { ...bounds, y, height });
  }

  function setQuickSettings(command) {
    clearTimeout(restoreTimer);
    if (command === 'open') {
      const win = getWindow();
      const original = win.getBounds();
      const { workArea } = screen.getDisplayMatching(original);
      const height = Math.min(Math.max(original.height, EXPANDED_HEIGHT), Math.max(workArea.height, compactHeight()));
      const y = wayland ? original.y : fitY(original.y, height, workArea);
      if (height !== original.height || y !== original.y) {
        const previous = quickSettingsResize?.expanded.height === original.height ? quickSettingsResize.original : original;
        resizeForQuickSettings(win, { ...original, y, height });
        quickSettingsResize = { original: previous, expanded: win.getBounds() };
      }
      return win.getContentSize()[1];
    }
    if (command === 'dismiss') clearQuickSettingsResize();
    else if (command === 'close' && quickSettingsResize) {
      // Let rapid reopenings reuse the expanded window.
      restoreTimer = setTimeout(restoreQuickSettingsSize, QUICK_SETTINGS_RESTORE_DELAY);
    }
  }

  return { state, initialSize, syncPanelLayout, fitPanelControls, setCompact, setQuickSettings, clearQuickSettingsResize };
}

module.exports = { createPanelLayout };
