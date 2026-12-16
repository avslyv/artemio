const { prompt: template } = require('../../prompts/registry.cjs');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const path = require('node:path');
const { APP_ID, APP_NAME, APP_VERSION } = require('../../shared/branding.cjs');
const { UiError } = require('../../shared/errors.cjs');
const { imageMimeType } = require('../image-attachment.cjs');
const { RpcProcess } = require('../rpc-process.cjs');
const { desktopChatId, listDesktopChats, prepareDesktopChat } = require('./desktop.cjs');
const { antigravityEnvironment, findAntigravity } = require('./environment.cjs');

const AGENT = 'artemio-chat';
const RECENT_CHAT_LIMIT = 20;
const AGENT_TEXT = `---
name: ${AGENT}
description: Answer questions in Artёmio using the supplied conversation and attachments.
mainAgent: true
subagent: false
tools: [send_message]
inheritMcp: false
inheritCustomizations: false
commandExecutionPolicy: "off"
---
${template('system/antigravity-chat')}
`;

function configuredModel(session) {
  return session?.configOptions?.find(option => option.id === 'model');
}

function sessionModel(session) {
  return { model: configuredModel(session)?.currentValue || session?.models?.currentModelId,
    useConfigOption: !!configuredModel(session) };
}

function antigravityThreadId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[\w.:-]{1,256}$/.test(id) ? id : '';
}

function accountModels(session, supportsImages) {
  const option = configuredModel(session);
  const current = option?.currentValue || session.models?.currentModelId;
  const models = (option?.options || []).flatMap(entry => entry.options || [entry]);
  const entries = models.length ? models : session.models?.availableModels || [];
  const available = entries.map(({ value, modelId, name }) => ({ model: value || modelId, displayName: name }))
    .filter(({ model }) => typeof model === 'string' && model);
  if (!available.length) available.push({ model: '', displayName: 'Profile default' });
  return available.map(model => ({ ...model, isDefault: model.model === current,
    ...(supportsImages ? {} : { inputModalities: ['text'] }) }));
}

async function promptBlocks({ text = '', instructions, images = [], existingAntigravityChat }) {
  const prompt = [!existingAntigravityChat && instructions && `Instructions for this reply:\n${instructions}`, text].filter(Boolean).join('\n\n');
  const content = prompt ? [{ type: 'text', text: prompt }] : [];
  for (const file of images) {
    const bytes = await fs.readFile(file).catch(() => { throw new Error('Could not read an attached image.'); });
    const mimeType = imageMimeType(bytes);
    if (!mimeType) throw new Error('Select an image in PNG or JPEG format.');
    content.push({ type: 'image', mimeType, data: bytes.toString('base64') });
  }
  return content;
}

class AntigravityClient extends EventEmitter {
  constructor(workspace, launch = (args, options) => new RpcProcess(findAntigravity(), args, options)) {
    super();
    this.cwd = path.join(workspace, 'antigravity');
    this.launch = launch;
    this.sessions = new Map();
  }

  async connect(home) {
    this.disconnect();
    const directory = path.join(this.cwd, '.agents', 'agents');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, `${AGENT}.md`), AGENT_TEXT);
    const rpc = this.launchAcp(home);
    this.rpc = rpc;
    this.home = home;
    try {
      const { agentCapabilities } = await this.initialize(rpc);
      this.supportsImages = !!agentCapabilities?.promptCapabilities?.image;
      this.canList = !!agentCapabilities?.sessionCapabilities?.list;
      this.canResume = !!agentCapabilities?.sessionCapabilities?.resume;
      this.canClose = !!agentCapabilities?.sessionCapabilities?.close;
      const session = await this.openSession();
      this.firstSession = session.sessionId;
      rpc.on('disconnected', error => { if (this.rpc === rpc) this.emit('disconnected', error); });
      return { models: accountModels(session, this.supportsImages), auth: 'google' };
    } catch (error) {
      this.disconnect();
      if (error.code === 'ENOENT') throw new Error('Antigravity CLI was not found. Install it and reconnect.');
      if (/authentication required|not signed in/i.test(error.message)) {
        throw Object.assign(new Error('Sign in to the selected Antigravity profile and reconnect.'), { code: 'PROVIDER_SIGN_IN_REQUIRED' });
      }
      throw error;
    }
  }

  launchAcp(home, appDataDir) {
    const args = ['acp', '--gemini-dir', home, '--agent', AGENT, '--include-default-customizations=false'];
    if (appDataDir) args.push('--app-data-dir', appDataDir);
    const rpc = this.launch(args, {
      cwd: this.cwd, env: antigravityEnvironment(home), jsonrpc: '2.0', provider: 'Antigravity',
      replyToRequest: ({ method }) => method === 'session/request_permission' && { result: { outcome: { outcome: 'cancelled' } } },
    });
    rpc.on('notification', message => { if (this.turn?.rpc === rpc) this.updateTurn(message); });
    return rpc;
  }

  async initialize(rpc) {
    const reply = await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: APP_ID, title: APP_NAME, version: APP_VERSION } });
    if (reply.protocolVersion !== 1) throw new Error('This Antigravity CLI version is incompatible. Update Antigravity CLI and reconnect.');
    return reply;
  }

  async openSession(sessionId, cwd = this.cwd) {
    const params = { cwd, mcpServers: [] };
    const method = sessionId ? (this.canResume ? 'session/resume' : 'session/load') : 'session/new';
    const session = await this.rpc.request(method, sessionId ? { ...params, sessionId } : params);
    const id = sessionId || session?.sessionId;
    if (typeof id !== 'string' || !id) throw new Error('Antigravity did not return a conversation ID.');
    this.sessions.set(id, sessionModel(session));
    return { ...session, sessionId: id };
  }

  async *savedThreads() {
    const rpc = this.rpc;
    if (!rpc || rpc.closed) throw new Error('Antigravity is disconnected. Reconnect to continue.');
    if (!this.canList) throw new Error('Update Antigravity CLI to open saved chats.');
    const visited = new Set();
    let cursor;
    do {
      const page = await rpc.request('session/list', cursor ? { cursor } : {});
      for (const session of page.sessions || []) {
        const id = antigravityThreadId(session.sessionId);
        if (!id || id === this.firstSession || typeof session.cwd !== 'string' || !path.isAbsolute(session.cwd)) continue;
        const title = typeof session.title === 'string' ? session.title.trim() : '';
        yield { id, title: title || id, cwd: session.cwd };
      }
      cursor = page.nextCursor;
      if (!cursor || visited.has(cursor)) return;
      visited.add(cursor);
    } while (true);
  }

  async listThreads() {
    const rpc = this.rpc;
    if (!rpc || rpc.closed) throw new Error('Antigravity is disconnected. Reconnect to continue.');
    const desktop = await listDesktopChats(this.home, RECENT_CHAT_LIMIT);
    if (this.rpc !== rpc) throw new Error('The Antigravity profile changed. Choose a chat from the connected profile.');
    const cli = [];
    for await (const { id, title } of this.savedThreads()) {
      cli.push({ id, title });
      if (cli.length === RECENT_CHAT_LIMIT) break;
    }
    return [...desktop, ...cli];
  }

  async readThread(id) {
    if (!antigravityThreadId(id)) throw new Error('Enter an Antigravity chat ID.');
    const desktopId = desktopChatId(id);
    if (desktopId) return (await this.openDesktopChat(id, desktopId)).target;
    for await (const target of this.savedThreads()) {
      if (target.id !== id) continue;
      try {
        if (!this.sessions.has(id)) await this.openSession(id, target.cwd);
      } catch (error) {
        if (error.code !== -32002) throw error;
        break;
      }
      return target;
    }
    throw new UiError('This conversation is unavailable in the selected Antigravity profile.');
  }

  async openDesktopChat(id, sessionId) {
    const activeRpc = this.rpc;
    if (!activeRpc || activeRpc.closed) throw new Error('Antigravity is disconnected. Reconnect to continue.');
    if (this.desktop?.target.id === id && !this.desktop.rpc.closed) return this.desktop;
    const home = this.home;
    const store = await prepareDesktopChat(home, sessionId);
    if (this.rpc !== activeRpc) throw new Error('The Antigravity profile changed. Choose a chat from the connected profile.');
    const rpc = this.launchAcp(home, store);
    try {
      await this.initialize(rpc);
      const page = await rpc.request('session/list', {});
      const saved = page.sessions?.find(session => session.sessionId === sessionId);
      const cwd = typeof saved?.cwd === 'string' && path.isAbsolute(saved.cwd) ? saved.cwd : this.cwd;
      const session = await rpc.request('session/load', { sessionId, cwd: this.cwd, mcpServers: [] });
      if (session?.sessionId !== sessionId) throw new Error('Antigravity did not return the requested conversation ID.');
      if (this.rpc !== activeRpc) throw new Error('The Antigravity profile changed. Choose a chat from the connected profile.');
      const title = typeof saved?.title === 'string' ? saved.title.trim() : '';
      const target = { id, title: title || sessionId, cwd };
      this.desktop?.rpc.close();
      this.desktop = { target, rpc, config: sessionModel(session) };
      return this.desktop;
    } catch (error) {
      rpc.close();
      throw error;
    }
  }

  updateTurn({ method, params }) {
    const turn = this.turn;
    if (method !== 'session/update' || !turn || params?.sessionId !== turn.id) return;
    const { sessionUpdate, content } = params.update || {};
    if (sessionUpdate === 'agent_message_chunk' && content?.type === 'text' && typeof content.text === 'string') {
      turn.text += content.text;
      turn.onDelta?.(content.text);
    }
  }

  async generate(request, onDelta, temporary = false) {
    let rpc = this.rpc;
    if (!rpc || rpc.closed) throw new Error('Antigravity is disconnected. Reconnect to continue.');
    if (this.turn) throw new Error('Stop the current answer before sending.');
    const turn = { id: '', text: '', onDelta, cancelled: false };
    this.turn = turn;
    const cancel = () => this.cancelTurn(turn);
    request.signal?.addEventListener('abort', cancel, { once: true });
    try {
      if (request.signal?.aborted) return { interrupted: true };
      if (request.images?.length && !this.supportsImages) throw new Error('Choose a model that accepts images or send the question without the image.');
      const prompt = await promptBlocks(request);
      let id = request.threadId;
      const desktopId = desktopChatId(id);
      let config;
      if (desktopId) {
        const desktop = await this.openDesktopChat(id, desktopId);
        rpc = desktop.rpc;
        config = desktop.config;
      } else {
        if (!id && this.firstSession && !temporary) {
          id = this.firstSession;
          this.firstSession = '';
        }
        if (!this.sessions.has(id)) id = (await this.openSession(id, request.threadCwd)).sessionId;
        config = this.sessions.get(id);
      }
      turn.id = desktopId || id;
      turn.rpc = rpc;
      if (request.model && request.model !== config.model) {
        if (config.useConfigOption) await rpc.request('session/set_config_option', { sessionId: turn.id, configId: 'model', value: request.model });
        else await rpc.request('session/set_model', { sessionId: turn.id, modelId: request.model });
        config.model = request.model;
      }
      if (turn.cancelled) return { interrupted: true };
      const result = await rpc.request('session/prompt', { sessionId: turn.id, prompt }, 15 * 60 * 1000);
      if (turn.cancelled || result?.stopReason === 'cancelled') return { interrupted: true };
      if (!turn.text) throw new Error('The model returned no text.');
      return { threadId: id, text: turn.text };
    } catch (error) {
      if (turn.cancelled) return { interrupted: true };
      if (error.code === -32002) throw new UiError('This conversation is unavailable in the selected Antigravity profile.');
      throw error;
    } finally {
      request.signal?.removeEventListener('abort', cancel);
      if (this.turn === turn) this.turn = null;
      if (temporary && turn.id && rpc === this.rpc) {
        this.sessions.delete(turn.id);
        if (this.canClose && !rpc.closed) await rpc.request('session/close', { sessionId: turn.id }, 5000).catch(() => {});
      }
    }
  }

  async ask(request) {
    const result = await this.generate(request, delta => this.emit('delta', delta), request.ephemeral);
    this.emit('completed', { status: result.interrupted ? 'interrupted' : 'completed' });
    return result;
  }

  async generateText(request) {
    const result = await this.generate(request, undefined, true);
    request.signal?.throwIfAborted();
    return (result.text || '').slice(0, request.maxOutput);
  }

  refineKnowledgeQuery(request) { return this.generateText({ ...request, maxOutput: 2001 }); }

  contextBudget() { return {}; }

  cancelTurn(turn) {
    if (turn.cancelled) return;
    turn.cancelled = true;
    if (turn.id && !turn.rpc.closed) turn.rpc.send({ method: 'session/cancel', params: { sessionId: turn.id } });
  }

  async interrupt() { if (this.turn) this.cancelTurn(this.turn); }

  disconnect() {
    const rpc = this.rpc;
    this.rpc = null;
    this.home = null;
    this.desktop?.rpc.close();
    this.desktop = null;
    this.firstSession = '';
    this.sessions.clear();
    rpc?.close();
  }
}

module.exports = { AntigravityClient, antigravityThreadId };
