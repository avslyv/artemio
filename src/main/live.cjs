const { randomUUID } = require('node:crypto');
const { buildInstructions } = require('../conversation/prompts.cjs');
const { ATTACHED_TEXT_LIMIT } = require('../conversation/session-request.cjs');
const { prompt } = require('../prompts/registry.cjs');
const { linkedChatProvider, routeState } = require('../providers/chat-routing.cjs');
const { UiError } = require('../shared/errors.cjs');

const unavailable = 'GPT Live could not connect or was interrupted. You can continue in text.';
const voiceSaveError = 'Could not change the ChatGPT voice. Try again.';

function createLive(parts) {
  const providers = parts.providers.state;
  const recording = parts.recording.state;
  const answers = parts.answers.state;
  const presentation = parts.presentation;
  const settings = parts.settings.state;
  let call, voiceMenu, voiceSave;

  const liveStatus = () => call && { id: call.id, phase: call.phase, sendingFiles: !!call.sendingFiles };

  function voiceAvailable() {
    return providers.selectedProvider === 'codex' && providers.connected && !providers.connecting && !parts.lifecycle.state.quitting;
  }

  async function readVoices() {
    if (voiceSave) await voiceSave;
    if (!voiceAvailable()) return;
    const menu = voiceMenu = { connection: providers.codexConnection, id: randomUUID() };
    try {
      const voices = await providers.codex.liveVoices();
      if (voiceMenu !== menu || menu.connection !== providers.codexConnection || !voiceAvailable()) return;
      if (!voices.account) return voices;
      menu.account = voices;
      return { ...voices, id: menu.id };
    } catch { return; }
  }

  // Only an explicit selection from this connection's account menu can
  // change ChatGPT. Never promote a saved local preference to an account write.
  async function setAccountVoice({ id, voice } = {}) {
    const menu = voiceMenu;
    if (!voiceAvailable() || call || voiceSave || !menu?.account || menu.id !== id ||
        menu.connection !== providers.codexConnection || !menu.account.options.some(item => item.voice === voice)) return false;
    if (menu.account.selected === voice) return true;
    voiceSave = providers.codex.setAccountVoice(voice).then(() => {
      menu.account.selected = voice;
      return true;
    }, () => false);
    try { return await voiceSave; }
    finally { voiceSave = undefined; }
  }

  function checkConnection(session) {
    const linked = linkedChatProvider(session);
    if (!session || providers.selectedProvider !== 'codex' || !providers.connected || providers.connecting ||
        (linked && linked !== 'codex')) throw new UiError('Connect to Codex first.');
    const home = parts.providers.connectedProfileHome();
    const pinned = parts.providers.pinnedProfileHome('codex', session);
    if (linked && home && pinned && home !== pinned) {
      throw new UiError('Reconnect to the {provider} profile for this chat.', { provider: 'Codex' });
    }
    return { home, changed: home && pinned && home !== pinned };
  }

  function caption(current, role, text, final) {
    if (current !== call || !['user', 'assistant'].includes(role) || typeof text !== 'string') return;
    const { session, partial } = current;
    let message = partial.get(role);
    if (!message) {
      if (!text.trim()) return;
      // An empty call may never get a persistent Codex rollout. Only bind a
      // new thread to history after receiving actual conversation content.
      if (!current.route && current.threadId) {
        const route = current.route = routeState(session, 'codex');
        if (current.profile.changed) route.through = 0;
        route.threadId = session.threadId = current.threadId;
        if (current.profile.home) route.home = current.profile.home;
      }
      message = { role, text: '', live: true };
      if (role === 'assistant') Object.assign(message, { provider: 'codex', model: 'GPT Live', state: 'working' });
      session.messages.push(message);
      partial.set(role, message);
      delete session.lastPreparedRequest;
    }
    message.text = final ? text.trim() : message.text + text;
    if (final) {
      partial.delete(role);
      if (!message.text) session.messages.splice(session.messages.indexOf(message), 1);
      else if (role === 'assistant') {
        message.state = 'completed';
        message.completedAt = Date.now() / 1000;
      } else if (session.title === 'New conversation') session.title = message.text.slice(0, 65);
    }
    if (!parts.lifecycle.state.quitting) parts.persistence.save();
    presentation.update();
  }

  function release(current, error) {
    if (call !== current) return;
    clearTimeout(current.timer);
    if (current.sendingFiles) current.controller.abort();
    current.answer?.resolve(null);
    const { session, route, offset, partial } = current;
    for (const [role, message] of partial) {
      if (role === 'assistant') message.state = 'interrupted';
    }
    // A normal V3 close commits the spoken exchange to the Codex thread. On
    // disconnect leave the delivery cursor behind so the next request can recover.
    if (route && !error && !partial.size && route.through === offset) route.through = session.messages.length;
    call = undefined;
    answers.requesting = false;
    if (error || current.problem) presentation.report(current.problem || error, unavailable);
    if (!parts.lifecycle.state.quitting) parts.persistence.save();
    presentation.update();
  }

  async function endLive(id = call?.id, problem) {
    const current = call;
    if (!current || current.id !== id) return false;
    if (current.phase !== 'stopping') {
      current.phase = 'stopping';
      current.problem = problem;
      clearTimeout(current.timer);
      current.controller.abort();
      const panel = parts.windows.state.win;
      if (panel && !panel.isDestroyed() && !panel.webContents.isDestroyed?.()) {
        panel.webContents.send('command', { endLive: id });
      }
      presentation.update();
    }
    try { await current.work; }
    catch (error) { release(current, error); return false; }
    release(current);
    return true;
  }

  async function prepare(current) {
    parts.answers.clearAutoReply();
    recording.audio.stopVoice?.();
    if (recording.audioCheck) await parts.recording.stopAudioCheck();
    if (recording.listening) await recording.audio.stop();
    if (parts.recording.pendingAudio()) await recording.audio.drain();
    if (current.controller.signal.aborted) return;
    parts.answers.resetAutoReply();
    parts.panelLayout.setCompact(false);
    current.folderContext = await parts.answers.codexFolderContext(current.session);
  }

  async function begin(sessionId) {
    if (voiceSave && !await voiceSave) throw new UiError(voiceSaveError);
    const session = parts.sessions.active();
    if (session?.id !== sessionId || !parts.windows.state.win?.isVisible() || parts.lifecycle.state.quitting) return false;
    const profile = checkConnection(session);
    if (call || answers.busy || answers.requesting || recording.audioBusy || parts.attachments.state.capturing || parts.answers.hasPendingNotes()) {
      throw new UiError('Wait for the current operation before starting GPT Live.');
    }
    // Reserve the ordinary answer slot so a shortcut, auto reply or account
    // switch cannot also use the thread while the peer is negotiating.
    const current = call = {
      id: randomUUID(), session, profile, phase: 'starting', controller: new AbortController(),
      partial: new Map(), offset: session.messages.length,
    };
    answers.requesting = true;
    presentation.state.problem = '';
    presentation.update();
    current.timer = setTimeout(() => void endLive(current.id, new UiError(unavailable)), 45000);
    try {
      current.work = prepare(current);
      await current.work;
      return current.controller.signal.aborted ? false : current.id;
    } catch (error) {
      release(current, error);
      throw error;
    }
  }

  async function offer({ id, sdp } = {}) {
    const current = call;
    if (!current || current.id !== id || current.phase !== 'starting' || current.answer) return false;
    if (typeof sdp !== 'string' || sdp.length > 65536 || !sdp.startsWith('v=0') || !sdp.includes('m=audio ') || sdp.includes('m=video ')) {
      await endLive(id, new UiError(unavailable));
      return false;
    }
    const { session, profile, controller } = current;
    const { selectedModel, selectedServiceTier } = parts.providers.answerSettings(session);
    const mode = parts.settings.currentMode();
    const instructions = [buildInstructions(mode, { ...settings.preferences, smart: false },
      mode.id === 'plain' ? [] : parts.materials.answerContext(session)), current.folderContext].filter(Boolean).join('\n\n');
    const threadId = session.codexTarget?.id || (!profile.changed && routeState(session, 'codex').threadId) || null;
    const answer = current.answer = Promise.withResolvers();
    current.work = providers.codex.runLive({
      threadId, existingCodexChat: !!session.codexTarget, instructions, messages: session.messages,
      model: selectedModel || undefined, serviceTier: selectedServiceTier,
      voice: voiceMenu?.account && voiceMenu.connection === providers.codexConnection ? undefined : settings.preferences.liveVoice,
      sdp, signal: controller.signal,
      onThread: value => { current.threadId = value; },
      onSdp: remote => answer.resolve(remote),
      onCaption: (role, text, final) => caption(current, role, text, final),
    }).then(() => release(current), error => release(current, controller.signal.aborted && error.name === 'AbortError' ? undefined : error));
    return answer.promise;
  }

  // Codex V3 accepts text context during a call. Read images in a separate,
  // tool-free turn so the realtime thread and microphone stay connected.
  async function fileContext(session, images, documents, signal) {
    const sources = documents.map(({ name, text }) => ({ name, text }));
    const summarize = JSON.stringify(sources).length > 24000;
    if (images.length || summarize) {
      const { selectedModel } = parts.providers.answerSettings(session);
      const model = selectedModel || session.codexTarget?.model || undefined;
      const effort = parts.providers.reasoningEfforts(model).some(item => item.reasoningEffort === 'low') ? 'low' : undefined;
      const notes = await providers.codex.generateText({
        baseInstructions: prompt('system/live-files'), model, effort, signal, maxOutput: 16000,
        text: JSON.stringify({ images: images.map(item => item.name), documents: summarize ? sources : [] }),
        images: images.map(item => item.path),
      });
      if (!notes?.trim()) throw new Error('Empty attachment description');
      if (summarize) sources.length = 0;
      sources.push({ name: 'Attachment notes', text: notes.trim() });
    }
    return prompt('system/attachments') + '\n' + JSON.stringify(sources);
  }

  async function sendFiles(id) {
    const current = call;
    const queue = parts.attachments.state;
    if (!current || current.id !== id || current.phase !== 'connected' || !current.threadId || queue.capturing) return false;
    const { session, controller, threadId } = current;
    if (session !== parts.sessions.active() || !session.attachments?.length) return false;
    const files = session.attachments.slice();
    const documents = files.filter(item => item.kind === 'document');
    const images = files.filter(item => item.kind !== 'document').map(({ text: _text, ...image }) => image);
    if (documents.reduce((total, item) => total + item.text.length, 0) > ATTACHED_TEXT_LIMIT) {
      throw new Error('Documents in one message are limited to 200,000 characters.');
    }
    current.sendingFiles = queue.capturing = true;
    presentation.state.problem = '';
    presentation.update();
    const active = () => call === current && !controller.signal.aborted && session === parts.sessions.active();
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]);
      const text = await fileContext(session, images, documents, signal);
      if (!active()) return false;
      await providers.codex.appendLiveText(threadId, text);
      if (!active()) return false;
      const labelKey = 'Files shared in GPT Live';
      session.messages.push({
        role: 'user', live: true, text: labelKey, labelKey, prompt: text, images,
        context: { screen: !!images.length, mode: 'GPT Live', transcriptCount: 0, attachedDocuments: documents.map(item => item.name) },
      });
      delete session.lastPreparedRequest;
      session.attachments = session.attachments.filter(file => !files.includes(file));
      parts.persistence.save();
      return true;
    } catch {
      if (!active()) return false;
      throw new UiError('Could not share files in GPT Live. Try again or send them with a text message.');
    } finally {
      current.sendingFiles = queue.capturing = false;
      presentation.update();
    }
  }

  const actions = {
    'live-begin': begin,
    'live-send-files': sendFiles,
    'live-offer': offer,
    'live-connected': async id => {
      if (call?.id !== id || !call?.answer || call.phase !== 'starting') return false;
      clearTimeout(call.timer);
      call.phase = 'connected';
      presentation.update();
      return true;
    },
    'live-stop': async ({ id, reason } = {}) => {
      if (!id) return false;
      const failure = reason === 'microphone' ? 'GPT Live cannot open the microphone. Check microphone access and try again.' : unavailable;
      return endLive(id, reason ? new UiError(failure) : undefined);
    },
    'live-voices': readVoices,
    'live-set-account-voice': setAccountVoice,
  };
  return { liveStatus, endLive, actions };
}

module.exports = { createLive };
