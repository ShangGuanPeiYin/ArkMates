const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPetMouse, hitsRegion } = require('../src/main/petMouse');
const { createInputRepair } = require('../src/main/petInputWin');

const bounds = { x: 0, y: 996, width: 2560, height: 420 };
const body = [100, 200, 220, 390];
const pill = [110, 150, 210, 180];

test('DIP coordinates, negative monitor origin, zoom and clipped edges', () => {
  const band = { ...bounds, x: -2560 };
  const hit = (x, y) => hitsRegion({ x, y }, band, 1.25, [body]);
  assert.equal(hit(-2435, 1246), true);
  assert.equal(hit(-2285, 1246), false);
  assert.equal(hit(-2435, 1416), false);
  assert.equal(hit(-2436, 1246), false);
});

function setup(t, repairInput) {
  const calls = [];
  const point = { x: 150, y: 1250 };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    getContentBounds: () => bounds,
    webContents: Object.assign(new EventEmitter(), { getZoomFactor: () => 1 }),
    setIgnoreMouseEvents: (...args) => calls.push(args),
  });
  const mouse = createPetMouse(win, { getCursorScreenPoint: () => point }, repairInput);
  t.after(() => win.emit('closed'));
  return { win, mouse, calls, point };
}

test('stationary pointer tracks walking body and disappearing overlay without mousemove', t => {
  const { mouse, calls } = setup(t);
  mouse.update([[300, 200, 420, 390]]);
  mouse.update([body]);
  mouse.update([body, pill]);
  mouse.update([pill]);
  mouse.update([[20, 20, 260, 300]]);
  mouse.update([]);
  assert.deepEqual(calls, [[false], [true], [false], [true]]);
});

test('polling detects entry and empty gaps without forwarded events and stops on close', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { win, mouse, calls, point } = setup(t);
  point.y = 900;
  mouse.update([body, pill]);
  for (const y of [1156, 1186, 1250, 1500]) {
    point.y = y;
    t.mock.timers.tick(40);
  }
  win.emit('closed');
  point.y = 1250;
  t.mock.timers.tick(40);
  assert.deepEqual(calls, [[false], [true], [false], [true]]);
});

test('drag stays interactive outside the band until release or renderer loss', t => {
  const { win, mouse, calls, point } = setup(t);
  mouse.update([body]);
  mouse.setDragging(true);
  point.x = -100;
  mouse.update([]);
  assert.deepEqual(calls, [[false]]);
  mouse.setDragging(false);
  assert.deepEqual(calls, [[false], [true]]);
  mouse.setDragging(true);
  win.webContents.emit('render-process-gone');
  assert.deepEqual(calls, [[false], [true], [false], [true]]);
});

test('a stationary hit rechecks input after occlusion, leaving the pet stops repairs', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let checks = 0;
  const { mouse, calls, point } = setup(t, () => checks++);
  mouse.update([body]);
  assert.equal(checks, 1);
  t.mock.timers.tick(20);
  assert.equal(checks, 2);
  point.x = 0;
  t.mock.timers.tick(100);
  assert.equal(checks, 2);
  assert.deepEqual(calls, [[false], [true]]);
});

test('Windows repairs only the hidden Chromium input child without activating the band', () => {
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(123n);
  let visible = false, child = 42, extra = 0;
  const calls = [];
  const win = {
    getNativeWindowHandle: () => handle, isDestroyed: () => false,
    isVisible: () => true, isMinimized: () => false,
    webContents: { isDestroyed: () => false, isLoadingMainFrame: () => false },
  };
  const repair = createInputRepair(win, {
    find(parent, after, name) {
      assert.equal(parent, 123n);
      assert.equal(name, 'Chrome_RenderWidgetHostHWND');
      return after ? extra : child;
    },
    visible: () => visible,
    show(...args) { calls.push(args); visible = true; },
  });
  repair();
  repair();
  assert.deepEqual(calls, [[42, 4]]);
  visible = false;
  child = 0;
  repair();
  child = 43;
  extra = 44;
  repair();
  extra = 0;
  win.webContents.isLoadingMainFrame = () => true;
  repair();
  win.webContents.isLoadingMainFrame = () => false;
  win.isVisible = () => false;
  repair();
  win.isVisible = () => true;
  assert.deepEqual(calls, [[42, 4]]);
  repair();
  assert.deepEqual(calls, [[42, 4], [43, 4]]);
});
