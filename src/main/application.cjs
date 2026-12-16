const { createEnvironment } = require('./environment.cjs');
const { createSettings } = require('./settings.cjs');
const { createPresentation } = require('./presentation.cjs');
const { createMaterials } = require('./materials.cjs');
const { createProviders } = require('./provider-connections.cjs');
const { createSessions } = require('./sessions.cjs');
const { createWindows } = require('./window-manager.cjs');
const { createPanelLayout } = require('./windows/panel-layout.cjs');
const { createAttachments } = require('./attachments.cjs');
const { createAnswers } = require('./answers.cjs');
const { createRecording } = require('./recording.cjs');
const { createLive } = require('./live.cjs');
const { createShortcuts } = require('./shortcuts.cjs');
const { createActions } = require('./actions.cjs');
const { createUpdates } = require('./updates.cjs');
const { createTransfer } = require('./transfer.cjs');
const { createLifecycle } = require('./lifecycle.cjs');

const { createPersistence } = require('./persistence.cjs');
const { createIpc } = require('./ipc.cjs');

function createApplication() {
  const environment = createEnvironment();
  // Allocate the domain interfaces first so collaborating modules can refer to each other.
  const parts = {
    settings: { state: {} },
    presentation: { state: {} },
    persistence: { state: {} },
    materials: { state: {} },
    providers: { state: {} },
    sessions: { state: {} },
    windows: { state: {} },
    attachments: { state: {} },
    answers: { state: {} },
    recording: { state: {} },
    shortcuts: { state: {} },
    actions: {},
    ipc: {},
    lifecycle: { state: {} },
  };

  Object.assign(parts.settings, createSettings(environment, parts));
  Object.assign(parts.presentation, createPresentation(environment, parts));
  Object.assign(parts.persistence, createPersistence(environment, parts));
  Object.assign(parts.materials, createMaterials(environment, parts));
  Object.assign(parts.providers, createProviders(environment, parts));
  Object.assign(parts.sessions, createSessions(environment, parts));
  Object.assign(parts.windows, createWindows(environment, parts));
  parts.panelLayout = createPanelLayout({
    wayland: environment.wayland,
    getWindow: () => parts.windows.state.win,
    getControls: parts.presentation.panelControls,
    isQuitting: () => parts.lifecycle.state.quitting,
    onChange: parts.presentation.update,
  });
  Object.assign(parts.attachments, createAttachments(environment, parts));
  Object.assign(parts.answers, createAnswers(environment, parts));
  Object.assign(parts.recording, createRecording(environment, parts));
  parts.live = createLive(parts);
  Object.assign(parts.shortcuts, createShortcuts(environment, parts));
  parts.updates = createUpdates(environment, parts, require('electron'));
  parts.transfer = createTransfer(environment, parts);
  Object.assign(parts.actions, createActions(parts));
  Object.assign(parts.ipc, createIpc(parts));
  Object.assign(parts.lifecycle, createLifecycle(environment, parts));

  return { environment, ...parts };
}

module.exports = { createApplication };
