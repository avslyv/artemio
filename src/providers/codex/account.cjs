const fs = require('node:fs/promises');
const path = require('node:path');
const { UiError } = require('../../shared/errors.cjs');

async function readDictationAccess(rpc, refreshToken) {
  const { authToken } = await rpc.request('getAuthStatus', { refreshToken, includeToken: true });
  let claims;
  try {
    const [, encoded] = authToken.split('.');
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  } catch {
    // The profile can be signed in with an API key instead of a ChatGPT account.
  }
  const identity = claims?.['https://api.openai.com/auth'];
  if (!identity?.chatgpt_account_id) {
    throw new UiError('To use dictation, sign in to ChatGPT for the selected Codex profile with codex login.');
  }
  const expiresAt = claims.exp ? Number(claims.exp) * 1000 : Date.now() + 600_000;
  return { token: authToken, account: identity.chatgpt_account_id, expiresAt };
}

async function catalogWindows(home, config) {
  try {
    const file = config.model_catalog_json || path.join(home, 'models_cache.json');
    const catalog = JSON.parse(await fs.readFile(file, 'utf8'));
    return new Map(catalog.models.map(model => {
      const { slug, context_window, max_context_window, effective_context_window_percent = 95 } = model;
      const configured = config.model_context_window || context_window || max_context_window;
      const window = Math.floor(Math.min(configured, max_context_window || configured) * effective_context_window_percent / 100);
      return [slug, window];
    }));
  } catch {
    return new Map();
  }
}

// Start each connection with fresh options, including the per-profile server list.
function disabledOptions(...names) {
  return Object.fromEntries(names.map(name => [name, false]));
}

function conversationConfig(servers) {
  const names = Object.keys(servers || {});
  return {
    mcp_servers: Object.fromEntries(names.map(name => [name, { enabled: false }])),
    features: disabledOptions('memories', 'hooks', 'apps', 'collaboration_modes'),
    memories: disabledOptions('use_memories', 'generate_memories'),
    skills: disabledOptions('include_instructions'),
    ...disabledOptions('include_apps_instructions', 'include_permissions_instructions',
      'include_environment_context', 'include_collaboration_mode_instructions'),
    project_doc_max_bytes: 0,
  };
}

function checkSession({ requiresOpenaiAuth, account }) {
  if (account || !requiresOpenaiAuth) return;
  const failure = new Error('This Codex profile is signed out. Sign in in Codex, then reconnect.');
  failure.code = 'PROVIDER_SIGN_IN_REQUIRED';
  throw failure;
}

async function loadCodexAccount(rpc, home) {
  const account = await rpc.request('account/read', { refreshToken: false });
  checkSession(account);
  const { config } = await rpc.request('config/read', { includeLayers: false });
  const threadConfig = conversationConfig(config.mcp_servers);
  const models = await listCodexModels(rpc);
  const modelWindows = await catalogWindows(home, config);
  const { type, email, planType } = account.account || {};
  return {
    connection: { models, auth: type || 'configured provider', account: { type, email, planType } },
    threadConfig,
    modelWindows,
    configuredWindow: config.model_context_window,
    defaultModel: config.model || models.find(model => model.isDefault)?.model,
  };
}
async function listCodexModels(rpc) {
  const models = [];
  const cursors = new Set();
  let cursor = null;
  do {
    const page = await rpc.request('model/list', { cursor, limit: 50, includeHidden: true });
    models.push(...page.data);
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error('Codex returned an incomplete model list. Reconnect to try again.');
    cursors.add(cursor);
  } while (cursor);
  return models;
}

module.exports = { loadCodexAccount, listCodexModels, readDictationAccess };
