const { RpcProcess } = require('../rpc-process.cjs');
const { APP_NAME, APP_ID, APP_VERSION } = require('../../shared/branding.cjs');
const { codexLaunches } = require('./profiles.cjs');

function findCodex() {
  return codexLaunches()[0]?.command || 'codex';
}

async function openCodexRpc(launch, {cwd, signal, experimentalApi} = {}) {
  signal?.throwIfAborted();
  const rpc = new RpcProcess(launch.command, ['app-server', '--listen', 'stdio://'], {cwd, env:launch.env});
  const close = () => rpc.close();
  signal?.addEventListener('abort', close, {once:true});
  try {
    await rpc.request('initialize', {
      clientInfo: { name: APP_ID, title: APP_NAME, version: APP_VERSION },
      ...(experimentalApi && { capabilities: { experimentalApi: true } }),
    }, 5000);
    signal?.throwIfAborted();
    rpc.send({ method:'initialized', params:{} });
    return rpc;
  } catch (e) {
    rpc.close();
    throw e;
  } finally { signal?.removeEventListener('abort',close); }
}

async function startCodexRpc(launches, options) {
  let lastError;
  for (const launch of launches) {
    try { return {rpc:await openCodexRpc(launch,options),launch}; }
    catch(e) { options?.signal?.throwIfAborted(); lastError=e; }
  }
  throw lastError || new Error('No Codex CLI found. Install Codex or select a profile with an installed Codex app.');
}

module.exports = { RpcProcess, startCodexRpc, findCodex };
