const { modelWindow } = require('./model-catalog.cjs');

const SIGN_IN = 'Claude Code found no sign-in for this profile. Sign in to Claude, then reconnect.';
const AUTH_FAILURE = /not logged in|please run \/login|authentication_error|invalid api key|oauth token/i;

function failureReason({ errors, result }) {
  const reported = errors?.join('\n') || result;
  if (!reported) return 'Claude could not complete this answer.';
  return AUTH_FAILURE.test(reported) ? SIGN_IN : reported;
}

const fastUnavailable = reason => reason === 'extra_usage_disabled'
  ? 'Claude used standard speed. Turn on extra usage in your Claude account to use Fast.'
  : 'Claude used standard speed. Fast mode is currently unavailable.';

class ClaudeTurnStream {
  #model;
  #fastState;
  #fastReason;
  #usage;
  #messageId = null;
  #streamed = new Set();
  #separate = false;
  #hasText = false;
  #endsWithSpace = false;

  constructor({ model, existingClaudeChat, instructions, serviceTier }) {
    this.selection = model || (!existingClaudeChat ? 'default' : undefined);
    this.instructions = existingClaudeChat ? undefined : instructions;
    this.serviceTier = serviceTier;
  }

  #append(delta, emitted, block = false) {
    if ((block || this.#separate) && this.#hasText && !this.#endsWithSpace) delta = '\n\n' + delta;
    this.#separate = false;
    if (delta) {
      this.#hasText = true;
      this.#endsWithSpace = /\s$/.test(delta);
    }
    emitted.push(['delta', delta]);
  }

  #readPartial(event, emitted) {
    switch (event?.type) {
      case 'message_start':
        this.#messageId = event.message?.id ?? null;
        return;
      case 'content_block_start':
        if (event.content_block?.type === 'text') this.#separate = true;
        return;
      case 'content_block_delta': {
        const part = event.delta;
        if (part?.type !== 'text_delta') return;
        this.#streamed.add(this.#messageId);
        this.#append(part.text, emitted);
        break;
      }
    }
  }

  #readAssistant(message, emitted) {
    if (message?.model === '<synthetic>') return;
    // The CLI repeats each completed block. Match the message ID because the
    // completed block index differs from the stream's index.
    if (!this.#streamed.has(message?.id ?? null)) {
      for (const block of message?.content || []) {
        if (block.type === 'text' && block.text) this.#append(block.text, emitted, true);
      }
    }
    if (message?.usage?.input_tokens != null) this.#usage = message.usage;
  }

  #readResult(message, emitted) {
    if (message.is_error || message.subtype !== 'success') {
      emitted.push(['finish', { status: 'failed', error: failureReason(message) }]);
      return;
    }

    const entries = Object.values(message.modelUsage || {});
    const window = (message.modelUsage?.[this.#model] || (entries.length === 1 && entries[0]))?.contextWindow;
    const usage = this.#usage;
    const tokens = usage && usage.input_tokens + (usage.cache_creation_input_tokens || 0)
      + (usage.cache_read_input_tokens || 0) + (usage.output_tokens || 0);
    emitted.push(['usage', {
      observedWindow: window,
      selection: this.selection,
      window: window || modelWindow(this.#model),
      tokens,
      instructions: this.instructions,
    }]);
    if (!this.#hasText && message.result) emitted.push(['message', { text: message.result }]);
    const fastState = message.fast_mode_state || this.#fastState;
    if (this.serviceTier === 'fast' && (fastState === 'cooldown' || fastState === 'off')) {
      emitted.push(['notice', fastUnavailable(message.fast_mode_disabled_reason || this.#fastReason)]);
    }
    emitted.push(['finish', { status: 'completed' }]);
  }

  read(message) {
    const emitted = [];
    switch (message.type) {
      case 'system':
        if (message.subtype === 'init') {
          if (message.model) {
            this.#model = message.model;
            emitted.push(['model', message.model]);
          }
          this.#fastState = message.fast_mode_state;
          this.#fastReason = message.fast_mode_disabled_reason;
        }
        break;
      case 'stream_event':
        this.#readPartial(message.event, emitted);
        break;
      case 'assistant':
        this.#readAssistant(message.message, emitted);
        break;
      case 'result':
        this.#readResult(message, emitted);
        break;
    }
    return emitted;
  }
}

module.exports = { ClaudeTurnStream, SIGN_IN };
