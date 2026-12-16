const { APP_ID, APP_VERSION } = require('../../shared/branding.cjs');
const { readFile } = require('node:fs/promises');

const TRANSCRIPTION_URL = 'https://chatgpt.com/backend-api/transcribe';
const RENEW_EARLY_MS = 60_000;

// Microphone and system audio may reject the same session at different times.
// Share the pending lookup and reuse a replacement if the other channel already renewed it.
function recordingAccess(loadAccess) {
  let active;
  let pending;
  return async function acquire(rejected) {
    if (pending) return pending;
    if (active && active !== rejected && active.expiresAt > Date.now() + RENEW_EARLY_MS) {
      return active;
    }
    active = undefined;
    pending = loadAccess(Boolean(rejected));
    try {
      active = await pending;
      return active;
    } finally {
      pending = undefined;
    }
  };
}

function createDictation({ fetch, loadAccess, timeoutMs = 8000 }) {
  let acquire = recordingAccess(loadAccess);

  function reset() {
    acquire = recordingAccess(loadAccess);
  }

  async function prepare() {
    await acquire();
  }

  async function transcribe(path, source) {
    const started = performance.now();
    const session = acquire;
    const [access, bytes] = await Promise.all([session(), readFile(path)]);
    const body = new FormData();
    body.set('file', new File([bytes], 'artemio.wav', { type: 'audio/wav' }));

    async function upload({ account, token }) {
      const request = new Request(TRANSCRIPTION_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          originator: APP_ID,
          'User-Agent': `${APP_ID}/${APP_VERSION}`,
          'ChatGPT-Account-Id': account,
          Authorization: `Bearer ${token}`,
        },
        body,
      });
      const result = await fetch(request);
      if (!result.ok) void result.body?.cancel().catch(() => {});
      return result;
    }

    let response = await upload(access);
    if (response.status === 401 && session === acquire) {
      response = await upload(await session(access));
    }
    const { ok, status } = response;
    if (!ok) throw new Error(`HTTP ${status}`);

    const { text } = await response.json();
    return {
      type: 'transcript',
      engine: 'codex',
      source,
      text: String(text || '').trim(),
      seconds: (performance.now() - started) / 1000,
    };
  }

  return { prepare, transcribe, reset };
}

module.exports = { createDictation };
