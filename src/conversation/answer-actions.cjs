const { manifest, prompt } = require('../prompts/registry.cjs');

const ACTIONS = Object.fromEntries(Object.entries(manifest.actions).map(([id, entry]) => [
  id, { label: entry.label, prompt: entry.prompt ? prompt(entry.prompt) : '' },
]));

function quickReplyPrompts(locale) {
  return manifest.quickReplies.map(key => prompt(key, locale));
}

const QUICK_REPLY_PROMPTS = quickReplyPrompts('en');

module.exports = { ACTIONS, QUICK_REPLY_PROMPTS, quickReplyPrompts };
