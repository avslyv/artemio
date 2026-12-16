const harness = require('./workflow-harness.cjs');

// Pass ordinary JSON values across the VM boundary. Read live state after each action,
// because switching sessions or applying preferences can replace the active objects.
function scenario(options) {
  const app = harness(options);
  const { run, codex, calls } = app;
  const chat = () => run('active()');
  const action = (name, value) => run(`action(${JSON.stringify(name)}, ${JSON.stringify(value)})`);
  const send = async payload => {
    await run(`ask(${JSON.stringify(payload)})`);
    return calls.at(-1);
  };
  function complete({ thread, text, status = 'completed' } = {}) {
    if (thread) codex.emit('thread', thread);
    if (text) codex.emit('delta', text);
    codex.emit('completed', { status });
  }
  function speak(text, fields = {}) {
    const { transcript } = chat();
    transcript.push({ at: transcript.length + 1, source: 'Computer', text, ...fields });
  }
  const register = () => run('registerShortcuts(DEFAULT_SHORTCUTS)');
  return { ...app, chat, send, action, complete, speak, register };
}

module.exports = scenario;
