const { PanelMovement, parseMovementShortcut } = require('../src/main/windows/panel-movement.cjs');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');

class Helper extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();

  constructor(args) {
    super();
    this.bindings = JSON.parse(args[1]);
  }

  send(type, direction) {
    this.stdout.write(JSON.stringify({ type, direction }) + '\n');
  }

  kill() {
    this.killed = true;
    this.emit('close');
  }
}

function fixture(t, delayFirst = false) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const launched = Promise.withResolvers();
  const state = { moves: [], children: [], visible: true };
  const movement = new PanelMovement({
    helper: '/helper',
    canMove: () => state.visible,
    move: (...delta) => state.moves.push(delta),
    launch(_file, args) {
      const child = new Helper(args);
      const n = state.children.push(child);
      launched.resolve(child);
      if (n > 1 || !delayFirst) queueMicrotask(() => child.send('ready'));
      return child;
    },
  });
  t.after(() => movement.dispose());
  return Object.assign(state, { movement, launched: launched.promise });
}

function checkRelease(t, moves, release, step) {
  t.mock.timers.tick(192);
  assert.equal(moves.length, 1);
  t.mock.timers.tick(68);
  assert.ok(moves.length > 1);
  for (const delta of moves.slice(1)) assert.deepEqual(delta, step);
  release();
  const count = moves.length;
  t.mock.timers.tick(100);
  assert.equal(moves.length, count);
}

test('Holding a global movement key starts one repeat loop until key-up', async t => {
  const { movement, moves, children } = fixture(t);
  await movement.configure({ moveLeft: 'Command+Left' });
  const [helper] = children;
  assert.deepEqual(helper.bindings, [{ key: 123, modifiers: 256, direction: 'Left' }]);
  helper.send('press', 'Left');
  helper.send('press', 'Left');
  assert.deepEqual(moves, [[-80, 0]]);
  checkRelease(t, moves, () => helper.send('release', 'Left'), [-8, 0]);
});

test('Releasing Command ends a movement started from focused input', async t => {
  const { movement, moves } = fixture(t);
  await movement.configure({ moveDown: 'Command+Down' });
  const down = { meta: true, key: 'ArrowDown', type: 'keyDown' };
  assert.equal(movement.handleInput(down), true);
  movement.handleInput({ ...down, isAutoRepeat: true });
  assert.deepEqual(moves, [[0, 80]]);
  checkRelease(t, moves, () => movement.handleInput({ key: 'Meta', type: 'keyUp' }), [0, 8]);
});

test('releasing one of two held directions preserves the other repeat timer', async t => {
  const { movement, moves, children } = fixture(t);
  await movement.configure({ moveRight: 'Command+Right', moveUp: 'Command+Up' });
  const [helper] = children;
  helper.send('press', 'Right');
  t.mock.timers.tick(96);
  helper.send('press', 'Up');
  t.mock.timers.tick(128);
  assert.deepEqual(moves.slice(0, 2), [[80, 0], [0, -80]]);
  assert.ok(moves.length > 2);
  for (const step of moves.slice(2)) assert.deepEqual(step, [8, 0]);
  movement.handleInput({ type: 'keyUp', key: 'ArrowRight' });
  const before = moves.length;
  t.mock.timers.tick(128);
  assert.ok(moves.length > before);
  for (const step of moves.slice(before)) assert.deepEqual(step, [0, -8]);
});

test('Movement bindings release on reconfiguration and repeats end on hide or helper exit', async t => {
  const state = fixture(t);
  const { movement, children } = state;
  await movement.configure({ moveRight: 'Command+Right' });
  const [old] = children;
  old.send('press', 'Right');
  await movement.configure({ moveUp: 'Command+Up' });
  assert.ok(old.killed);
  old.send('press', 'Right');
  assert.equal(state.moves.length, 1);
  children[1].send('press', 'Up');
  state.visible = false;
  t.mock.timers.tick(250);
  assert.deepEqual(state.moves, [[80, 0], [0, -80]]);
  children[1].emit('close');
  await movement.dispose();
  assert.equal(children[1].killed, undefined);
  assert.deepEqual(parseMovementShortcut('CmdOrCtrl+Shift+Right'), { modifiers: 768, key: 124 });
  assert.equal(parseMovementShortcut('Command+K'), null);
});

test('updating shortcuts during native startup cancels the helper and only registers the newest bindings', async t => {
  const { movement, launched, children, moves } = fixture(t, true);
  const start = movement.configure({ moveRight: 'Command+Right' });
  const first = await launched;
  await Promise.all([start, movement.configure({ moveLeft: 'Command+Left' }), movement.configure({ moveUp: 'Command+Up' })]);
  assert.equal(children.length, 2);
  assert.equal(first.killed, true);
  assert.deepEqual(children[1].bindings, [{ key: 126, modifiers: 256, direction: 'Up' }]);
  assert.equal(movement.handleInput({ key: 'ArrowRight', meta: true, type: 'keyDown' }), false);
  children[1].send('press', 'Up');
  assert.deepEqual(moves, [[0, -80]]);
});
