const path = require('node:path');
const { findProvider, isDirectProvider } = require('../providers/catalog.cjs');
const { parseBaseURL, normalizeBaseURL } = require('../providers/direct-client.cjs');

class ApiConnections {
  #saved = {};
  #sessionKeys = new Map();

  constructor(directory, fs, safeStorage, platform) {
    this.file = path.join(directory, 'api-connections.json');
    this.fs = fs;
    this.safeStorage = safeStorage;
    this.platform = platform;
  }

  async load() {
    try { this.#saved = JSON.parse(await this.fs.readFile(this.file, 'utf8')) || {}; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }

  settings(provider) {
    const saved = this.#saved[provider];
    const definition = findProvider(provider);
    return {
      baseURL: (definition.editableURL && saved?.baseURL) || definition.baseURL,
      manualModel: saved?.manualModel || '',
      hasKey: this.#sessionKeys.has(provider) || Boolean(saved?.encryptedKey),
      sessionOnly: this.#sessionKeys.has(provider),
    };
  }

  isConfigured(provider) {
    const definition = findProvider(provider);
    const { baseURL, hasKey } = this.settings(provider);
    return Boolean(baseURL && (definition.requiresKey ? hasKey : this.#saved[provider] || hasKey));
  }

  async #canSaveKey() {
    if (this.platform === 'linux' && ['basic_text', 'unknown'].includes(this.safeStorage?.getSelectedStorageBackend())) return false;
    return Boolean(await this.safeStorage?.isAsyncEncryptionAvailable());
  }

  async credentials(provider) {
    const { baseURL, manualModel } = this.settings(provider);
    // Older settings may predate the warning. Check before unlocking any saved key.
    const approvedHTTP = this.#saved[provider]?.approvedHTTP;
    if (baseURL) normalizeBaseURL(baseURL, approvedHTTP);
    const encrypted = this.#saved[provider]?.encryptedKey;
    let apiKey = this.#sessionKeys.get(provider);
    if (!apiKey && encrypted) {
      try {
        if (!await this.#canSaveKey()) throw new Error();
        const { result, isTemporarilyUnavailable } = await this.safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'));
        if (isTemporarilyUnavailable || !result) throw new Error();
        const saved = JSON.parse(result);
        if (saved.baseURL !== baseURL || typeof saved.apiKey !== 'string' || !saved.apiKey) throw new Error();
        apiKey = saved.apiKey;
      } catch { throw new Error('Could not read the saved API key. Enter it again in connection settings.'); }
    }
    return { baseURL, manualModel, apiKey, approvedHTTP };
  }

  async configure(provider, { baseURL, manualModel, apiKey, removeKey } = {}, confirmLocalHTTP) {
    if (!isDirectProvider(provider)) throw new Error('Choose an API provider.');
    if ((baseURL !== undefined && typeof baseURL !== 'string') || (manualModel !== undefined && typeof manualModel !== 'string')
      || (apiKey !== undefined && typeof apiKey !== 'string') || /[\r\n]/.test(apiKey || '')) {
      throw new Error('Enter a valid API address, model ID and key.');
    }
    const definition = findProvider(provider);
    const previous = this.settings(provider);
    const address = definition.editableURL && baseURL !== undefined ? baseURL.trim() || definition.baseURL : previous.baseURL;
    // Users must still be able to remove a key saved against a legacy address.
    const next = { baseURL: previous.baseURL, manualModel: previous.manualModel };
    if (!removeKey) {
      const parsed = address ? parseBaseURL(address) : { baseURL: '' };
      next.baseURL = parsed.baseURL;
      next.manualModel = manualModel?.trim() ?? previous.manualModel;
      if (parsed.localHTTP) {
        // Only a main-process dialog may approve a new destination, never the IPC payload.
        const approved = this.#saved[provider]?.approvedHTTP;
        if (next.baseURL !== approved || next.baseURL !== previous.baseURL) {
          if (!confirmLocalHTTP) throw new Error('Use HTTPS or choose Save and connect in settings to confirm local HTTP.');
          if (await confirmLocalHTTP(next.baseURL) !== true) return false;
        }
        next.approvedHTTP = next.baseURL;
      }
    }
    let sessionKey = this.#sessionKeys.get(provider);
    if (!removeKey && next.baseURL === previous.baseURL) next.encryptedKey = this.#saved[provider]?.encryptedKey;
    else sessionKey = undefined;
    const newKey = apiKey?.trim();
    if (newKey && !removeKey) {
      try {
        const secret = JSON.stringify({ baseURL: next.baseURL, apiKey: newKey });
        next.encryptedKey = await this.#canSaveKey() ? (await this.safeStorage.encryptStringAsync(secret)).toString('base64') : undefined;
      } catch { throw new Error('Could not save the API key in the system credential store.'); }
      sessionKey = next.encryptedKey ? undefined : newKey;
    }
    const saved = { ...this.#saved, [provider]: next };
    const temporary = this.file + '.tmp';
    try {
      await this.fs.writeFile(temporary, JSON.stringify(saved), { mode: 0o600 });
      await this.fs.rename(temporary, this.file);
    } catch { throw new Error('Could not save connection settings.'); }
    this.#saved = saved;
    if (sessionKey) this.#sessionKeys.set(provider, sessionKey);
    else this.#sessionKeys.delete(provider);
    return true;
  }
}

module.exports = { ApiConnections };
