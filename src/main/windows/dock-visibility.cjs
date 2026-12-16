class DockVisibility {
  constructor({ getDock, onError, onChange, now, schedule, cancel }) {
    Object.assign(this, { getDock, onError, onChange, now, schedule, cancel });
    this.lastChange = -Infinity;
    this.requestedVisibility = true;
  }

  setVisible(visible) {
    this.requestedVisibility = visible;
    this.sync();
  }

  sync() {
    this.cancel(this.timer);
    const dock = this.getDock();
    if (this.disposed || !dock || this.changing) return;
    const visible = this.requestedVisibility;
    if (dock.isVisible() === visible) return;

    // macOS throttles changes to Dock visibility.
    const delay = 1100 - (this.now() - this.lastChange);
    if (delay > 0) {
      this.timer = this.schedule(() => this.sync(), delay);
      return;
    }

    this.lastChange = this.now();
    this.changing = true;
    Promise.resolve().then(() => {
      if (!this.disposed) return visible ? dock.show() : dock.hide();
    }).catch(error => {
      if (!this.disposed) this.onError(error);
    }).finally(() => {
      this.changing = false;
      if (this.disposed) return;
      this.onChange();
      if (visible !== this.requestedVisibility) this.sync();
    });
  }

  dispose() {
    this.disposed = true;
    this.cancel(this.timer);
  }
}

module.exports = { DockVisibility };
