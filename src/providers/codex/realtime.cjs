const { randomUUID } = require('node:crypto');
const { UiError } = require('../../shared/errors.cjs');

const prefix = 'thread/realtime/';

function liveError(error) {
  const message = error?.message || '';
  if (error?.code === -32601 || /experimentalApi|unknown (?:variant|method)|method not found/i.test(message)) {
    return new UiError('Update Codex to use GPT Live.');
  }
  if (/quota|limit reached|429|usage limit/i.test(message)) return new UiError('Voice limit reached. Continue in text or try again later.');
  if (/unauthorized|forbidden|401|403|not entitled/i.test(message)) {
    return new UiError('Check that your ChatGPT account has voice access, then reconnect to Codex.');
  }
  return new UiError('GPT Live could not connect or was interrupted. You can continue in text.');
}

// The media stays on the WebRTC peer. Only the SDP and captions cross the app server.
// In particular, stop acknowledgement can precede the final caption and history commit.
async function runRealtime(rpc, { threadId, sdp, initialItems, voice, signal, onSdp, onCaption }) {
  const closed = Promise.withResolvers();
  let ending = false, finished = false, closeTimer, failure;
  function finish(error) {
    if (finished) return;
    finished = true;
    closed.resolve(error || failure);
  }
  function stop() {
    if (ending || finished) return;
    ending = true;
    closeTimer = setTimeout(() => finish(liveError()), 8000);
    void rpc.request(prefix + 'stop', { threadId }, 7500).catch(error => finish(liveError(error)));
  }
  function disconnected() { finish(liveError()); }
  function receive({ method, params }) {
    if (finished || params?.threadId !== threadId || !method.startsWith(prefix)) return;
    switch (method.slice(prefix.length)) {
      case 'sdp':
        if (!ending && typeof params.sdp === 'string') onSdp(params.sdp);
        break;
      case 'transcript/delta':
      case 'transcript/done':
        // Codex can also publish canonical timeline events for the same speech.
        // Consume just the flat stream to keep a single copy of each utterance.
        onCaption(params.role, params.delta ?? params.text, method.endsWith('/done'));
        break;
      case 'error':
        failure = liveError(params);
        stop();
        break;
      case 'closed':
        finish(!ending && params.reason !== 'requested' ? liveError() : undefined);
        break;
    }
  }

  signal.throwIfAborted();
  rpc.on('notification', receive);
  rpc.once('disconnected', disconnected);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const params = {
      threadId, voiceSessionId: randomUUID(), version: 'v3', outputModality: 'audio',
      transport: { type: 'webrtc', sdp }, flushTranscriptTailOnSessionEnd: true,
      // Supply only this conversation. The generic CLI startup context may also
      // include unrelated recent threads and a workspace directory listing.
      includeStartupContext: false, initialItems, ...(voice && { voice }),
    };
    void rpc.request(prefix + 'start', params, 30000).catch(error => {
      if (finished) return;
      failure = liveError(error);
      if (error.code == null && !rpc.closed) stop();
      else finish(failure);
    });
    const error = await closed.promise;
    if (error) throw error;
  } finally {
    clearTimeout(closeTimer);
    signal.removeEventListener('abort', stop);
    rpc.off('notification', receive);
    rpc.off('disconnected', disconnected);
  }
}

// The account API uses opaque IDs (e.g. "orbit" for Spruce). Only older
// servers accept a per-call voice from thread/realtime/listVoices.
async function liveVoices(rpc) {
  try {
    const { selected, voices } = await rpc.request('account/voiceSettings/read', {}, 5000);
    const options = voices.filter(item => typeof item?.voice === 'string' && item.voice)
      .map(({ voice, name }) => ({ voice, name: name || voice }));
    return { account: true, selected, options };
  } catch (error) {
    if (error.code !== -32601 && !/unknown (?:variant|method)|method not found/i.test(error.message)) throw error;
  }
  const { voices } = await rpc.request(prefix + 'listVoices', {}, 5000);
  const options = (voices.v3 || []).filter(voice => typeof voice === 'string' && /^[a-z]{1,40}$/.test(voice))
    .map(voice => ({ voice, name: voice[0].toUpperCase() + voice.slice(1) }));
  return { options };
}

module.exports = { runRealtime, liveVoices };
