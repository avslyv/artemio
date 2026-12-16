const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const mainFile = require.resolve('../..');
const requireFromMain = createRequire(mainFile);
const mainDir = path.dirname(mainFile);

function harness({ fileSystem = {}, execFile, BrowserWindow, menu, dataDir = '/tmp/artemio-workflow-tests', platform = 'darwin', env = {}, now } = {}){
 const calls=[],events=[],ipc=new Map(),shortcuts=new Map(),appEvents=new Map();let captures=0, profiles=[], claudeProfiles=[];
 const bitmap = Buffer.from('PNG');
 const image = {
   getSize: () => ({ height: 1080, width: 1920 }),
   isEmpty: () => false,
   toPNG: () => Buffer.from(bitmap),
   toDataURL: () => 'data:image/png;base64,' + bitmap.toString('base64'),
   resize() { return this; },
 };
 const electron = {
   app: {
     commandLine: { appendSwitch() {} }, setPath() {}, setName() {},
     on(name, callback) { return appEvents.set(name, callback); },
     whenReady: () => new Promise(() => {}),
     getPath: () => dataDir, requestSingleInstanceLock: () => true,
   },
   systemPreferences: { getMediaAccessStatus: () => 'granted' },
   ipcMain: { handle: (key, fn) => ipc.set(key, fn) },
   globalShortcut: {
     register(key, fn) {
       shortcuts.set(key, fn);
       return true;
     },
     unregisterAll: () => shortcuts.clear(),
   },
   nativeTheme: { themeSource: 'system' }, Menu: menu, BrowserWindow,
   shell: {}, dialog: {}, nativeImage: { createFromBuffer: () => image },
   screen: {
     getDisplayMatching() {
       const size = { width: 2000, height: 1000 };
       return { id: 1, size, workArea: { x: 0, y: 0, ...size } };
     },
   },
   desktopCapturer: {
     async getSources() {
       captures++;
       return [{ thumbnail: image, display_id: '1' }];
     },
   },
 };
 const codex = Object.assign(new EventEmitter(), {
   async ask(request) { calls.push(request); },
   contextBudget: () => ({}),
 });
 const audio = Object.assign(new EventEmitter(), {
   async drain() {}, async flush() {}, async stop() {}, pending: new Map(),
 });
 const width = 690;
 const win = {
   getMinimumSize() { return [width, this.minHeight]; },
   setMinimumSize(_, height) { this.minHeight = height; },
   getContentSize() { return [width, this.height]; },
   getBounds() { return { x: 0, y: 0, width, height: this.height }; },
   setSize(_, height) { this.height = height; },
   setBounds({ height }) { this.height = height; },
   webContents: { send: (...args) => events.push(args) },
   isVisible: () => true, isFocused: () => true, isDestroyed: () => false,
   focus() {}, hide() {}, show() {}, setContentProtection() {},
 };
 const ignoreWrite = async () => {};
 const disk = { stat: fs.promises.stat, writeFile: ignoreWrite, rm: ignoreWrite, rename: ignoreWrite, ...fileSystem };
 const modules = new Map([
   ['electron', electron],
   ['node:fs/promises', disk],
   ['../providers/codex/profiles.cjs', { ...requireFromMain('../providers/codex/profiles.cjs'), discoverCodexProfiles: async () => profiles }],
   ['../providers/claude/profiles.cjs', { ...requireFromMain('../providers/claude/profiles.cjs'), discoverClaudeProfiles: async () => claudeProfiles }],
 ]);
 if (execFile) modules.set('node:child_process', { execFile });
 if (now) modules.set('node:perf_hooks', { performance: { now } });
 const runtime = { platform, env, argv: [], resourcesPath: '', execPath: process.execPath };
 const preferencesFile = requireFromMain.resolve('./preferences.cjs');
 const preferencesModule = { exports: {} };
 vm.compileFunction(fs.readFileSync(preferencesFile, 'utf8'), ['require', 'module', 'process'], { filename: preferencesFile })(
   createRequire(preferencesFile), preferencesModule, runtime,
 );
 modules.set('./preferences.cjs', preferencesModule.exports);
 const context = vm.createContext({
   console, Buffer, clearTimeout, AbortController, AbortSignal,
   process: runtime,
   setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)),
   path, fakeWin: win,
   WindowPrivacy: requireFromMain('./windows/privacy.cjs').WindowPrivacy,
   SemanticIndex: requireFromMain('../knowledge/semantic-index.cjs').SemanticIndex,
   ...electron,
   ...preferencesModule.exports,
   ...requireFromMain('../conversation/prompts.cjs'),
 });
 const applicationFile = requireFromMain.resolve('./application.cjs');
 const applicationModules = new Set([
   applicationFile,
   path.join(mainDir, 'windows', 'panel-layout.cjs'),
   ...['environment', 'presentation', 'persistence', 'settings', 'materials', 'provider-connections', 'provider-profiles', 'provider-chats', 'provider-models', 'provider-desktop', 'sessions',
     'window-manager', 'window-menus', 'attachments', 'answers', 'answer-followups', 'recording', 'shortcuts', 'transfer', 'transfer-format', 'actions', 'ipc', 'lifecycle'].map(name => path.join(mainDir, name + '.cjs')),
 ]);
 const loaded = new Map();
 function load(filename) {
   if (loaded.has(filename)) return loaded.get(filename).exports;
   const module = { exports: {} };
   loaded.set(filename, module);
   const originalRequire = createRequire(filename);
   const scopedRequire = name => {
     if (modules.has(name)) return modules.get(name);
     if (name.startsWith('./')) {
       const resolved = originalRequire.resolve(name);
       if (applicationModules.has(resolved)) return load(resolved);
     }
     return originalRequire(name);
   };
   vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module', '__dirname'], {
     filename, parsingContext: context,
   })(scopedRequire, module, path.dirname(filename));
   return module.exports;
 }
 const application = load(applicationFile).createApplication();
 application.lifecycle.start();
 Object.assign(context, application.environment);
 // Existing workflow scenarios can inspect a domain through the same instance the IPC handlers use.
 for (const [name, part] of Object.entries(application)) {
   if (name === 'environment') continue;
   for (const target of [part.state, part].filter(Boolean)) {
     for (const key of Object.keys(target).filter(key => key !== 'state' && key !== 'actions')) {
       Object.defineProperty(context, key, {
         configurable: true, get: () => target[key], set: value => { target[key] = value; },
       });
     }
   }
 }
 const model = {
   model: 'fixture',
   inputModalities: ['text', 'image'],
   supportedReasoningEfforts: ['low', 'high'].map(reasoningEffort => ({ reasoningEffort })),
 };
 Object.assign(application.providers.state, { codex, connected: true, selectedModel: model.model, models: [model] });
 application.recording.state.audio = audio;
 application.windows.state.win = win;
 application.sessions.newSession();
 Object.assign(win, application.panelLayout.initialSize());
 application.lifecycle.bindEvents();
 function run(source) {
   return vm.runInContext(source, context);
 }
 // Renderers receive a separate copy of the snapshot across IPC.
 const snapshot = () => JSON.parse(run('JSON.stringify(snapshot())'));
 return {
   run, snapshot, calls, events, ipc, codex, audio, electron, shortcuts, appEvents,
   captures: () => captures,
   setProfiles(value) { profiles = value; },
   setClaudeProfiles(value) { claudeProfiles = value; },
 };
}

module.exports=harness;
