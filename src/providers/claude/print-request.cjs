const { readFile, mkdtemp, writeFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { imageMimeType } = require('../image-attachment.cjs');

async function attachment(filename) {
  const data = await readFile(filename);
  const mime = imageMimeType(data);
  if (!mime) throw new Error('Use PNG or JPEG for images sent to Claude.');
  const source = { type: 'base64', media_type: mime, data: data.toString('base64') };
  return { type: 'image', source };
}

async function encodeClaudeMessage({ text, images, sessionId }) {
  const parts = text.trim().length ? [{ type: 'text', text }] : [];
  for (const filename of images) parts.push(await attachment(filename));
  if (parts.length === 0) throw new Error('Add a message, record speech or attach an image to send.');
  const message = { role: 'user', content: parts };
  const envelope = { type: 'user', message, parent_tool_use_id: null, session_id: sessionId };
  const line = JSON.stringify(envelope) + '\n';
  if (Buffer.byteLength(line, 'utf8') <= 10 * 1024 ** 2) return line;
  throw new Error('Claude Code accepts up to 10 MB of text and images per request. Remove staged images or start another chat.');
}

async function writeClaudeInstructions(instructions) {
  // Reference documents can exceed the macOS argument limit, especially in UTF-8.
  const directory = await mkdtemp(join(tmpdir(), 'artemio-prompt-'));
  const file = join(directory, 'instructions.txt');
  const dispose = () => rm(directory, { recursive: true, force: true }).catch(() => {});
  try {
    await writeFile(file, instructions, { mode: 0o600 });
    return { file, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

function claudePrintArgs(options) {
  const { existingClaudeChat, threadId, sessionId, model, effort, serviceTier, smart, promptFile } = options;
  const web = smart && !existingClaudeChat ? 'WebSearch,WebFetch' : '';
  const args = ['-p'];
  for (const format of ['--input-format', '--output-format']) args.push(format, 'stream-json');
  args.push('--verbose', '--include-partial-messages');
  if (model) args.push('--model', model);
  if (promptFile) args.push('--system-prompt-file', promptFile);
  if (options.supportsPromptSnapshot) args.push('--system-prompt-snapshot', 'off');

  args.push('--tools', web, '--permission-mode', 'dontAsk', '--setting-sources', 'user');
  args.push('--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: {} }));
  args.push('--no-chrome', '--disallowedTools', 'mcp__*');
  if (web) args.push('--allowedTools', web);
  if (effort && effort !== 'default') args.push('--effort', effort);

  // A chat without an explicit model keeps its own speed preference.
  if (!existingClaudeChat || model) args.push('--settings', JSON.stringify({ fastMode: serviceTier === 'fast' }));
  if (threadId) args.push('--resume', threadId);
  else {
    args.push('--session-id', sessionId);
    if (options.ephemeral) args.push('--no-session-persistence');
  }
  return args;
}

module.exports = { encodeClaudeMessage, writeClaudeInstructions, claudePrintArgs };
