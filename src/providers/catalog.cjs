const PROVIDERS = [
  { id: 'codex', name: 'Codex', externalChats: true, openInProvider: true },
  { id: 'claude', name: 'Claude Code', externalChats: true, openInProvider: true },
  { id: 'antigravity', name: 'Antigravity', externalChats: true },
  { id: 'lmstudio', name: 'LM Studio', protocol: 'openai', baseURL: 'http://localhost:1234/v1', editableURL: true },
  { id: 'ollama', name: 'Ollama', protocol: 'openai', baseURL: 'http://localhost:11434/v1', editableURL: true },
  { id: 'openai', name: 'OpenAI API', protocol: 'openai', baseURL: 'https://api.openai.com/v1', requiresKey: true },
  { id: 'gemini', name: 'Google Gemini', protocol: 'openai', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', requiresKey: true },
  { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', baseURL: 'https://openrouter.ai/api/v1', requiresKey: true },
  { id: 'anthropic', name: 'Anthropic API', protocol: 'anthropic', baseURL: 'https://api.anthropic.com/v1', requiresKey: true },
  { id: 'custom', name: 'OpenAI-compatible server', protocol: 'openai', baseURL: '', editableURL: true },
];

const findProvider = id => PROVIDERS.find(provider => provider.id === id);
const providerName = id => findProvider(id)?.name || 'Codex';
const isDirectProvider = id => Boolean(findProvider(id)?.protocol);

module.exports = { PROVIDERS, findProvider, providerName, isDirectProvider };
