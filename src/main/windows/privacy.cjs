const { DockVisibility } = require('./dock-visibility.cjs');

function focusPolicy(options) {
  const enabled = Boolean(options.contentProtection);
  const noFocus = enabled && Boolean(options.noFocusWhenPrivate);
  return { enabled, noFocus };
}

class WindowPrivacy {
  enabled = false;
  noFocus = false;

  constructor(options) {
    const { app, win, platform = process.platform } = options;
    const { onChange = () => {}, onError = () => {} } = options;
    const { now = Date.now, schedule = setTimeout, cancel = clearTimeout } = options;
    Object.assign(this, { win, app, platform, onChange, onError });
    this.dock = new DockVisibility({
      now, schedule, cancel,
      onChange: () => this.onChange(),
      onError: reason => this.onError(reason),
      getDock: () => this.app.dock,
    });
  }

  apply(options) {
    const policy = focusPolicy(options);
    Object.assign(this, policy);
    const { win, platform } = this;
    // Electron forwards a request to the OS. Capture exclusion is not guaranteed.
    if (platform !== 'linux') win.setContentProtection(policy.enabled);
    this.updateFocus(!policy.noFocus);
    win.setSkipTaskbar(policy.enabled);
    if (platform !== 'darwin') return;
    win.setHiddenInMissionControl(policy.enabled);
    this.dock.setVisible(!policy.enabled);
  }

  updateFocus(allowed) {
    const { win } = this;
    if (!allowed && win.isFocused()) win.blur();
    win.setFocusable(allowed);
  }

  show({ focus = true } = {}) {
    const { win, noFocus } = this;
    if (focus && !noFocus) {
      win.show();
      win.focus();
    } else {
      win.showInactive();
    }
  }

  toggle() {
    const { win } = this;
    const dismiss = win.isVisible() && (this.noFocus || win.isFocused());
    if (dismiss) win.hide();
    else this.show();
  }

  state() {
    const { win, platform, app } = this;
    if (this.disposed || win.isDestroyed()) return;
    const mac = platform === 'darwin';
    return {
      contentProtection: platform === 'linux' ? false : win.isContentProtected(),
      keyboardFocus: win.isFocusable(),
      hiddenInMissionControl: mac ? win.isHiddenInMissionControl() : null,
      dockVisible: mac ? app.dock?.isVisible() : null,
    };
  }

  dispose() {
    this.disposed = true;
    this.dock.dispose();
  }
}

module.exports = { WindowPrivacy };
