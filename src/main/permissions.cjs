class CapturePermissions {
  constructor({ platform, wayland, systemPreferences, desktopCapturer, shell, checkLinuxMicrophone }) {
    Object.assign(this, { platform, wayland, systemPreferences, desktopCapturer, shell, checkLinuxMicrophone });
    this.microphone = 'not-checked';
    this.screen = 'not-checked';
    this.pending = new Set();
  }

  status() {
    return {
      microphone: this.isChecking('microphone') ? 'checking' : this.microphoneStatus(),
      screen: this.isChecking('screen') ? 'checking' : this.screenStatus(),
    };
  }

  microphoneStatus() {
    if (this.platform === 'linux') return this.microphone;
    return this.systemPreferences.getMediaAccessStatus('microphone');
  }

  screenStatus() {
    if (this.platform === 'darwin') return this.systemPreferences.getMediaAccessStatus('screen');
    return this.screen;
  }

  isChecking(kind) {
    return this.pending.has(kind);
  }

  async check(kind) {
    if (this.isChecking(kind)) return;
    this.pending.add(kind);
    try {
      if (kind === 'microphone') await this.checkMicrophone();
      else await this.checkScreen();
    } finally {
      this.pending.delete(kind);
    }
  }

  async checkMicrophone() {
    if (this.platform === 'linux') {
      this.microphone = await this.checkLinuxMicrophone().catch(() => 'unavailable');
    } else if (this.platform === 'win32') {
      await this.shell.openExternal('ms-settings:privacy-microphone');
    } else if (this.microphoneStatus() === 'not-determined') {
      await this.systemPreferences.askForMediaAccess('microphone');
    } else {
      await this.shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
    }
  }

  async checkScreen() {
    if (this.platform === 'darwin') {
      await this.shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
      return;
    }
    try {
      // Use the screenshot backend without creating a screenshot attachment.
      const sources = await this.desktopCapturer.getSources({
        types: ['screen'], thumbnailSize: { width: 64, height: 64 },
      });
      if (sources.some(source => !source.thumbnail.isEmpty())) {
        this.screen = this.wayland ? 'checked' : 'available';
        return;
      }
    } catch {
      // A Wayland picker may also reject when the user cancels.
    }
    this.screen = 'check-failed';
  }
}

module.exports = { CapturePermissions };
