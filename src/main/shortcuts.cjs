const { globalShortcut } = require('electron');
const { DEFAULT_SHORTCUTS, shortcutKey } = require('./preferences.cjs');
const { formatShortcut } = require('../shared/i18n.js');
const { UiError } = require('../shared/errors.cjs');
const { QUICK_REPLY_PROMPTS } = require('../conversation/answer-actions.cjs');
const { parseMovementShortcut, movementHandlers } = require('./windows/panel-movement.cjs');

function createShortcuts(environment, parts) {
  const { linux, macOS, windows } = environment;
  const lifecycleState = parts.lifecycle.state;
  const recordingState = parts.recording.state;
  const settingsState = parts.settings.state;
  const shortcutsState = parts.shortcuts.state;
  const windowsState = parts.windows.state;

  Object.assign(shortcutsState, {
    shortcutRecording: undefined,
    shortcutUpdate: Promise.resolve(),
    backgroundScrollShortcuts: new Set(),
  });

  const shortcutModifiers = [['meta', macOS ? 'Command' : 'Super'], ['control', 'Control'], ['alt', 'Alt'], ['shift', 'Shift']];
  const shortcutKeys = {
    ArrowUp:'Up', ArrowDown:'Down', ArrowLeft:'Left', ArrowRight:'Right',
    Backquote:'`', Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']', Backslash:'\\', Semicolon:';',
    Quote:'"', Comma:',', Period:'.', Slash:'/',
    NumpadAdd:'numadd', NumpadSubtract:'numsub', NumpadMultiply:'nummult', NumpadDivide:'numdiv',
    NumpadDecimal:'numdec', NumpadEnter:'Enter',
    AudioVolumeUp:'VolumeUp', AudioVolumeDown:'VolumeDown', AudioVolumeMute:'VolumeMute',
  };
  const namedShortcutKeys = new Set([
    'Enter', 'Space', 'Tab', 'Escape', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
    'PrintScreen', 'MediaNextTrack', 'MediaPreviousTrack', 'MediaStop', 'MediaPlayPause',
  ]);

  function focusedShortcut(name, key) {
    if (name === 'findChat') return true;
    const [modifier, button, extra] = key.split('+');
    if (extra || modifier !== (macOS ? 'command' : 'control')) return false;
    return (name.startsWith('quickReply') && /^[1-9]$/.test(button))
      || (['scrollUp','scrollDown'].includes(name) && /^(up|down)$/.test(button));
  }

  function syncBackgroundScrollShortcuts() {
    if (!macOS) return;
    const desired = new Map();
    if (!lifecycleState.quitting && !shortcutsState.shortcutRecording && !recordingState.permissionsOnboarding && windowsState.win.isVisible() && !windowsState.win.isFocused()) {
      for (const [name, delta] of [['scrollUp', -240], ['scrollDown', 240]]) {
        const key = shortcutKey(settingsState.preferences.shortcuts[name]);
        if (key === 'command+up') desired.set('Command+Up', delta);
        if (key === 'command+down') desired.set('Command+Down', delta);
      }
    }
    for (const accelerator of shortcutsState.backgroundScrollShortcuts) {
      if (desired.has(accelerator)) continue;
      globalShortcut.unregister(accelerator);
      shortcutsState.backgroundScrollShortcuts.delete(accelerator);
    }
    for (const [accelerator, delta] of desired) {
      if (shortcutsState.backgroundScrollShortcuts.has(accelerator)) continue;
      if (globalShortcut.register(accelerator, () => {
        if (!lifecycleState.quitting && !shortcutsState.shortcutRecording && windowsState.win.isVisible() && !windowsState.win.isFocused()) windowsState.win.webContents.send('scroll', delta);
      })) shortcutsState.backgroundScrollShortcuts.add(accelerator);
    }
  }

  function runPanelShortcut(event, input) {
    if (input.type !== 'keyDown' || input.isComposing) return;
    const key=shortcutKey([input.meta&&'Command',input.alt&&'Alt',input.control&&'Control',input.shift&&'Shift',shortcutBaseKey(input.code) || input.key].filter(Boolean).join('+'));
    if (!key) return;
    const name=Object.keys(settingsState.preferences.shortcuts).find(name=>focusedShortcut(name,key) && shortcutKey(settingsState.preferences.shortcuts[name])===key);
    if (!name) return;
    event.preventDefault();
    if (name === 'findChat') {
      if (!input.isAutoRepeat) windowsState.win.webContents.send('command','find-chat');
    } else if(name.startsWith('quickReply')) {
      if(!input.isAutoRepeat) void parts.actions.action('quick-reply',Number(name.slice('quickReply'.length))-1).catch(e=>parts.presentation.report(e));
    } else windowsState.win.webContents.send('scroll',name==='scrollUp'?-240:240);
  }

  function shortcutBaseKey(code) {
    // Match physical key positions, as the global shortcuts do across layouts.
    if (/^(Key[A-Z]|Digit[0-9])$/.test(code)) return code.slice(-1);
    if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(-1)}`;
    if (namedShortcutKeys.has(code) || /^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
    return Object.hasOwn(shortcutKeys, code) ? shortcutKeys[code] : '';
  }

  function updateShortcutRegistration(update) {
    const pending = shortcutsState.shortcutUpdate.then(update);
    shortcutsState.shortcutUpdate = pending.catch(() => {});
    return pending;
  }

  function startShortcutRecording() {
    finishShortcutRecording();
    const { promise, resolve } = Promise.withResolvers();
    const recording = { resolve, modifierLabel: '' };
    shortcutsState.shortcutRecording = recording;
    void updateShortcutRegistration(async () => {
      if (lifecycleState.quitting || shortcutsState.shortcutRecording !== recording || globalShortcut.isSuspended()) return;
      globalShortcut.setSuspended(true);
      // The native movement helper also registers global hotkeys through Carbon.
      await windowsState.movement?.dispose();
    }).catch(error => {
      if (shortcutsState.shortcutRecording === recording) finishShortcutRecording();
      parts.presentation.report(error, 'Could not record the shortcut. Try again.');
    });
    return promise;
  }

  function finishShortcutRecording() {
    if (!shortcutsState.shortcutRecording) return;
    const recording = shortcutsState.shortcutRecording;
    shortcutsState.shortcutRecording = null;
    clearTimeout(recording.releaseTimer);
    void updateShortcutRegistration(async () => {
      if (lifecycleState.quitting || shortcutsState.shortcutRecording || !globalShortcut.isSuspended()) return;
      globalShortcut.setSuspended(false);
      await windowsState.movement?.configure(settingsState.preferences.shortcuts);
      syncBackgroundScrollShortcuts();
    }).catch(error => parts.presentation.report(error));
    recording.resolve(null);
  }

  function handleShortcutRecording(event, input) {
    const recording = shortcutsState.shortcutRecording;
    if (!recording) return;
    if (input.key === 'Tab' && !input.meta && !input.control && !input.alt && !recording.stroke) {
      finishShortcutRecording();
      return;
    }
    event.preventDefault();
    const physicalKey = shortcutBaseKey(input.code);
    const code = physicalKey ? input.code : input.key;
    if (recording.stroke) {
      const { code: pressed, modifiers } = recording.stroke;
      if (input.type === 'keyUp' && (code === pressed || modifiers.some(([flag]) => !input[flag]))) {
        finishShortcutRecording();
      }
      return;
    }
    if (input.isAutoRepeat || input.isComposing) return;
    const modifiers = shortcutModifiers.filter(([flag]) => input[flag]);
    const modifierLabel = modifiers.map(([, label]) => label).join('+');
    const key = physicalKey || shortcutBaseKey(input.key);
    if (!key && recording.modifierLabel !== modifierLabel) {
      recording.modifierLabel = modifierLabel;
      windowsState.dashboard.webContents.send('shortcut-modifiers', modifierLabel);
    }
    if (!key || input.type !== 'keyDown') return;
    let value = modifierLabel ? `${modifierLabel}+${key}` : key;
    if (!modifiers.length && key === 'Escape') value = null;
    if (!modifiers.length && (key === 'Backspace' || key === 'Delete')) value = '';
    recording.stroke = { code, modifiers };
    recording.resolve(value);
    // Keep the registered action from firing on release. Some consumed keys deliver no keyUp.
    recording.releaseTimer = setTimeout(finishShortcutRecording, 400);
  }

  function shortcutHandlers() {
    const invoke = (name, payload) => () => payload === undefined
      ? parts.actions.action(name) : parts.actions.action(name, payload);
    const send = (channel, value) => () => windowsState.win.webContents.send(channel, value);
    const handlers = {
      focus: invoke('type-question'), listen: invoke('listen'), new: invoke('new'),
      replayAnswer: invoke('replay-answer'), sessionToggle: invoke('toggle-session'),
      visibility: parts.windows.toggleWindow, hideWindows: parts.windows.toggleAllWindows,
      transcribeMode: () => parts.actions.action('preferences', { transcribeMode: !settingsState.preferences.transcribeMode }),
      scrollDown: send('scroll', 240), scrollUp: send('scroll', -240),
      ...movementHandlers((dx, dy) => parts.windows.move(dx, dy)),
    };
    const commands = {
      assist: 'assist', screenshot: 'screen', screenTranscript: 'screen-transcript',
      previousAnswer: 'previous-answer', nextAnswer: 'next-answer',
    };
    for (const [name, command] of Object.entries(commands)) handlers[name] = send('command', command);
    QUICK_REPLY_PROMPTS.forEach((_, index) => {
      handlers['quickReply' + (index + 1)] = invoke('quick-reply', index);
    });
    return handlers;
  }

  async function registerShortcuts(next, startup = false) {
    const handlers = shortcutHandlers();
    const used = new Set();
    for (const accelerator of Object.values(next)) {
      if (!accelerator) continue;
      const key = shortcutKey(accelerator);
      if (used.has(key)) throw new Error('Assign a different key combination to each shortcut.');
      used.add(key);
    }
    globalShortcut.unregisterAll();
    shortcutsState.backgroundScrollShortcuts.clear();
    if(windowsState.movement) {
      try { await windowsState.movement.configure(next); }
      catch(e) { if(!startup) throw e; parts.presentation.report(e, 'Could not register movement shortcuts. Choose another combination.'); }
    }
    for(const [name,accelerator] of Object.entries(next)) {
      if(!accelerator || focusedShortcut(name,shortcutKey(accelerator)) || !handlers[name] || (windowsState.movement && name.startsWith('move') && parseMovementShortcut(accelerator))) continue;
      let registered=false;
      try {
        registered=globalShortcut.register(accelerator,()=>{
          if (!recordingState.permissionsOnboarding || name === 'visibility' || name === 'hideWindows')
            void Promise.resolve().then(handlers[name]).catch(e=>parts.presentation.report(e));
        });
      } catch {}
      if(!registered) {
        const error = new UiError('Shortcut {shortcut} is unavailable. Choose another combination.', { shortcut: formatShortcut(accelerator, { windows, linux }) });
        if(startup) parts.presentation.report(error);
        else { globalShortcut.unregisterAll(); throw error; }
      }
    }
  }

  async function saveShortcuts(next) {
    finishShortcutRecording();
    await updateShortcutRegistration(async () => {
      try { await registerShortcuts(next); }
      catch(e) { await registerShortcuts(settingsState.preferences.shortcuts, true); syncBackgroundScrollShortcuts(); throw e; }
      settingsState.preferences.shortcuts = {...next};
      syncBackgroundScrollShortcuts();
      parts.windows.updateApplicationMenu();
    });
  }

  const actions = {
    'reset-shortcuts': async () => {
      await saveShortcuts(DEFAULT_SHORTCUTS);
      parts.persistence.save();parts.presentation.update();return parts.presentation.snapshot();
    },
  };

  async function initializeShortcuts() {
    try {
      await updateShortcutRegistration(async () => {
        await registerShortcuts(settingsState.preferences.shortcuts, true);
        syncBackgroundScrollShortcuts();
      });
    } catch (error) {
      parts.presentation.report(error);
    }
  }

  function closeShortcuts() {
    finishShortcutRecording();
    globalShortcut.unregisterAll();
  }

  return {
    initializeShortcuts, closeShortcuts,
    syncBackgroundScrollShortcuts, runPanelShortcut, handleShortcutRecording, registerShortcuts, finishShortcutRecording,
    saveShortcuts, updateShortcutRegistration, startShortcutRecording, actions,
  };
}

module.exports = { createShortcuts };
