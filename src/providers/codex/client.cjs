const { EventEmitter } = require('node:events');
const { prompt } = require('../../prompts/registry.cjs');
const { codexLaunches } = require('./profiles.cjs');
const { RpcProcess, startCodexRpc, findCodex } = require('./rpc-process.cjs');

const { BASE_INSTRUCTIONS } = require('../../conversation/mode-presets.cjs');
const { runShortCompletion } = require('./short-completion.cjs');
const { loadCodexAccount, listCodexModels, readDictationAccess } = require('./account.cjs');
const { runRealtime, liveVoices } = require('./realtime.cjs');
const { liveContext } = require('../../conversation/live-context.cjs');

function codexThreadId(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  const match = input.match(/^(?:codex:\/\/threads\/)?([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/?$/i);
  return match?.[1].toLowerCase();
}

function threadSummary(thread) {
  return { id: thread.id, title: (thread.name?.trim() || thread.preview?.trim() || thread.id).slice(0, 120) };
}

function turnInput({ text, images = [], image }) {
  const input = text?.trim() ? [{ type: 'text', text }] : [];
  for (const path of images) input.push({ type: 'localImage', path });
  if (image) input.push({ type: 'localImage', path: image });
  if (!input.length) throw new Error('Add a message, record speech or attach an image to send.');
  return input;
}

function usesInstructions({ existingCodexChat, codexModeSelected, projectFolders }) {
  return !existingCodexChat || codexModeSelected || projectFolders?.length > 0;
}

function turnOptions({ existingCodexChat, model, serviceTier = 'default', effort = existingCodexChat && !model ? undefined : 'low',
  reviewFileChanges, projectFolders = [], withoutConfirmation }, cwd) {
  // App-server keeps overrides for subsequent turns. Reset permissions even on the same thread.
  const review = typeof reviewFileChanges === 'function';
  const writable = review && withoutConfirmation === true && projectFolders.length > 0;
  const options = {
    approvalPolicy: review ? 'on-request' : 'never',
    approvalsReviewer: 'user',
    sandboxPolicy: writable
      ? { type: 'workspaceWrite', writableRoots: projectFolders, networkAccess: false, excludeSlashTmp: true, excludeTmpdirEnvVar: true }
      : { type: 'readOnly' },
  };
  if (projectFolders.length || cwd) {
    options.cwd = projectFolders[0] || cwd;
    options.runtimeWorkspaceRoots = projectFolders.length ? projectFolders : [cwd];
  }
  if (!existingCodexChat || model) Object.assign(options, { model, serviceTier });
  if (effort) options.effort = effort;
  return options;
}

class CodexClient extends EventEmitter {
  constructor(cwd) {
    super();
    this.cwd = cwd;
  }
  thread = null;
  turn = null;
  busy = false;
  instructionProfiles = new Map();
  modelWindows = new Map();
  observedWindows = new Map();
  threadUsage = new Map();
  pendingChanges = new Map();
  pendingApprovals = new Map();
  async connect(profile) {
    this.disconnect();
    const startup = this.startup = new AbortController();
    const {rpc,launch} = await startCodexRpc(codexLaunches(profile),{cwd:this.cwd,signal:startup.signal,experimentalApi:true});
    if (startup.signal.aborted) { rpc.close(); startup.signal.throwIfAborted(); }
    this.rpc = rpc;
    try {
      const {models,auth,account} = await this.configure(rpc, launch.env.CODEX_HOME);
      startup.signal.throwIfAborted();
      if (rpc.closed) throw new Error('Reconnect to Codex to resume this chat.');
      this.launch=launch;
      this.watch(rpc);
      return {models,auth,account,launch};
    } catch (error) {
      if (this.rpc===rpc) this.disconnect();
      throw error;
    }
  }
  watch(rpc) {
    rpc.replyToRequest = frame => this.#approval(rpc, frame);
    rpc.on('notification', frame => this.#onUpdate(frame.method, frame.params || {}));
    rpc.on('diagnostic', diagnostic => this.emit('diagnostic', diagnostic));
    rpc.on('disconnected', ({ message }) => {
      this.#releaseTurn();
      this.thread = null;
      this.emit('disconnected', message);
    });
  }

  #releaseTurn() {
    if (this.ephemeralThread) {
      const threadId = this.ephemeralThread;
      this.ephemeralThread = null;
      this.thread = null;
      this.instructionProfiles.delete(threadId);
      this.threadUsage.delete(threadId);
      if (this.rpc && !this.rpc.closed) void this.rpc.request('thread/unsubscribe', { threadId }, 3000).catch(() => {});
    }
    this.reviewFileChanges = null;
    this.reviewAccess = null;
    this.#clearChanges();
    this.turn = null;
    this.turnStarted = false;
    this.cancelRequested = false;
    this.receivingTurn = false;
    this.busy = false;
  }

  #clearChanges() {
    for (const request of this.pendingApprovals.values()) request.controller.abort();
    this.pendingApprovals.clear();
    this.pendingChanges.clear();
  }

  async #approval(rpc, { method, params = {}, id }) {
    const permissions = method === 'item/permissions/requestApproval';
    const command = method === 'item/commandExecution/requestApproval';
    if (!permissions && !command && method !== 'item/fileChange/requestApproval') return;
    const declined = { result: permissions ? { permissions: {} } : { decision: 'decline' } };
    const { itemId, threadId, turnId } = params;
    if (rpc !== this.rpc || !this.receivingTurn || this.cancelRequested || !turnId || turnId !== this.turn ||
        threadId !== this.thread || !itemId || id == null || this.pendingApprovals.has(id)) return declined;
    const controller = new AbortController();
    const { signal } = controller;
    let review;
    if (command || permissions) {
      // The working directory alone says nothing about a command's effects.
      // Only a fresh, explicit decision may authorize additional access.
      if (!this.reviewAccess || typeof params.cwd !== 'string' || !params.cwd) return declined;
      if (command && ((params.kind && params.kind !== 'command') || typeof params.command !== 'string' || !params.command.trim() ||
          params.permissions || (params.availableDecisions && !params.availableDecisions.includes('accept')))) return declined;
      if (permissions && !(params.permissions?.fileSystem || params.permissions?.network)) return declined;
      review = () => this.reviewAccess(params, signal);
    } else {
      const change = this.pendingChanges.get(itemId);
      if (!change || change.controller || !this.reviewFileChanges || !change.changes?.length ||
          turnId !== change.turnId || threadId !== change.threadId) return declined;
      change.controller = controller;
      review = () => this.reviewFileChanges(change.changes, signal);
    }
    this.pendingApprovals.set(id, { itemId, controller });
    try {
      if (await review() === true && !signal.aborted) {
        return { result: permissions ? { permissions: params.permissions, scope: 'turn' } : { decision: 'accept' } };
      }
    } catch { /* A closed or unavailable dialog cannot authorize a change. */ }
    finally {
      if (this.pendingApprovals.get(id)?.controller === controller) this.pendingApprovals.delete(id);
    }
    return declined;
  }

  #onUpdate(method, data) {
    if (!this.receivingTurn) return;
    if (data.threadId && data.threadId !== this.thread) return;
    const id = data.turnId ?? data.turn?.id;
    if (id && this.turn && id !== this.turn) return;

    switch (method) {
      case 'turn/started':
        this.#acknowledgeTurn(data.turn?.id);
        break;
      case 'item/agentMessage/delta':
        this.emit('delta', data.delta);
        break;
      case 'item/started':
      case 'item/fileChange/patchUpdated': {
        const item = data.item ?? data;
        if (!this.reviewFileChanges || (method === 'item/started' && item.type !== 'fileChange')) break;
        const itemId = data.itemId ?? item.id;
        if (!itemId || !data.turnId || !data.threadId) break;
        this.pendingChanges.get(itemId)?.controller?.abort();
        this.pendingChanges.set(itemId, {
          turnId: data.turnId, threadId: data.threadId, changes: item.changes,
        });
        break;
      }
      case 'serverRequest/resolved':
        this.pendingApprovals.get(data.requestId)?.controller.abort();
        break;
      case 'item/completed':
        for (const request of this.pendingApprovals.values()) {
          if (request.itemId === data.item?.id) request.controller.abort();
        }
        this.pendingChanges.delete(data.item?.id);
        if (data.item?.type === 'agentMessage') this.emit('message', data.item);
        break;
      case 'model/rerouted':
        if (data.toModel) this.turnModel = data.toModel;
        break;
      case 'thread/tokenUsage/updated':
        this.#recordUsage(data.tokenUsage);
        break;
      case 'turn/completed':
        this.#releaseTurn();
        this.emit('completed', data.turn);
        break;
    }
  }

  #recordUsage(usage) {
    const model = this.turnModel;
    const window = usage?.modelContextWindow;
    const tokens = usage?.last?.totalTokens;
    if (model && window > 0) this.observedWindows.set(model, window);
    if (this.thread && tokens > 0) {
      const instructions = this.instructionProfiles.get(this.thread);
      this.threadUsage.set(this.thread, { model, window, tokens, instructions });
    }
  }

  async configure(rpc, home) {
    const { connection, ...metadata } = await loadCodexAccount(rpc, home);
    Object.assign(this, metadata);
    return connection;
  }

  listModels() { return listCodexModels(this.rpc); }

  async dictationAccess(launches, refreshToken) {
    // Only borrow the connected profile's process when the caller selected that exact launch.
    const connected = this.rpc;
    if (this.launch && this.launch === launches[0] && connected && !connected.closed) {
      try {
        return await readDictationAccess(connected, refreshToken);
      } catch (error) {
        if (!connected.closed) throw error;
      }
    }

    const { rpc } = await startCodexRpc(launches);
    try {
      return await readDictationAccess(rpc, refreshToken);
    } finally {
      rpc.close();
    }
  }

  async listThreads() {
    const { data } = await this.rpc.request('thread/list', {
      limit: 30, archived: false, modelProviders: [], sourceKinds: ['cli', 'vscode', 'appServer', 'exec', 'unknown'],
    });
    return data.filter(thread => !thread.ephemeral && codexThreadId(thread.id)).map(threadSummary);
  }
  async readThread(threadId) {
    const { thread } = await this.rpc.request('thread/read', { threadId, includeTurns: false });
    if (thread.id !== threadId || thread.ephemeral) throw new Error('This Codex chat is unavailable.');
    return { ...threadSummary(thread), model: thread.model || undefined, ...(thread.cwd && { cwd: thread.cwd }) };
  }
  contextBudget(request) {
    const { threadId, model, instructions } = request;
    const usage = this.threadUsage.get(threadId);
    const selected = model || usage?.model || this.defaultModel;
    const window = (usage?.model === selected && usage?.window) || this.observedWindows.get(selected)
      || this.modelWindows.get(selected) || this.configuredWindow;
    return { window, usedTokens: usage?.tokens, instructionsIncluded: !usesInstructions(request) || usage?.instructions === instructions };
  }
  refineKnowledgeQuery(request) {
    return this.generateText({ ...request, maxOutput: 2001,
      baseInstructions: prompt('system/codex-search'),
    });
  }
  generateText(request) {
    return runShortCompletion(this.rpc, this, request);
  }

  async #openThread(request, profile, live = false) {
    const { threadId, existingCodexChat, smart, model, serviceTier = 'default', instructions } = request;
    const config = { ...this.threadConfig, web_search: smart && !existingCodexChat ? 'live' : 'disabled' };
    const options = { approvalPolicy: 'never', sandbox: 'read-only', config };
    if (!existingCodexChat) {
      Object.assign(options, {
        model, serviceTier, cwd: this.cwd,
        baseInstructions: prompt('system/codex-chat'),
        developerInstructions: instructions,
      });
    }
    if (threadId) options.threadId = threadId;
    else if (request.ephemeral) options.ephemeral = true;
    const result = await this.rpc.request(threadId ? 'thread/resume' : 'thread/start', options);
    const { id, status } = result.thread;
    if ((existingCodexChat || (live && threadId)) && id !== threadId) throw new Error('This Codex chat is unavailable.');
    this.threadModel = result.model;
    this.threadCwd = existingCodexChat ? result.thread.cwd : this.cwd;
    this.profile = profile;
    this.thread = id;
    if ((existingCodexChat || live) && status?.type === 'active') throw new Error('Wait for the current turn in that Codex chat to finish.');
    if (options.ephemeral) this.ephemeralThread = id;
    else if (!live) this.emit('thread', id);
    if (!threadId) this.instructionProfiles.set(id, instructions);
    return result;
  }

  liveVoices() { return liveVoices(this.rpc); }
  async appendLiveText(threadId, text) {
    if (!this.busy || this.profile !== 'live' || !threadId || this.thread !== threadId) throw new Error('No active GPT Live call.');
    await this.rpc.request('thread/realtime/appendText', { threadId, role: 'user', text }, 10000);
  }
  setAccountVoice(voice) { return this.rpc.request('account/voiceSettings/write', { voice }, 10000); }

  async runLive(request) {
    const { threadId, existingCodexChat, instructions } = this.#beginTurn(request);
    const rpc = this.rpc;
    const { signal, messages, onThread } = request;
    try {
      if (existingCodexChat && (!threadId || codexThreadId(threadId) !== threadId)) throw new Error('This Codex chat is unavailable.');
      const loaded = threadId && threadId === this.thread && !existingCodexChat;
      const { thread, sandbox } = loaded ? { thread: { id: threadId } }
        : await this.#openThread({ ...request, instructions, smart: false }, 'live', true);
      signal.throwIfAborted();
      // Rejoining a loaded thread can retain a previous typed turn's write grant.
      if (sandbox?.type !== 'readOnly') {
        await rpc.request('thread/settings/update', {
          threadId: thread.id, sandboxPolicy: { type: 'readOnly' }, approvalPolicy: 'never', approvalsReviewer: 'user',
        });
      }
      let turns = thread.turns;
      if (existingCodexChat && !turns?.length) {
        const page = await rpc.request('thread/turns/list', { threadId, limit: 32, sortDirection: 'desc', itemsView: 'full' });
        turns = page.data.reverse();
      }
      const initialItems = liveContext(messages, instructions, existingCodexChat ? turns : []);
      this.profile = 'live';
      await runRealtime(rpc, { ...request, threadId: thread.id, initialItems, onSdp: sdp => {
        onThread(thread.id);
        request.onSdp(sdp);
      } });
    } finally {
      if (this.rpc === rpc) this.#releaseTurn();
    }
  }

  async #selectConversation(request) {
    const { threadId, existingCodexChat, instructions, smart } = request;
    const profile = existingCodexChat ? 'existingCodexChat' : JSON.stringify({ smart, instructions });
    // On the first text turn after Live the server can still be writing the
    // rollout. Keep the loaded thread and inject any changed mode as usual.
    if (this.profile === 'live' && this.thread === threadId && !existingCodexChat && !smart) this.profile = profile;
    if (!this.thread || this.thread !== threadId || this.profile !== profile) {
      await this.#openThread(request, profile);
    }
    if (!usesInstructions(request)) return;
    const unchanged = this.instructionProfiles.get(this.thread) === instructions;
    if (unchanged && !existingCodexChat) return;
    // Linked threads can also receive turns outside Artёmio. Scope the mode to this reply.
    let text = 'Current conversation configuration:\n' + instructions;
    if (existingCodexChat) {
      text = unchanged ? prompt('system/codex-repeat-mode') : prompt('system/codex-mode', 'en', { instructions });
    }
    const content = [{ type: 'input_text', text }];
    const items = [{ type: 'message', role: 'developer', content }];
    await this.rpc.request('thread/inject_items', { threadId: this.thread, items });
    this.instructionProfiles.set(this.thread, instructions);
  }

  #beginTurn(request) {
    // Refuse a conflicting request before touching the in-flight turn.
    if (this.busy) {
      throw new Error('Wait for the current answer to finish or stop it to continue.');
    }
    const connection = this.rpc;
    if (!connection || connection.closed) throw new Error('Connect to Codex first.');
    const { existingCodexChat, threadId, model, instructions = BASE_INSTRUCTIONS, smart = false } = request;
    this.busy = true;
    this.cancelRequested = false;
    this.turnStarted = false;
    return { existingCodexChat, threadId, model, instructions, smart };
  }

  async ask(request) {
    const { existingCodexChat, threadId, model, instructions, smart } = this.#beginTurn(request);
    try {
      const input = turnInput(request);
      if (existingCodexChat && (!threadId || codexThreadId(threadId) !== threadId)) {
        throw new Error('Enter a Codex chat ID or a codex://threads/ link.');
      }
      await this.#selectConversation({ ...request, smart, instructions });
      this.turnModel = model || this.threadModel || this.defaultModel;
      this.receivingTurn = true;
      this.reviewFileChanges = request.reviewFileChanges;
      this.reviewAccess = request.reviewAccess;
      const params = { threadId: this.thread, input, ...turnOptions(request, this.threadCwd) };
      const { turn } = await this.rpc.request('turn/start', params, 60_000);
      // The completion notification may already have released this turn.
      if (this.busy) this.turn = turn.id;
      return { threadId: this.thread };
    } catch (error) {
      this.#releaseTurn();
      if (existingCodexChat) this.thread = null;
      throw error;
    }
  }

  #acknowledgeTurn(id) {
    this.turn = id;
    this.turnStarted = true;
    // The server notification can arrive after Stop. The original caller
    // has already returned, so late failures are reported via cancelError.
    if (this.busy && this.cancelRequested && id) {
      void this.#interruptTurn(id).catch(error => this.emit('cancelError', error.message));
    }
  }

  async #interruptTurn(turnId) {
    const params = { threadId: this.thread, turnId };
    try {
      await this.rpc.request('turn/interrupt', params);
    } catch (error) {
      // Only a turn that finished while the RPC was in transit counts as success.
      if (!/no active turn/i.test(error.message)) throw error;
    }
  }

  async interrupt() {
    if (this.busy) {
      this.cancelRequested = true;
      this.#clearChanges();
      if (this.turnStarted && this.turn) await this.#interruptTurn(this.turn);
    }
  }

  disconnect() {
    this.startup?.abort();
    if (this.rpc) this.rpc.close();
    this.rpc = null;
    this.launch = null;
    this.thread = null;
    this.#releaseTurn();
    this.instructionProfiles.clear();
    this.threadUsage.clear();
    this.modelWindows.clear();
    this.observedWindows.clear();
  }
}
module.exports = { RpcProcess, CodexClient, findCodex, codexThreadId, startCodexRpc };
