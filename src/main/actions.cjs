// Keep the metrics vocabulary closed. User input and provider payloads stay local to the handler.
const windowCommands = ['open-settings', 'toggle-privacy', 'compact', 'more', 'preferences'];
const chatCommands = ['new', 'listen', 'screen', 'type-question', 'choose-mode', 'choose-model'];
const measured = new Set([...windowCommands, ...chatCommands]);
const leaveLive = new Set(['ask', 'listen', 'toggle-session', 'end-session', 'new', 'session', 'close-chat']);

function createActions(parts) {
  const { state } = parts.windows;
  const routes = new Map();
  for (const { actions } of Object.values(parts)) {
    if (!actions) continue;
    // A later module can override a handler registered at application startup.
    for (const [command, run] of Object.entries(actions)) routes.set(command, run);
  }

  return {
    async action(name, payload) {
      if (measured.has(name)) state.windowHealth?.record('action', { action: name });
      const run = routes.get(name);
      if (!run) throw new Error('Unknown action.');
      if (leaveLive.has(name) && parts.live?.liveStatus()) {
        const session = parts.sessions.active();
        await parts.live.endLive();
        if (session !== parts.sessions.active() || parts.lifecycle.state.quitting) return false;
        if (name === 'toggle-session' && parts.recording.state.sessionRunning) return routes.get('listen')();
      }
      return run(payload, name);
    },
  };
}

module.exports = { createActions };
