// Automatic model rotation for the Gemini (Google AI Studio) provider.
//
// Limits are the free-tier numbers shown in AI Studio's Rate Limit page for
// the account this feature was built against (last checked 2026-12-29):
// RPM = requests per rolling minute, TPM = tokens per rolling minute
// (input + output), RPD = requests per UTC day. Models with a 0 limit on
// that tier (gemini-3.1-pro, gemini-4-neon, gemini-4-carbon, gemini-2.0*)
// are excluded. Text-out models only: Live, TTS, image and embedding
// models never appear here.
//
// Order matters: the first entry is the default. Cheaper, higher-quota
// models come first; stronger models are fallbacks when the cheap ones
// are exhausted. A user-selected model that is in the chain is tried
// first while it has headroom; models outside the chain are used as-is
// and never rotated.

const GEMINI_ROTATION_CHAIN = [
  { model: 'gemini-3.5-flash-lite', rpm: 15, tpm: 250_000, rpd: 500 },
  { model: 'gemini-3.1-flash-lite', rpm: 15, tpm: 250_000, rpd: 500 },
  { model: 'gemini-2.5-flash-lite', rpm: 10, tpm: 250_000, rpd: 20 },
  { model: 'gemini-3.6-flash', rpm: 5, tpm: 250_000, rpd: 20 },
  { model: 'gemini-helium', rpm: 5, tpm: 250_000, rpd: 20 },
  { model: 'gemini-3.8-flash', rpm: 5, tpm: 250_000, rpd: 20 },
  { model: 'gemini-3-flash', rpm: 5, tpm: 250_000, rpd: 20 },
  { model: 'gemini-4-hydrogen', rpm: 5, tpm: 250_000, rpd: 20 },
];

const MINUTE = 60_000;
const COOLDOWN_MS = MINUTE;

function dayKey(now) {
  return Math.floor(now / 86_400_000);
}

// Rough pre-flight token estimate (chars/4, same order of magnitude as
// Gemini's tokenizer for mixed Latin/Cyrillic prose). Only used to keep
// requests out of a full TPM window; actual usage is recorded after the
// response and replaces the estimate.
function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

class GeminiRateTracker {
  constructor({ now = Date.now } = {}) {
    this.now = now;
    this.requests = new Map(); // model -> [{at, tokens}]
    this.day = new Map(); // model -> {day, count}
    this.cooldownUntil = new Map(); // model -> timestamp
  }

  #prune(model, now) {
    const entries = (this.requests.get(model) || []).filter(entry => now - entry.at < MINUTE);
    this.requests.set(model, entries);
    return entries;
  }

  #dayCount(model, now) {
    const record = this.day.get(model);
    if (!record || record.day !== dayKey(now)) {
      this.day.set(model, { day: dayKey(now), count: 0 });
      return 0;
    }
    return record.count;
  }

  // Is `model` usable right now for a request estimated at `estimatedTokens`?
  hasHeadroom(entry, estimatedTokens, now = this.now()) {
    const model = stripModelPrefix(entry.model);
    if ((this.cooldownUntil.get(model) || 0) > now) return false;
    const entries = this.#prune(model, now);
    if (entries.length >= entry.rpm) return false;
    if (this.#dayCount(model, now) >= entry.rpd) return false;
    const used = entries.reduce((sum, item) => sum + item.tokens, 0);
    return used + estimatedTokens <= entry.tpm;
  }

  record(modelId, tokens, now = this.now()) {
    const model = stripModelPrefix(modelId);
    const entries = this.#prune(model, now);
    entries.push({ at: now, tokens: Math.max(0, Math.round(tokens || 0)) });
    this.requests.set(model, entries);
    const record = this.day.get(model);
    if (!record || record.day !== dayKey(now)) this.day.set(model, { day: dayKey(now), count: 1 });
    else record.count++;
  }

  markRateLimited(modelId, now = this.now()) {
    this.cooldownUntil.set(stripModelPrefix(modelId), now + COOLDOWN_MS);
  }

  reset() {
    this.requests.clear();
    this.day.clear();
    this.cooldownUntil.clear();
  }
}

// Gemini's /models ids carry a `models/` prefix. Normalise it away for
// chain matching and quota tracking, but return the id as the server listed
// it, so the request body uses the form the API expects.
function stripModelPrefix(id) {
  return String(id || '').replace(/^models\//, '');
}

// Pick the model for one request. `available` is the connected model list
// (entries with `.model`). Returns the requested model when it is not in
// the rotation chain, or the first chain entry (preferred first) that is
// available and has headroom; `undefined` when every chain model is
// unavailable or exhausted.
function pickGeminiModel({ chain, tracker, preferred, available, estimatedTokens }) {
  const wanted = stripModelPrefix(preferred);
  const inChain = chain.find(entry => entry.model === wanted);
  if (!inChain) return preferred;
  const byNormalized = new Map((available || []).map(entry => [stripModelPrefix(entry.model), entry.model]));
  const ordered = [inChain, ...chain.filter(entry => entry !== inChain)];
  for (const entry of ordered) {
    const listed = byNormalized.get(entry.model);
    if (!listed) continue;
    if (tracker.hasHeadroom(entry, estimatedTokens)) return listed;
  }
  return undefined;
}

function isGeminiRotationModel(model) {
  return GEMINI_ROTATION_CHAIN.some(entry => entry.model === model);
}

module.exports = { GEMINI_ROTATION_CHAIN, GeminiRateTracker, pickGeminiModel, isGeminiRotationModel, estimateTokens };
