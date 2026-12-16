const { prompt } = require('../prompts/registry.cjs');
const { selectedAnswer } = require('./answer-versions.cjs');

// V3 initialItems accepts at most 128 entries and 8192 estimated tokens.
// Bound by UTF-8 bytes as well as item count, keeping the newest exchanges.
function fit(text, budget) {
  if (Buffer.byteLength(text) <= budget) return text;
  const bytes = Buffer.from(text);
  let start = bytes.length - budget + 3;
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return '…' + bytes.subarray(start).toString();
}

function liveContext(messages, instructions, externalTurns = []) {
  const role = prompt('system/live');
  // Mode instructions come first, and the language rule follows any reference material.
  let context = instructions;
  if (Buffer.byteLength(context) > 7800) {
    const bytes = Buffer.from(context);
    let end = 6000;
    while ((bytes[end] & 0xc0) === 0x80) end--;
    context = bytes.subarray(0, end).toString() + '\n' + fit(context, 1700);
  }
  const setup = { role: 'developer', text: role + '\n\n' + context };
  const history = [];
  let budget = 30000 - Buffer.byteLength(setup.text);
  function add(role, content) {
    const value = content?.trim();
    if (!value || (role !== 'user' && role !== 'assistant')) return;
    const text = fit(value, Math.min(budget, 8000));
    history.push({ role, text });
    budget -= Buffer.byteLength(text) + 8;
  }
  const full = () => history.length >= 127 || budget < 64;
  for (let i = messages.length - 1; i >= 0 && !full(); i--) {
    const message = selectedAnswer(messages[i]);
    if (message.transcriptQuote || ['failed', 'working'].includes(message.state)) continue;
    add(message.role, message.prompt || message.text);
  }
  // Imported Codex chats also contain turns that predate the local overlay.
  const locals = new Set(history.map(item => item.role + '\n' + item.text));
  for (let i = externalTurns.length - 1; i >= 0 && !full(); i--) {
    const items = externalTurns[i].items || [];
    for (let j = items.length - 1; j >= 0 && !full(); j--) {
      const item = items[j];
      if (!['userMessage', 'agentMessage'].includes(item.type)) continue;
      const user = item.type === 'userMessage';
      const text = user ? item.content.filter(part => part.type === 'text').map(part => part.text).join('\n') : item.text;
      const role = user ? 'user' : 'assistant';
      if (text && !locals.has(role + '\n' + text.trim())) add(role, text);
    }
  }
  return [setup, ...history.reverse()];
}

module.exports = { liveContext };
