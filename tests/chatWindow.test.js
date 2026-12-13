const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore } = require('../src/main/configStore');
const { computeChatBounds, createChatWindow } = require('../src/main/chatWindow');

const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
function anchor(x, y) {
  return { workArea, petRect: { left: x - 80, right: x + 80, top: y, bottom: y + 200 } };
}

test('chat centers above operator with a 16px gap, including exact fit', () => {
  assert.deepEqual(computeChatBounds(anchor(960, 800)), { x: 770, y: 304, width: 380, height: 480 });
  assert.equal(computeChatBounds(anchor(960, 508)).y, 12);
});

test('horizontal placement respects both edges and negative monitor origins', () => {
  assert.equal(computeChatBounds(anchor(50, 800)).x, 12);
  assert.equal(computeChatBounds(anchor(1900, 800)).x, 1528);
  const other = anchor(-1280, 400);
  other.workArea = { x: -2560, y: -400, width: 2560, height: 1400 };
  assert.deepEqual(computeChatBounds(other), { x: -1470, y: -96, width: 380, height: 480 });
});

test('high operator docks on the larger side without overlapping, clamped vertically', () => {
  assert.equal(computeChatBounds(anchor(800, 50)).x, 896);
  assert.equal(computeChatBounds(anchor(800, 50)).y, 12);
  assert.equal(computeChatBounds(anchor(1200, 420)).x, 724);
  assert.equal(computeChatBounds(anchor(1200, 420)).y, 140);
});

test('narrow screens use the farthest edge and fit oversized windows', () => {
  const area = { x: -500, y: 20, width: 500, height: 400 };
  const options = { ...anchor(-300, 50), workArea: area };
  assert.deepEqual(computeChatBounds(options), { x: -392, y: 32, width: 380, height: 376 });
  assert.deepEqual(computeChatBounds({ ...options, width: 999 }), { x: -488, y: 32, width: 476, height: 376 });
});

class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, send: event => this.events.push(event),
    });
    this.events = [];
    this.setBounds(options);
  }
  setBounds(rect) { this.rect = rect; }
  getBounds() { return this.rect; }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  isMaximized() { return false; }
  isMinimized() { return false; }
  setMinimumSize(w, h) { this.min = [w, h]; }
  setAlwaysOnTop(...args) { this.pin = args; }
  show() { this.visible = true; }
  focus() { this.focused = true; }
  hide() { this.visible = false; this.emit('hide'); }
  destroy() { this.destroyed = true; this.emit('closed'); }
  async loadFile(file) { assert.equal(path.basename(file), 'chat.html'); }
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-chat-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const configStore = new ConfigStore(file);
  const windows = [], pauses = [];
  let x = 960;
  class Window extends FakeWindow {
    constructor(options) { super(options); windows.push(this); }
  }
  const chat = createChatWindow(Window, {
    configStore, getAnchor: () => anchor(x, 800), setPaused: value => pauses.push(value), resizeDelay: 5,
  });
  return { chat, windows, pauses, move: value => { x = value; }, configStore,
    read: () => new ConfigStore(file).getAll().chatWindow };
}

test('chat preferences normalize invalid sizes and remember pin after restart', t => {
  const { configStore, chat, read, windows } = setup(t);
  configStore.update({ chatWindow: { width: -1, height: 'auto', alwaysOnTop: false } });
  assert.deepEqual(read(), { width: 320, height: 480, alwaysOnTop: false });
  chat.open();
  assert.deepEqual(windows[0].pin, [false]);
  chat.setAlwaysOnTop(true);
  assert.deepEqual(windows[0].pin, [true, 'screen-saver']);
  assert.equal(read().alwaysOnTop, true);
});

test('resizing is debounced and close flushes the last size before reopening', async t => {
  const { chat, windows, read, move } = setup(t);
  chat.open();
  const win = windows[0];
  assert.equal(win.options.transparent, false);
  assert.ok(win.options.focusable && win.options.resizable && win.options.thickFrame);
  assert.ok(win.events.includes('chat:focus-input'));
  win.setBounds({ width: 560, height: 640 });
  win.emit('resize');
  assert.equal(read().width, 380);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(read().height, 640);
  win.setBounds({ width: 500, height: 400 });
  win.emit('resize');
  chat.close();
  assert.equal(read().width, 500);
  move(500);
  chat.toggle();
  assert.equal(windows.length, 1);
  assert.equal(win.rect.x, 250);
  move(600);
  chat.redock();
  assert.equal(win.rect.x, 350);
});

test('native close hides, crash and quit each release the walk pause once', t => {
  const { chat, pauses, windows } = setup(t);
  chat.toggle();
  let prevented = false;
  windows[0].emit('close', { preventDefault() { prevented = true; } });
  assert.ok(prevented && !chat.isVisible());
  chat.close();
  chat.open();
  windows[0].webContents.emit('render-process-gone');
  chat.open();
  chat.quit();
  windows[1].emit('close', { preventDefault: () => assert.fail('quit must destroy') });
  windows[1].destroy();
  assert.deepEqual(pauses, [true, false, true, false, true, false]);
});

test('disabled chat cannot create or reopen a window, even from a stale toggle', t => {
  const { configStore, chat, windows, pauses } = setup(t);
  configStore.update({ ai: { chatEnabled: false } });
  chat.open();
  chat.toggle();
  assert.equal(windows.length, 0);
  configStore.update({ ai: { chatEnabled: true, doubleClickChat: false } });
  chat.toggle();
  assert.ok(chat.isVisible());
  configStore.update({ ai: { chatEnabled: false } });
  chat.close();
  chat.toggle();
  assert.equal(chat.isVisible(), false);
  assert.deepEqual(pauses, [true, false]);
});
