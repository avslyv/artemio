const { EventEmitter } = require('node:events');
const { CodexClient } = require('./codex/client.cjs');
const { ClaudeClient } = require('./claude/client.cjs');
const { AntigravityClient } = require('./antigravity/client.cjs');
const { PROVIDERS, providerName, isDirectProvider } = require('./catalog.cjs');
const { DirectClient } = require('./direct-client.cjs');
const { linkedChatProvider, chatProvider, routeState, routeRequest } = require('./chat-routing.cjs');

const forwardedEvents = [
  'thread', 'model', 'delta', 'message', 'completed', 'disconnected', 'diagnostic', 'cancelError', 'notice',
];

function createClients(cwd) {
  const clients = { codex: new CodexClient(cwd), claude: new ClaudeClient(cwd), antigravity: new AntigravityClient(cwd) };
  for (const item of PROVIDERS) {
    if (item.protocol) clients[item.id] = new DirectClient(item);
  }
  return clients;
}

class ProviderClient extends EventEmitter {
  provider = 'codex';

  constructor(cwd, clients = createClients(cwd)) {
    super();
    this.clients = clients;
    for (const id of Object.keys(clients)) this.#listen(id);
  }

  #listen(id) {
    // Each client may outlive several provider switches. Test the selected
    // provider at delivery time, without adding listeners on reconnect.
    const backend = this.clients[id];
    const relay = (channel, ...args) => {
      if (id !== this.provider) return;
      this.emit(channel, ...args);
    };
    for (const event of forwardedEvents) backend.on(event, relay.bind(null, event));
  }

  get #active() { return this.clients[this.provider]; }

  async connect(provider = this.provider, profile) {
    if (!Object.hasOwn(this.clients, provider)) throw new Error('Unknown answer provider.');
    if (provider !== this.provider) {
      // Detach the old transient connection before enabling events from the new one.
      if (this.provider === 'antigravity' || isDirectProvider(this.provider)) this.disconnect(this.provider);
      this.provider = provider;
    }
    return this.#active.connect(profile);
  }

  ask(request) { return this.#active.ask(request); }
  runLive(request) { return this.#active.runLive(request); }
  appendLiveText(threadId, text) { return this.#active.appendLiveText(threadId, text); }
  liveVoices() { return this.#active.liveVoices(); }
  setAccountVoice(voice) { return this.#active.setAccountVoice(voice); }
  refineKnowledgeQuery(request) { return this.#active.refineKnowledgeQuery(request); }
  generateText(request) { return this.#active.generateText(request); }
  contextBudget(request) { return this.#active.contextBudget(request); }
  dictationAccess(launches, refreshToken) { return this.clients.codex.dictationAccess(launches, refreshToken); }
  listCodexThreads() { return this.clients.codex.listThreads(); }
  readCodexThread(id) { return this.clients.codex.readThread(id); }
  listClaudeThreads() { return this.clients.claude.listThreads(); }
  readClaudeThread(id) { return this.clients.claude.readThread(id); }
  listAntigravityThreads() { return this.clients.antigravity.listThreads(); }
  readAntigravityThread(id) { return this.clients.antigravity.readThread(id); }
  interrupt() { return this.#active.interrupt(); }
  disconnect(provider) {
    if (provider) this.clients[provider]?.disconnect();
    else for (const client of Object.values(this.clients)) client.disconnect();
  }
}

module.exports = { ProviderClient, PROVIDERS, providerName, linkedChatProvider, chatProvider, routeState, routeRequest };
