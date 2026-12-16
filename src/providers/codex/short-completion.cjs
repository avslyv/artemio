const { EventEmitter, once } = require('node:events');

async function runShortCompletion(rpc, { cwd, threadConfig }, { text, images = [], instructions, baseInstructions, model, effort, signal, maxOutput }) {
  if (!rpc || rpc.closed) throw new Error('Connect to Codex first.');
  signal.throwIfAborted();
  const { thread } = await rpc.request('thread/start', {
    ephemeral: true, model, cwd, approvalPolicy: 'never', sandbox: 'read-only',
    config: { ...threadConfig, web_search: 'disabled',
      features: { ...threadConfig?.features, shell_tool: false, unified_exec: false, multi_agent: false } },
    baseInstructions,
    developerInstructions: instructions,
  }, 3500);
  const events = new EventEmitter();
  let turnId;
  let finished = false;
  let output = '';
  const onNotification = ({ method, params }) => {
    if (params?.threadId !== thread.id) return;
    if (method === 'turn/started') turnId = params.turn.id;
    if (method === 'item/agentMessage/delta') output = (output + params.delta).slice(0, maxOutput);
    if (method === 'item/completed' && !output && params.item?.type === 'agentMessage') output = params.item.text?.slice(0, maxOutput) || '';
    if (method === 'turn/completed') {
      finished = true;
      events.emit('done', params.turn.status === 'completed' ? output : '');
    }
  };
  const onDisconnect = () => events.emit('done', '');
  rpc.on('notification', onNotification);
  rpc.on('disconnected', onDisconnect);
  try {
    const done = once(events, 'done', { signal });
    void done.catch(() => {});
    signal.throwIfAborted();
    const started = await rpc.request('turn/start', {
      threadId: thread.id, input: [{ type: 'text', text }, ...images.map(path => ({ type: 'localImage', path }))],
      ...(effort ? { effort } : {}),
    }, 4500);
    turnId = started.turn.id;
    const [result] = await done;
    return result;
  } finally {
    rpc.off('notification', onNotification);
    rpc.off('disconnected', onDisconnect);
    if (!finished && turnId) void rpc.request('turn/interrupt', { threadId: thread.id, turnId }, 3000).catch(() => {});
    void rpc.request('thread/unsubscribe', { threadId: thread.id }, 3000).catch(() => {});
  }
}

module.exports = { runShortCompletion };
