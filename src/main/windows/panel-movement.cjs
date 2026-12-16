const { spawn } = require('node:child_process');
const { readJsonLines } = require('../../shared/json-lines.cjs');

const DIRECTIONS = new Map([
  ['Up', [0, -1]], ['Down', [0, 1]], ['Left', [-1, 0]], ['Right', [1, 0]],
]);
const ARROW_CODES = new Map([['left', 123], ['right', 124], ['down', 125], ['up', 126]]);
const MODIFIER_FLAGS = new Map(Object.entries({
  command: 256, cmd: 256, commandorcontrol: 256, cmdorctrl: 256, super: 256, meta: 256,
  shift: 512, alt: 2048, option: 2048, control: 4096, ctrl: 4096,
}));
const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift']);
const INITIAL_STEP = 80;
const HELD_STEP = 8;
const REPEAT_DELAY_MS = 200;
const REPEAT_INTERVAL_MS = 16;

function movementHandlers(move) {
  const handlers = {};
  for (const [direction, [x, y]] of DIRECTIONS) {
    handlers['move' + direction] = () => move(x * INITIAL_STEP, y * INITIAL_STEP);
  }
  return handlers;
}

function parseMovementShortcut(accelerator) {
  const parts = (accelerator || '').toLowerCase().split('+');
  const key = ARROW_CODES.get(parts.pop());
  if (key === undefined || !parts.length) return null;

  let modifiers = 0;
  for (const part of parts) {
    const flag = MODIFIER_FLAGS.get(part);
    if (!flag) return null;
    modifiers |= flag;
  }
  return { key, modifiers };
}

// Carbon reports both press and release for the registered chords outside the panel.
function registerNativeShortcuts(launch, helper, bindings, onShortcut, onError) {
  const args = ['--move-shortcuts', JSON.stringify(bindings)];
  const child = launch(helper, args, { stdio: ['pipe', 'pipe', 'ignore'] });
  const startup = Promise.withResolvers();
  const exit = Promise.withResolvers();
  let ready = false;
  let stopping = false;

  function report(error) {
    if (stopping) return;
    if (ready) onError(error);
    else {
      clearTimeout(deadline);
      startup.reject(error);
    }
  }

  const deadline = setTimeout(() => report(new Error('The window movement service failed to start.')), 3000);
  child.stdin.on('error', () => {});
  child.on('error', report);
  child.once('close', () => {
    clearTimeout(deadline);
    if (!ready && !stopping) startup.reject(new Error('Window movement helper exited before registering shortcuts.'));
    stopping = true;
    lines.close();
    exit.resolve();
  });
  const lines = readJsonLines(child.stdout, event => {
    if (stopping) return;
    switch (event.type) {
      case 'ready':
        clearTimeout(deadline);
        ready = true;
        startup.resolve();
        break;
      case 'error':
        report(new Error(event.message));
        break;
      case 'press':
      case 'release':
        if (ready) onShortcut(event);
        break;
    }
  });

  return {
    started: startup.promise,
    closed: exit.promise,
    cancel() {
      if (stopping) return;
      stopping = true;
      clearTimeout(deadline);
      startup.resolve();
      lines.close();
      child.kill();
    },
  };
}

class PanelMovement {
  #bindings = [];
  #held = new Map();
  #repeatTimer = null;
  #registration = null;
  #update = Promise.resolve();
  #revision = 0;

  constructor(options) {
    const { launch = spawn, onError = () => {}, canMove = () => true } = options;
    this.helper = options.helper;
    this.move = options.move;
    this.canMove = canMove;
    this.onError = onError;
    this.launch = launch;
  }

  configure(shortcuts) {
    const bindings = Array.from(DIRECTIONS.keys()).flatMap(direction => {
      const shortcut = parseMovementShortcut(shortcuts['move' + direction]);
      return shortcut ? [{ direction, ...shortcut }] : [];
    });
    return this.#replaceBindings(bindings);
  }

  dispose() {
    return this.#replaceBindings([]);
  }

  #replaceBindings(bindings) {
    const revision = ++this.#revision;
    this.stop();
    this.#bindings = [];
    this.#registration?.cancel();

    // Let Carbon release the previous registrations before starting another helper.
    const update = this.#update.then(async () => {
      await this.#registration?.closed;
      if (revision !== this.#revision || !bindings.length) return;

      const registration = registerNativeShortcuts(this.launch, this.helper, bindings, message => {
        if (message.type === 'press') this.#press(message.direction);
        else this.#release(message.direction);
      }, this.onError);
      this.#registration = registration;
      this.#bindings = bindings;
      void registration.closed.then(() => {
        this.#registration = null;
        this.stop();
      });

      try {
        await registration.started;
      } catch (error) {
        this.#bindings = [];
        registration.cancel();
        await registration.closed;
        throw error;
      }
    });
    this.#update = update.catch(() => {});
    return update;
  }

  handleInput(input) {
    const { key, type, isAutoRepeat } = input;
    if (type === 'keyUp' && MODIFIER_KEYS.has(key)) this.stop();
    const code = ARROW_CODES.get(key.replace(/^Arrow/, '').toLowerCase());
    if (code === undefined) return false;

    let flags = 0;
    for (const name of ['meta', 'shift', 'alt', 'control']) {
      if (input[name]) flags |= MODIFIER_FLAGS.get(name);
    }
    let match;
    for (const binding of this.#bindings) {
      if (binding.key !== code) continue;
      // The released chord can have fewer modifiers than the original keyDown.
      if (type === 'keyUp') this.#release(binding.direction);
      if (flags === binding.modifiers) match ??= binding;
    }
    if (match && type === 'keyDown' && !isAutoRepeat) this.#press(match.direction);
    return Boolean(match);
  }

  #step(direction, distance) {
    const [dx, dy] = DIRECTIONS.get(direction);
    this.move(dx * distance, dy * distance);
  }

  #repeat() {
    if (!this.canMove()) return this.stop();
    const now = Date.now();
    for (const [direction, due] of this.#held) {
      if (due <= now) this.#step(direction, HELD_STEP);
    }
  }

  #press(direction) {
    if (!DIRECTIONS.has(direction) || this.#held.has(direction) || !this.canMove()) return;
    this.#held.set(direction, Date.now() + REPEAT_DELAY_MS);
    this.#step(direction, INITIAL_STEP);
    this.#repeatTimer ??= setInterval(() => this.#repeat(), REPEAT_INTERVAL_MS);
  }

  #release(direction) {
    this.#held.delete(direction);
    if (!this.#held.size) this.stop();
  }

  stop() {
    this.#held.clear();
    clearInterval(this.#repeatTimer);
    this.#repeatTimer = null;
  }
}

module.exports = { PanelMovement, parseMovementShortcut, movementHandlers };
