const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { isDirectProvider } = require('../providers/catalog.cjs');

function createRequestPreview(parts) {
  let pending;
  const state = parts.answers.state;

  function resolve({ id, send } = {}) {
    if (!pending || pending.id !== id) return false;
    pending.finish(send === true);
    return true;
  }

  function cancel() {
    pending?.finish(false);
  }

  async function confirm(request, images = []) {
    const session = parts.sessions.active();
    const { selectedProvider, codex } = parts.providers.state;
    const id = randomUUID();
    const history = request.history || [];
    const paths = [...history.flatMap(item => item.images || []), ...request.images || []];
    const byPath = new Map([...session.messages.flatMap(m => m.images || []), ...images].map(item => [item.path, item]));
    const address = isDirectProvider(selectedProvider) ? parts.providers.apiConnections.settings(selectedProvider).baseURL : '';
    const preview = {
      id, provider: parts.presentation.showMessage(parts.providers.providerLabel(selectedProvider)),
      origin: address ? new URL(address).origin : '', model: request.model || session.codexTarget?.model,
      text: request.text, instructions: [request.baseInstructions, request.instructions].filter(Boolean).join('\n\n'),
      history: history.map(({role, text}) => ({role, text})), thread: !!request.threadId,
      folders: [...request.projectFolders || [], ...request.threadCwd ? [request.threadCwd] : []],
      writeAccess: !!request.withoutConfirmation,
      images: paths.map(file => {
        const image = byPath.get(file);
        return { name: image?.name || path.basename(file), preview: image?.preview };
      }),
    };
    parts.panelLayout.setCompact(false);
    parts.windows.showWindow();
    const approved = await new Promise(done => {
      const timer = setTimeout(cancel, 300000);
      timer.unref();
      pending = { id, finish(value) {
        clearTimeout(timer);
        state.requestPreview = pending = undefined;
        parts.presentation.update();
        done(value);
      } };
      state.requestPreview = preview;
      parts.presentation.update();
    });
    return approved && !parts.lifecycle.state.quitting && session === parts.sessions.active() &&
      parts.providers.state.connected && selectedProvider === parts.providers.state.selectedProvider && codex === parts.providers.state.codex;
  }
  return { confirm, cancel, resolve };
}

module.exports = { createRequestPreview };
