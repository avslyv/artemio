const { createInterface } = require('node:readline');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');

const argv = process.argv.slice(2);
function option(flag) {
  const position = argv.indexOf(flag);
  if (position >= 0) return argv[position + 1];
}
function send(frame) {
  process.stdout.write(JSON.stringify(frame) + '\n');
}

function catalog() {
  const choices = [
    ['default', 'Default', 'low medium high'],
    ['sonnet', 'Sonnet', 'low high max'],
    ['opus', 'Opus', 'low high xhigh max'],
    ['fable', 'Fable', 'high xhigh'],
    ['haiku', 'Haiku'],
  ];
  return choices.map(([value, displayName, levels]) => {
    const model = { value, displayName };
    if (value === 'sonnet') model.description = 'Sonnet 4.6 · Efficient for routine tasks';
    if (levels) model.supportedEffortLevels = levels.split(' ');
    if (value === 'opus' || value === 'fable') model.supportsFastMode = true;
    return model;
  });
}

function conversation(sessionId) {
  const reply = (type, fields) => send({ type, ...fields, session_id: sessionId });
  const result = values => reply('result', { subtype: 'success', is_error: false, ...values });
  const partial = event => reply('stream_event', { event });
  const block = (id, item, extra) => reply('assistant', { message: { id, ...extra, content: [item] } });
  const model = 'claude-' + option('--model') + '-9-9';

  function stream(id, content) {
    const usage = { input_tokens: 300, cache_read_input_tokens: 500, cache_creation_input_tokens: 100, output_tokens: 50 };
    partial({ type: 'message_start', message: { id } });
    // The full blocks deliberately repeat the partial events.
    const fragments = [['Considering.'], [content.slice(0, 11), content.slice(11)]];
    for (const [index, type] of ['thinking', 'text'].entries()) {
      partial({ type: 'content_block_start', index, content_block: { type } });
      for (const value of fragments[index]) {
        const delta = { type: type + '_delta', [type]: value };
        partial({ type: 'content_block_delta', index, delta });
      }
      block(id, { type, [type]: fragments[index].join('') }, index ? { usage } : {});
    }
  }

  return input => {
    if (input.type === 'control_request') {
      const response = { models: catalog(), commands: [], agents: [] };
      return send({ type: 'control_response', response: { subtype: 'success', request_id: input.request_id, response } });
    }
    const parts = input.message.content;
    const prompt = parts.find(part => part.type === 'text')?.text || '';
    const fast = Boolean(JSON.parse(option('--settings') || '{}').fastMode);
    const unavailable = fast && process.env.CLAUDE_FIXTURE_FAST_OFF;
    const init = { subtype: 'init', model, fast_mode_state: fast && !unavailable ? 'on' : 'off' };
    if (unavailable) init.fast_mode_disabled_reason = 'extra_usage_disabled';
    reply('system', init);

    switch (prompt) {
      case 'hang':
        process.on('SIGINT', () => process.exit(0));
        setTimeout(() => {}, 10000);
        return;
      case 'exit':
        process.stderr.write('fixture transport failure');
        return process.exit(2);
      case 'fail':
        return result({ subtype: 'error_during_execution', is_error: true, errors: ['fixture model unavailable'] });
      case 'logged out': {
        const text = 'Not logged in · Please run /login';
        block(randomUUID(), { type: 'text', text }, { model: '<synthetic>' });
        return result({ is_error: true, result: text });
      }
      case 'search':
        stream('msg_1', 'Searching.');
        block('msg_1', { type: 'tool_use', name: 'WebSearch' });
        stream('msg_2', 'Found it.');
        block('msg_3', { type: 'text', text: 'Unstreamed.' });
        return result({ result: 'Unstreamed.' });
    }

    const file = option('--system-prompt-file');
    const settings = {
      tools: option('--tools'),
      effort: option('--effort'),
      snapshot: option('--system-prompt-snapshot'),
    };
    const text = JSON.stringify({
      prompt,
      imageCount: parts.filter(item => item.type === 'image').length,
      model: option('--model'),
      resumed: argv.includes('--resume'),
      ephemeral: argv.includes('--no-session-persistence'),
      instructions: file && readFileSync(file, 'utf8'),
      ...settings,
      fast, nested: Boolean(process.env.CLAUDECODE), cwd: process.cwd(),
    });
    process.stdout.write('not-json\n');
    stream('msg_1', text);
    result({ result: text, modelUsage: { [model]: { contextWindow: 125000 } } });
  };
}

if (argv[0] === 'auth') {
  const loggedIn = !process.env.CLAUDE_FIXTURE_LOGGED_OUT;
  const authMethod = loggedIn ? 'claude.ai' : 'none';
  send({ loggedIn, authMethod, subscriptionType: 'max' });
  process.exitCode = Number(!loggedIn);
} else if (argv.includes('--version')) {
  console.log((process.env.CLAUDE_FIXTURE_VERSION || '2.1.337') + ' (Claude Code)');
} else {
  const resume = option('--resume');
  const sessionId = resume ?? (option('--session-id') || randomUUID());
  const respond = conversation(sessionId);
  createInterface({ input: process.stdin }).on('line', record => respond(JSON.parse(record)));
}
