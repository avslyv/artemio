const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { cliPathDirs } = require('../cli-paths.cjs');
const { BASE_INSTRUCTIONS } = require('../../conversation/mode-presets.cjs');
const { estimateTokens } = require('../../conversation/context-budget.cjs');
const { findClaude, claudeProfileEnv, configuredClaudeHome, profileOverrides } = require('./cli-environment.cjs');
const { advertisedWindow, modelEntry, modelWindow } = require('./model-catalog.cjs');
const { readJsonLines } = require('../../shared/json-lines.cjs');
const { encodeClaudeMessage, writeClaudeInstructions, claudePrintArgs } = require('./print-request.cjs');
const { ClaudeTurnStream, SIGN_IN } = require('./turn-stream.cjs');
const runFile = promisify(execFile);

function claudeSessionId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ? id.toLowerCase() : undefined;
}

function threadSummary(session) {
  const { sessionId: id, summary, cwd } = session;
  return { id, title: summary?.trim().slice(0, 120) || id, cwd };
}

function accountFromFailure(error) {
  if (error.code === 'ENOENT') {
    throw new Error('Claude Code is not installed. Use Set up Claude in Settings and reconnect.');
  }
  if (error.killed) {
    throw new Error('Checking Claude sign-in timed out. In Terminal, run claude auth status and then reconnect.');
  }
  // An ordinary nonzero exit can still carry signed-out account metadata.
  if (typeof error.code !== 'number') throw error;
  try {
    return JSON.parse(error.stdout);
  } catch {
    throw new Error('Could not check the Claude Code sign-in.');
  }
}

async function readAccount(command, args, options) {
  const statusArgs = args.concat('auth', 'status');
  let result;
  try {
    result = await runFile(command, statusArgs, options);
  } catch (failure) {
    return accountFromFailure(failure);
  }
  return JSON.parse(result.stdout);
}

// A stop can arrive while attachments are being encoded, before there is a
// process to signal. Keep cancellation, the grace period and completion together.
class ClaudeRun {
  child = null;
  done = false;
  cancelled = false;

  constructor(sessionId, options) {
    this.sessionId = sessionId;
    this.linked = options.existingClaudeChat;
    this.stream = new ClaudeTurnStream(options);
  }

  requireActive() {
    if (this.cancelled || this.done) throw new Error('The request was stopped before sending.');
  }

  stop() {
    if (this.done) return;
    this.cancelled = true;
    const child = this.child;
    if (child) {
      child.kill('SIGINT');
      this.killTimer = setTimeout(() => this.terminateIfRunning(), 1500);
      this.killTimer.unref();
    }
  }

  terminateIfRunning() {
    if (this.done) return;
    this.child.kill('SIGTERM');
  }

  finish() {
    clearTimeout(this.killTimer);
    this.done = true;
  }
}

class ClaudeClient extends EventEmitter {
  connected = false;
  busy = false;
  children = new Set();

  constructor(cwd, options = {}) {
    super();
    this.baseEnv = options.env || process.env;
    this.cwd = cwd;
    this.prefix = options.prefix || [];
    this.command = options.command || findClaude();
  }

  modelWindows = new Map();
  observedWindows = new Map();
  threadUsage = new Map();
  async connect(home = configuredClaudeHome(this.baseEnv)) {
    if (this.busy) throw new Error('Stop the current answer first, then reconnect.');
    this.connected = false;
    this.observedWindows.clear();
    this.threadUsage.clear();
    this.env = {
      ...claudeProfileEnv(home, this.baseEnv),
      PATH: cliPathDirs(this.baseEnv).join(path.delimiter),
      CLAUDE_CODE_SAFE_MODE: '1',
      ARTEMIO_MANAGED_CLAUDE: '1',
    };
    const options = { cwd: this.cwd, env: this.env, timeout: 15000, maxBuffer: 100000, windowsHide: true };
    const account = await readAccount(this.command, this.prefix, options);
    if (!account?.loggedIn || !account.authMethod || account.authMethod === 'none') {
      throw Object.assign(new Error(SIGN_IN), {code:'PROVIDER_SIGN_IN_REQUIRED'});
    }
    const [{ stdout }, models] = await Promise.all([
      runFile(this.command, [...this.prefix, '--version'], options), this.listModels(),
    ]);
    // Older CLIs rebuild the prompt by default and reject the newer flag.
    const [, major, minor, patch] = stdout.match(/^(\d+)\.(\d+)\.(\d+)/)?.map(Number) || [];
    this.supportsPromptSnapshot = major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 257)));
    this.connected = true;
    return { models, auth: account.authMethod, account: { type: account.authMethod, email: account.email, planType: account.subscriptionType } };
  }
  async listModels() {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    // Initialize the installed CLI without a user message or a persisted session.
    const session = query({ prompt: (async function* () {})(), options: this.sdkOptions(new AbortController()) });
    const timer = setTimeout(() => session.close(), 15000);
    try {
      const models = await session.supportedModels();
      if (!models.length) throw new Error('Claude Code returned no models.');
      this.modelWindows = new Map(models.map(model => [model.value, advertisedWindow(model, this.env)]));
      return models.map(modelEntry);
    } catch (error) {
      throw new Error('Could not load models from Claude Code.', { cause: error });
    } finally { clearTimeout(timer); session.close(); }
  }
  sdkOptions(abortController) {
    return {
      cwd: this.cwd, env: this.env, pathToClaudeCodeExecutable: this.command,
      spawnClaudeCodeProcess: ({ args, cwd, env, signal }) => spawn(this.command, [...this.prefix, ...args], { cwd, env, signal, windowsHide: true }),
      abortController, tools: [], settingSources: ['user'], permissionMode: 'dontAsk',
      strictMcpConfig: true, disallowedTools: ['mcp__*'], persistSession: false,
      extraArgs: { 'no-chrome': null },
    };
  }
  refineKnowledgeQuery(request) { return this.generateText(request); }
  async generateText({ text, instructions, model, effort, signal, maxOutput }) {
    this.#requireConnection();
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    let session;
    try {
      session = query({ prompt: text, options: {
        ...this.sdkOptions(controller), systemPrompt: instructions, model, maxTurns: 1, ...(effort ? { effort } : {}),
      } });
      for await (const event of session) {
        if (event.type === 'result') return event.subtype === 'success' ? event.result.slice(0, maxOutput) : '';
      }
      return '';
    } finally {
      signal.removeEventListener('abort', abort);
      session?.close();
    }
  }
  async listThreads() {
    return (await this.sessionInfo()).filter(s => claudeSessionId(s.sessionId)).map(threadSummary);
  }
  async readThread(id) {
    const info = id && claudeSessionId(id) === id && await this.sessionInfo(id);
    if (!info || info.sessionId !== id) throw new Error('This Claude chat is unavailable.');
    return threadSummary(info);
  }
  #requireConnection() {
    if (!this.connected) throw new Error('Connect to Claude first.');
  }

  sessionInfo(id) {
    this.#requireConnection();
    // The SDK's history helpers read CLAUDE_CONFIG_DIR from their own process environment.
    const worker = new Worker(path.join(__dirname, 'sessions.cjs'), { workerData: id || null, env: this.env });
    return new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('Could not read local Claude chats.')));
    });
  }
  contextBudget({ threadId, model, instructions, existingClaudeChat }) {
    const usage = this.threadUsage.get(threadId);
    const selected = model || usage?.selection || (!existingClaudeChat ? 'default' : undefined);
    const window = (usage?.selection === selected && usage?.window) || this.observedWindows.get(selected)
      || this.modelWindows.get(selected) || modelWindow(selected);
    const instructionsIncluded = existingClaudeChat || (usage && usage.instructions === instructions);
    const usedTokens = usage?.tokens == null || instructionsIncluded ? usage?.tokens
      : Math.max(0, usage.tokens - estimateTokens(usage.instructions));
    return { window, usedTokens, instructionsIncluded };
  }
  #complete(run, status, message) {
    if (run.done) return;
    this.#release(run);
    const result = { status: run.cancelled ? 'interrupted' : status };
    if (message) result.error = { message };
    this.emit('completed', result);
  }

  #release(run) {
    run.finish();
    if (run !== this.run) return;
    this.run = null;
    this.busy = false;
  }

  #begin(request, instructions, serviceTier) {
    const { existingClaudeChat = false, threadId, model } = request;
    if (this.busy) throw new Error('Wait for the current answer to finish or stop it to continue.');
    this.#requireConnection();
    if (existingClaudeChat && (!threadId || claudeSessionId(threadId) !== threadId)) {
      throw new Error('Enter a Claude chat ID.');
    }
    const options = { existingClaudeChat, model, serviceTier, instructions };
    this.run = new ClaudeRun(threadId || randomUUID(), options);
    this.busy = true;
    return this.run;
  }

  #consume(run, message) {
    if (run.done) return;
    const id = message.session_id;
    if (id && run.linked && id !== run.sessionId) {
      run.child.kill();
      this.#complete(run, 'failed', 'This Claude chat is unavailable.');
      return;
    }
    if (id && this.thread !== id) {
      this.thread = id;
      this.emit('thread', id);
    }
    for (const [type, event] of run.stream.read(message)) {
      switch (type) {
        case 'finish':
          this.#complete(run, event.status, event.error);
          break;
        case 'usage': {
          const { observedWindow, ...usage } = event;
          this.threadUsage.set(run.sessionId, usage);
          if (usage.selection && observedWindow > 0) this.observedWindows.set(usage.selection, observedWindow);
          break;
        }
        default:
          this.emit(type, event);
      }
    }
  }

  async #send(run, cwd, args, input) {
    const child = spawn(this.command, this.prefix.concat(args), { env: this.env, cwd, windowsHide: true, stdio: 'pipe' });
    run.child = child;
    this.children.add(child);
    const reader = readJsonLines(child.stdout, frame => this.#consume(run, frame));
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.stdin.on('error', error => this.#complete(run, 'failed', 'Claude input failed: ' + error.message));
    child.on('error', error => this.#complete(run, 'failed', error.message));
    child.once('close', (code, signal) => {
      reader.close();
      this.children.delete(child);
      void run.prompt?.dispose();
      const reason = stderr.trim() || `Claude exited before the reply was complete (${signal || code}).`;
      this.#complete(run, 'failed', reason);
    });
    await once(child, 'spawn');
    child.stdin.end(input);
  }

  async ask(request) {
    const { threadId, threadCwd, existingClaudeChat = false, images = [], text = '', model,
      instructions = BASE_INSTRUCTIONS, serviceTier = 'default', effort, smart = false } = request;
    const run = this.#begin(request, instructions, serviceTier);
    const { sessionId } = run;
    try {
      const input = await encodeClaudeMessage({ text, sessionId, images });
      run.requireActive();
      const useOriginal = existingClaudeChat && threadCwd && path.isAbsolute(threadCwd) && fs.existsSync(threadCwd);
      if (!existingClaudeChat) run.prompt = await writeClaudeInstructions(instructions);
      run.requireActive();
      const args = claudePrintArgs({
        promptFile: run.prompt?.file, supportsPromptSnapshot: this.supportsPromptSnapshot,
        threadId, sessionId, existingClaudeChat, smart, model, serviceTier, effort, ephemeral: request.ephemeral,
      });
      await this.#send(run, useOriginal ? threadCwd : this.cwd, args, input);
      return { threadId: sessionId };
    } catch (error) {
      this.#release(run);
      void run.prompt?.dispose();
      run.child?.kill();
      throw error;
    }
  }

  async interrupt() {
    this.run?.stop();
  }

  disconnect() {
    this.connected = false;
    if (this.run) this.#release(this.run);
    this.children.forEach(child => child.kill('SIGTERM'));
    this.busy = false;
  }
}

module.exports = { ClaudeClient, findClaude, claudeSessionId, configuredClaudeHome, claudeProfileEnv, profileOverrides };
