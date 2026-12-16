const chrome = globalThis.chrome;
const recorderURL = chrome.runtime.getURL('recorder.html');
let port, connected = false, session, opening;

function stop(id = session) {
  if (!id || id !== session) return;
  session = null;
  void chrome.action.setBadgeText({ text: '' });
  void chrome.runtime.sendMessage({ target: 'recorder', type: 'stop', id }).catch(() => {});
}

async function ready() {
  const { enabled = false } = await chrome.storage.local.get('enabled');
  if (connected) port?.postMessage({ type: 'ready', enabled });
  return enabled;
}

async function start(id) {
  stop();
  session = id;
  try {
    if (!await ready()) throw new Error('Microphone permission is required');
    if (!opening) {
      opening = (async () => {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [recorderURL] });
        if (!contexts.length) await chrome.offscreen.createDocument({
          url: 'recorder.html', reasons: ['USER_MEDIA'], justification: 'Record audio for an active Artёmio transcription session',
        });
      })().finally(() => { opening = null; });
    }
    await opening;
    if (id === session) await chrome.runtime.sendMessage({ target: 'recorder', type: 'start', id });
  } catch {
    if (id === session) { port?.postMessage({ type: 'error', id }); stop(id); }
  }
}

function connect() {
  if (port) return;
  const transport = port = chrome.runtime.connectNative('com.artemio.microphone');
  transport.onMessage.addListener(message => {
    if (message.type === 'connected') { connected = true; void ready(); }
    else if (message.type === 'offline') { connected = false; stop(); }
    else if (message.type === 'start' && connected) void start(message.id);
    else if (message.type === 'stop') stop(message.id);
  });
  transport.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = null;
    connected = false;
    stop();
  });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target !== 'worker' || sender.url !== recorderURL || message.id !== session || !connected) return;
  const { type, id, data } = message;
  if (type === 'started') {
    void chrome.action.setBadgeBackgroundColor({ color: '#b02035' });
    void chrome.action.setBadgeText({ text: 'REC' });
  }
  port?.postMessage({ type, id, data });
  reply(true);
  if (type === 'error') stop(id);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  connect();
  if (reason === 'install') void chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === 'artemio') connect(); });
chrome.storage.onChanged.addListener(changes => {
  if (!changes.enabled) return;
  connect();
  void ready();
});
chrome.action.onClicked.addListener(() => { void chrome.runtime.openOptionsPage(); });
void chrome.alarms.create('artemio', { periodInMinutes: 0.5 });
connect();
