const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const actions = createInterface({ input: process.stdin });
const configOptions = [{ id: 'model', currentValue: 'default-model', options: [{ value: 'default-model', name: 'Default Model' },
  { value: 'other-model', name: 'Other Model' }] }];
let sessions = 0;
let interrupted;
let permission;
const outsideProject = path.resolve('..', 'outside-project');
const [appData, desktopId] = process.argv.slice(2);

actions.on('line', line => {
  const { jsonrpc, id, method, params, result } = JSON.parse(line);
  assert.equal(jsonrpc, '2.0');
  const respond = result => send({ id, result });
  switch (method) {
    case 'initialize':
      respond({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { resume: {}, close: {}, list: {} } } });
      break;
    case 'session/new':
      assert.deepEqual(params.mcpServers, []);
      respond({ sessionId: `session-${++sessions}`, configOptions });
      break;
    case 'session/list':
      assert.equal(params.cwd, undefined);
      if (desktopId) {
        respond({ sessions: [{ sessionId: desktopId, cwd: outsideProject, title: 'Desktop project' }] });
      } else if (params.cursor) {
        assert.equal(params.cursor, 'older');
        respond({ sessions: [{ sessionId: 'old-chat', cwd: outsideProject }] });
      } else {
        respond({ sessions: [{ sessionId: 'session-1', cwd: process.cwd() }, { sessionId: 'recent-chat', cwd: outsideProject, title: 'Recent chat' }], nextCursor: 'older' });
      }
      break;
    case 'session/load':
      assert.equal(params.sessionId, desktopId);
      assert.deepEqual(params.mcpServers, []);
      assert.equal(fs.readFileSync(path.join(process.env.AGY_HOME, appData, 'conversations', `${desktopId}.pb`), 'utf8'), 'desktop trajectory');
      respond({ sessionId: desktopId, configOptions });
      break;
    case 'session/resume':
      assert.ok(['session-1', 'old-chat', 'recent-chat'].includes(params.sessionId));
      assert.equal(params.cwd, params.sessionId === 'session-1' ? process.cwd() : outsideProject);
      assert.deepEqual(params.mcpServers, []);
      respond({ configOptions });
      break;
    case 'session/set_config_option':
      assert.equal(params.configId, 'model');
      assert.equal(params.value, 'other-model');
      respond({ configOptions });
      break;
    case 'session/prompt': {
      const { sessionId, prompt } = params;
      const text = prompt[0].text;
      if (sessionId === 'old-chat') assert.equal(text, 'Continue the original conversation.');
      if (text === 'Stop me') {
        interrupted = respond;
        send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Waiting.' } } } });
        break;
      }
      if (text.startsWith('Instructions')) {
        assert.match(text, /Follow the selected mode/);
        assert.equal(prompt[1].mimeType, 'image/png');
        assert.equal(prompt[1].data, 'iVBO');
        permission = respond;
        send({ id: 100, method: 'session/request_permission', params: { sessionId } });
      } else {
        send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Reply in ${sessionId}` } } } });
        respond({ stopReason: 'end_turn' });
      }
      break;
    }
    case 'session/cancel': interrupted({ stopReason: 'cancelled' }); break;
    case 'session/close': respond({}); break;
    default:
      assert.equal(id, 100);
      assert.deepEqual(result, { outcome: { outcome: 'cancelled' } });
      send({ method: 'session/update', params: { sessionId: 'session-1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Image received.' } } } });
      permission({ stopReason: 'end_turn' });
  }
});
