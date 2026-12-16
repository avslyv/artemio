const IMAGE_TOKEN_ESTIMATE = 4096;
const MAX_REPLY_RESERVE = 4096;
const COUNT_AS_PLAIN_TEXT = { disallowedSpecial: new Set() };

function estimateTokens(text) {
  if (!text) return 0;
  const { countTokens } = require('gpt-tokenizer/encoding/o200k_base');
  return countTokens(text, COUNT_AS_PLAIN_TEXT);
}

function estimateContext({ window, usedTokens, instructionsIncluded = false, history = [], text, instructions, images = [] }) {
  if (!Number.isSafeInteger(window) || window <= 0) return;
  const historyTokens = usedTokens ?? history.reduce((total, message) => total + 4
    + estimateTokens(message.prompt || message.text) + (message.images?.length || 0) * IMAGE_TOKEN_ESTIMATE, 0);
  const inputTokens = historyTokens + estimateTokens(text) + images.length * IMAGE_TOKEN_ESTIMATE
    + (instructionsIncluded ? 0 : estimateTokens(instructions));
  const reserve = Math.min(MAX_REPLY_RESERVE, Math.ceil(window * 0.05));
  return { inputTokens, window, reserve, exceeds: inputTokens + reserve > window };
}

function isContextOverflow(error) {
  return error?.codexErrorInfo === 'contextWindowExceeded'
    || /prompt (?:is )?too long|context window exceeded|context_window_exceeded|maximum context length|exceed(?:s|ed)? (?:the )?(?:model['’]s )?context (?:window|limit)/i.test(error?.message || '');
}

module.exports = { estimateContext, estimateTokens, isContextOverflow };
