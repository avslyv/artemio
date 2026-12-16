const { parentPort, workerData: sessionId } = require('node:worker_threads');

async function main() {
  const { getSessionInfo, listSessions } = await import('@anthropic-ai/claude-agent-sdk');
  parentPort.postMessage(sessionId ? await getSessionInfo(sessionId) : await listSessions({ limit: 30 }));
}

void main();
