const { randomUUID, createHash } = require('node:crypto');
const { serverIdentity, nonce } = require('./browser-microphone-auth.cjs');
const { once } = require('node:events');
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const { createServer } = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { readJsonLines } = require('../shared/json-lines.cjs');
const { UiError } = require('../shared/errors.cjs');
const { packExtension, yandexSigningKey } = require('./browser-extension-package.cjs');

const YANDEX_BROWSER = 'ru.yandex.desktop.yandex-browser';

const profiles = {
  'com.google.Chrome': ['Google/Chrome', 'chrome'],
  'com.google.Chrome.beta': ['Google/Chrome Beta', 'chrome'],
  'com.google.Chrome.dev': ['Google/Chrome Dev', 'chrome'],
  'com.google.Chrome.canary': ['Google/Chrome Canary', 'chrome'],
  'com.microsoft.edgemac': ['Microsoft Edge', 'edge'],
  'com.microsoft.edgemac.Beta': ['Microsoft Edge Beta', 'edge'],
  'com.microsoft.edgemac.Dev': ['Microsoft Edge Dev', 'edge'],
  'com.microsoft.edgemac.Canary': ['Microsoft Edge Canary', 'edge'],
  [YANDEX_BROWSER]: ['Yandex/YandexBrowser', 'browser'],
  'com.brave.Browser': ['BraveSoftware/Brave-Browser', 'brave'],
  'com.brave.Browser.beta': ['BraveSoftware/Brave-Browser-Beta', 'brave'],
  'com.brave.Browser.nightly': ['BraveSoftware/Brave-Browser-Nightly', 'brave'],
  'com.operasoftware.Opera': ['com.operasoftware.Opera', 'opera'],
  'com.operasoftware.OperaGX': ['com.operasoftware.OperaGX', 'opera'],
  'com.operasoftware.OperaAir': ['com.operasoftware.OperaAir', 'opera'],
  'com.vivaldi.Vivaldi': ['Vivaldi', 'vivaldi'],
  'com.vivaldi.Vivaldi.snapshot': ['Vivaldi Snapshot', 'vivaldi'],
  'company.thebrowser.Browser': ['Arc/User Data', 'chrome'],
  'company.thebrowser.dia': ['Dia/User Data', 'chrome'],
  'ai.perplexity.comet': ['Comet', 'chrome'],
  'org.chromium.Chromium': ['Chromium', 'chrome'],
};
const BROWSER_MICROPHONE_APPS = Object.keys(profiles);
const hostName = 'com.artemio.microphone';
const extensionPath = path.join(__dirname, '../renderer/browser-extension');
const nativeHostPath = path.join(__dirname, 'browser-microphone-host.cjs');
const authFile = 'browser-microphone-auth.cjs';
const setupRequired = 'Install the Artёmio extension and allow microphone access in the selected browser. If it is already installed, restart the browser after updating Artёmio.';

function quote(value) { return `'${value.replaceAll("'", "'\\''")}'`; }
function send(socket, message) { socket.write(`${JSON.stringify(message)}\n`); }

async function writePrivate(file, content, mode) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, content, { mode, flag: 'wx' });
    await fs.rename(temporary, file);
  } finally { await fs.rm(temporary, { force: true }); }
}

async function registerBrowserHost({ browser, appData, directory, endpoint, executable }) {
  if (!Object.hasOwn(profiles, browser)) throw new UiError(setupRequired);
  let publicKey;
  if (browser === YANDEX_BROWSER) ({ publicKey } = await yandexSigningKey(directory));
  else {
    const { key } = JSON.parse(await fs.readFile(path.join(extensionPath, 'manifest.json'), 'utf8'));
    publicKey = Buffer.from(key, 'base64');
  }
  const extensionId = createHash('sha256').update(publicKey).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, nibble => String.fromCharCode(97 + Number.parseInt(nibble, 16)));
  const origin = `chrome-extension://${extensionId}/`;
  const launcher = path.join(directory, browser);
  const hostScript = path.join(directory, 'host.cjs');
  const [profileDirectory] = profiles[browser];
  const hostDir = path.join(appData, profileDirectory, 'NativeMessagingHosts');
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await fs.mkdir(hostDir, { recursive: true });
  await writePrivate(path.join(directory, authFile), await fs.readFile(path.join(__dirname, authFile)), 0o600);
  await writePrivate(hostScript, await fs.readFile(nativeHostPath), 0o600);
  const command = [executable, hostScript, endpoint, browser, origin].map(quote).join(' ');
  await writePrivate(launcher, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ${command} "$@"\n`, 0o700);
  const manifest = { name: hostName, description: 'Artёmio browser microphone', path: launcher, type: 'stdio', allowed_origins: [origin] };
  await writePrivate(path.join(hostDir, `${hostName}.json`), JSON.stringify(manifest), 0o600);
  return extensionPath;
}

class BrowserMicrophone {
  constructor({ directory, appData, executable, openBrowser, revealExtension, onChange = () => {} }) {
    Object.assign(this, { directory, appData, executable, openBrowser, revealExtension, onChange });
    this.endpoint = path.join(directory, 'connection.json');
    this.clients = new Set();
  }

  ready(browser) { return [...this.clients].find(client => client.socket.writable && client.browser === browser && client.ready); }

  ensureServer() {
    this.opening ??= this.openServer().catch(error => { this.opening = null; throw error; });
    return this.opening;
  }

  async openServer() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (this.closed) return;
    this.identity = serverIdentity();
    const server = this.server = createServer(socket => this.connect(socket));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    if (this.closed) { server.close(); return; }
    try { await writePrivate(this.endpoint, JSON.stringify({ port: server.address().port, ...this.identity.configuration }), 0o600); }
    catch (error) { server.close(); throw error; }
  }

  connect(socket) {
    const client = { socket, challenge: nonce() };
    this.clients.add(client);
    socket.setTimeout(4000, () => socket.destroy());
    socket.on('error', () => {});
    const lines = readJsonLines(socket, event => this.receive(client, event));
    send(socket, { type: 'challenge', challenge: client.challenge });
    socket.once('close', () => {
      lines.close();
      this.clients.delete(client);
      if (this.session?.client === client) this.failed(this.session, new UiError('The browser microphone disconnected.'));
      this.onChange();
    });
  }

  receive(client, event) {
    if (client.socket.destroyed) return;
    if (!client.browser) {
      const signature = event.type === 'hello' && typeof event.browser === 'string' &&
        Object.hasOwn(profiles, event.browser) && this.identity.authenticate(client.challenge, event);
      if (!signature) {
        client.socket.destroy();
        return;
      }
      client.browser = event.browser;
      client.socket.setTimeout(0);
      send(client.socket, { type: 'connected', signature });
      return;
    }
    if (event.type === 'ready') {
      client.ready = event.enabled === true;
      this.onChange();
      return;
    }
    const session = this.session;
    if (!session || session.client !== client || event.id !== session.id) return;
    if (event.type === 'started') {
      session.started = true;
      session.result.resolve();
    } else if (event.type === 'pcm' && session.started && typeof event.data === 'string' &&
        /^[A-Za-z0-9+/]{4267}=$/.test(event.data)) {
      session.onPCM(event.data);
    } else if (event.type === 'error') {
      client.ready = false;
      this.failed(session, new UiError('The browser could not access the microphone. Check the extension permissions.'));
    }
  }

  async prepare(browser) {
    await this.ensureServer();
    return registerBrowserHost({ ...this, browser });
  }

  async setup(browser, force = false) {
    const extension = await this.prepare(browser);
    if (!force && this.ready(browser)) return;
    if (browser === YANDEX_BROWSER) {
      this.revealExtension(this.exportedYandexPackage ?? await this.prepareYandexPackage());
      await this.openBrowser(browser, 'browser://tune/');
      return;
    }
    this.revealExtension(this.exportedFolder ?? extension);
    const [, scheme] = profiles[browser];
    await this.openBrowser(browser, `${scheme}://extensions/`);
  }

  prepareYandexPackage() {
    this.yandexPackage ??= (async () => {
      const key = await yandexSigningKey(this.directory);
      const destination = path.join(this.directory, 'Artёmio Microphone.crx');
      await writePrivate(destination, await packExtension(extensionPath, key), 0o644);
      return destination;
    })().catch(error => { this.yandexPackage = null; throw error; });
    return this.yandexPackage;
  }

  async exportTo(parent, browser) {
    if (browser === YANDEX_BROWSER) {
      const archive = await this.prepareYandexPackage();
      for (let index = 1; ; index++) {
        const name = index === 1 ? 'Artёmio Microphone.crx' : `Artёmio Microphone (${index}).crx`;
        const destination = path.join(parent, name);
        try { await fs.copyFile(archive, destination, constants.COPYFILE_EXCL); }
        catch (error) { if (error.code === 'EEXIST') continue; throw error; }
        this.exportedYandexPackage = destination;
        this.revealExtension(destination);
        return;
      }
    }
    let destination;
    for (let index = 1; ; index++) {
      const name = index === 1 ? 'Artёmio Microphone' : `Artёmio Microphone (${index})`;
      destination = path.join(parent, name);
      try { await fs.mkdir(destination); break; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    try {
      for (const entry of await fs.readdir(extensionPath)) {
        await fs.cp(path.join(extensionPath, entry), path.join(destination, entry), { recursive: true, force: false, errorOnExist: true });
      }
    } catch (error) {
      await fs.rm(destination, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    this.exportedFolder = destination;
    this.revealExtension(destination);
  }

  async start({ browser, onPCM, onDisconnect }) {
    const startup = this.startup = {};
    await this.ensureServer();
    if (this.startup !== startup || this.closed) return;
    if (!this.ready(browser)) {
      await this.openBrowser(browser);
      for (let attempt = 0; attempt < 30 && !this.ready(browser) && this.startup === startup; attempt++) await delay(250);
    }
    if (this.startup !== startup || this.closed) return;
    const client = this.ready(browser);
    if (!client || this.closed) throw new UiError(setupRequired);
    const result = Promise.withResolvers();
    const session = this.session = { client, id: randomUUID(), result, onPCM, onDisconnect };
    const timeout = setTimeout(() => this.failed(session, new UiError('The browser microphone did not start. Check the extension permissions.')), 8000);
    send(client.socket, { type: 'start', id: session.id });
    try { await result.promise; }
    finally { clearTimeout(timeout); if (this.startup === startup) this.startup = null; }
  }

  failed(session, error) {
    if (this.session !== session) return;
    this.stop(error);
    if (session.started) session.onDisconnect(error);
  }

  stop(error) {
    this.startup = null;
    const session = this.session;
    if (!session) return;
    this.session = null;
    if (session.client.socket.writable) send(session.client.socket, { type: 'stop', id: session.id });
    if (error) session.result.reject(error);
    else session.result.resolve();
  }

  close() {
    this.closed = true;
    this.stop();
    for (const { socket } of this.clients) socket.destroy();
    if (this.server?.listening) this.server.close();
    return this.opening?.then(() => fs.rm(this.endpoint, { force: true }), () => {});
  }
}

module.exports = { BrowserMicrophone, BROWSER_MICROPHONE_APPS, YANDEX_BROWSER, registerBrowserHost };
