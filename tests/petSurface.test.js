const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { PetManager } = require('../src/main/petManager');
const { registerSurfaceIpc } = require('../src/main/surfaceIpc');

class Window extends EventEmitter {
  constructor({ x, y, width, height }) {
    super();
    this.bounds = { x, y, width, height };
    this.visible = false;
    this.sent = [];
    this.webContents = Object.assign(new EventEmitter(), {
      send: (...args) => this.sent.push(args),
      isDestroyed: () => this.dead,
      getZoomFactor: () => 1,
    });
  }
  loadFile() {}
  removeMenu() {}
  setHiddenInMissionControl() {}
  setAlwaysOnTop() {}
  setIgnoreMouseEvents(flag) {
    this.passThrough = flag;
  }
  showInactive() {
    this.visible = true;
  }
  hide() {
    this.visible = false;
  }
  isFocusable() {
    return false;
  }
  isVisible() {
    return this.visible;
  }
  isDestroyed() {
    return !!this.dead;
  }
  getContentBounds() {
    return this.bounds;
  }
  setBounds(rect) {
    this.bounds = rect;
  }
  destroy() {
    this.dead = true;
    this.emit('closed');
  }
  ready() {
    this.webContents.emit('did-finish-load');
    this.emit('ready-to-show');
  }
}

test('unexpected renderer loss remounts one surface, preserving members and bounding retries', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, a, b } = setup(t);
  manager.togglePetVisible('b');
  const initial = a.petWindow;
  const crash = win => win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  crash(initial);
  t.mock.timers.tick(999);
  assert.equal(a.petWindow, initial);
  t.mock.timers.tick(1);
  const fresh = a.petWindow;
  assert.ok(initial.dead);
  assert.notEqual(fresh, initial);
  assert.deepEqual(fresh.bounds, initial.bounds);
  assert.equal(fresh, b.petWindow);
  fresh.ready();
  assert.ok(a.layer.isVisible());
  assert.equal(b.layer.isVisible(), false);
  crash(initial);
  t.mock.timers.tick(1000);
  assert.equal(a.petWindow, fresh);
  crash(fresh);
  t.mock.timers.tick(1000);
  const last = a.petWindow;
  assert.notEqual(last, fresh);
  last.ready();
  crash(last);
  t.mock.timers.tick(30000);
  assert.equal(a.petWindow, last);
});

test('WebGL recovery waits for native restoration and ignores stale windows and suspension', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, a } = setup(t);
  const win = a.petWindow;
  const signal = lost => win.webContents.emit('ipc-message', {}, 'surface:context-lost', lost);
  signal(true);
  t.mock.timers.tick(9000);
  signal(false);
  t.mock.timers.tick(2000);
  assert.equal(a.petWindow, win);
  signal(true);
  t.mock.timers.tick(10000);
  assert.notEqual(a.petWindow, win);
  a.petWindow.ready();
  signal(true);
  const fresh = a.petWindow;
  t.mock.timers.tick(10000);
  assert.equal(a.petWindow, fresh);
  fresh.webContents.emit('ipc-message', {}, 'surface:context-lost', true);
  manager.setSuspended(true);
  t.mock.timers.tick(10000);
  assert.equal(a.petWindow, null);
});

test('clean exit, hidden members and destruction never force a window open', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, a } = setup(t);
  const win = a.petWindow;
  win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit' });
  t.mock.timers.tick(2000);
  assert.equal(a.petWindow, win);
  manager.togglePetVisible('a');
  manager.togglePetVisible('b');
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  t.mock.timers.tick(2000);
  assert.equal(a.petWindow, win);
  assert.equal(win.isVisible(), false);
  manager.togglePetVisible('a');
  t.mock.timers.tick(1000);
  assert.notEqual(a.petWindow, win);
  const fresh = a.petWindow;
  fresh.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  manager.destroyAll();
  t.mock.timers.tick(2000);
  assert.ok(fresh.dead);
  assert.equal(a.petWindow, fresh);
});

test('failed window construction leaves safe member access and uses the remaining recovery attempt', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let count = 0;
  class FlakyWindow extends Window {
    constructor(options) {
      if (++count === 2) throw Error('test construction failure');
      super(options);
    }
  }
  const { a } = setup(t, 1, false, FlakyWindow);
  a.petWindow.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  t.mock.timers.tick(1000);
  assert.equal(a.petWindow, null);
  assert.equal(a.layer.isVisible(), false);
  assert.deepEqual(a.layer.getContentBounds(), a.layer.bounds);
  assert.equal(a.layer.webContents.getZoomFactor(), 1);
  t.mock.timers.tick(1000);
  assert.equal(count, 3);
  a.petWindow.ready();
  assert.ok(a.layer.isVisible());
});

test('loadFile rejections after navigation share the bounded renderer restart budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let loads = 0;
  class FailedPage extends Window {
    async loadFile() {
      this.webContents.emit('did-start-loading');
      if (++loads > 1) throw Error('test navigation failure');
    }
  }
  const { a } = setup(t, 1, false, FailedPage);
  a.petWindow.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1000);
    await Promise.resolve();
  }
  assert.equal(loads, 3);
});

test('shortcut and fullscreen hiding preserve each other and individual visibility', t => {
  const { manager, a, b } = setup(t);
  manager.togglePetVisible('b');
  manager.setSuspended(true, 'shortcut');
  manager.setSuspended(true);
  manager.setSuspended(false);
  assert.equal(a.petWindow, null);
  manager.setSuspended(false, 'shortcut');
  a.petWindow.ready();
  assert.equal(a.layer.isVisible(), true);
  assert.equal(b.layer.isVisible(), false);
  manager.setSuspended(true);
  manager.setSuspended(true, 'shortcut');
  manager.showAll();
  assert.equal(manager.shortcutHidden, false);
  assert.equal(a.petWindow, null);
  manager.setSuspended(false);
  a.petWindow.ready();
  assert.equal(b.layer.isVisible(), true);
});

function setup(t, displays = 1, suspended = false, BrowserWindow = Window) {
  const primary = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1400, height: 1040 },
    workArea: { x: 0, y: 0, width: 1400, height: 1000 },
  };
  const other = {
    id: 2,
    bounds: { x: -1100, y: 0, width: 1100, height: 840 },
    workArea: { x: -1100, y: 0, width: 1100, height: 800 },
  };
  const screen = {
    getAllDisplays: () => (displays === 1 ? [primary] : [primary, other]),
    getDisplayNearestPoint: p => (displays !== 1 && p.x < 0 ? other : primary),
    getPrimaryDisplay: () => primary,
    getCursorScreenPoint: () => ({ x: 400, y: 650 }),
  };
  const configStore = Object.create(ConfigStore.prototype);
  configStore.data = normalizeConfig({
    pets: ['a', 'b'].map((id, i) => ({
      id,
      operatorId: 'model' + i,
      windowX: 200,
      windowY: 300 + i * 100,
      walk: { enabled: false, snapToGround: false },
    })),
    activePetId: 'a',
  });
  configStore.update = function (patch) {
    this.data = normalizeConfig({ ...this.data, ...patch });
    return this.getAll();
  };
  const manager = new PetManager({
    BrowserWindow,
    screen,
    configStore,
    settings: () => null,
    context: { record() {} },
  });
  t.after(() => manager.destroyAll());
  if (Array.isArray(suspended)) manager.setAutoHide(false, suspended);
  else if (suspended) manager.setSuspended(true);
  manager.initFromConfig();
  const [a, b] = manager.instances.values();
  for (const w of new Set([a.petWindow, b.petWindow])) w?.ready();
  return {
    manager,
    a,
    b,
    win: a.petWindow,
    connect: () => {
      displays = 2;
      manager.handleDisplayChange();
    },
  };
}

test('two heights share a surface while keeping local hits, anchors, and exclusive drag', t => {
  const { manager, a, b, win } = setup(t);
  assert.equal(a.petWindow, b.petWindow);
  assert.deepEqual(win.bounds, { x: 0, y: 0, width: 1400, height: 1040 });
  const rect = [345, 205, 470, 305];
  a.hit([rect], [], rect);
  assert.equal(win.passThrough, true);
  b.hit([rect], [], rect);
  assert.equal(win.passThrough, false);
  assert.equal(b.getChatAnchor().petRect.top, 605);
  a.pause('drag', true);
  b.hit([], [], null);
  assert.equal(win.passThrough, false);
  a.pause('drag', false);
  assert.equal(win.passThrough, true);
  b.hit([rect], [], rect);
  manager.togglePetVisible('b');
  assert.equal(win.isVisible(), true);
  assert.equal(win.passThrough, true);
  assert.equal(win.bounds.height, 1040);
  assert.equal(b.walkController.timer, null);
  manager.togglePetVisible('a');
  assert.equal(win.isVisible(), false);
  manager.showAll();
  assert.ok(b.walkController.timer);
  assert.equal(win.isVisible(), true);
  b.hit([rect], [], rect);
  assert.equal(win.passThrough, false);
  manager.removePet('b');
  assert.equal(win.passThrough, true);
  assert.ok(!win.dead && !b.walkController.timer);
});

test('route only live ids belonging to the sending window; ignore stale and foreign messages', async t => {
  const { manager, a, b, win } = setup(t);
  const channels = {};
  const ipc = { handle: (key, fn) => (channels[key] = fn), on: (key, fn) => (channels[key] = fn) };
  const calls = [];
  registerSurfaceIpc(ipc, manager, {
    chat: id => calls.push(id),
    menu: pet => calls.push(pet.id),
    settings: id => calls.push(id),
  });
  const send = channels['surface:command'],
    boot = channels['surface:boot'];
  const event = { sender: win.webContents };
  assert.equal(boot(event, 'b').config.operatorId, 'model1');
  assert.equal(boot({ sender: {} }, 'b'), null);
  send({ sender: {} }, 'b', 'chat');
  send(event, undefined, 'chat');
  send(event, 'a', 'chat');
  send(event, 'b', 'menu');
  send(event, 'b', 'settings');
  const prev = a.coordinates();
  send(event, 'b', 'move', 100, 50);
  assert.equal(b.coordinates().x, 300);
  assert.deepEqual(a.coordinates(), prev);
  manager.removePet('b');
  send(event, 'b', 'chat');
  assert.deepEqual(calls, ['a', 'b', 'b']);
  assert.equal(boot(event, 'b'), null);
});

test('hide during drag releases pause and ignores delayed input for an invisible sibling', t => {
  const { manager, b, win } = setup(t);
  const ipc = {
    on(_, listener) {
      this.command = listener;
    },
    handle() {},
  };
  registerSurfaceIpc(ipc, manager, {});
  const send = (...args) => ipc.command({ sender: win.webContents }, b.id, ...args);
  send('pause', 'drag', true);
  send('move', 42, 12);
  const dropped = b.coordinates();
  manager.togglePetVisible(b.id);
  assert.equal(win.passThrough, true);
  assert.equal(b.walkController.pauseReasons.has('drag'), false);
  send('pause', 'drag', true);
  send('move', 90, 50);
  assert.deepEqual(b.coordinates(), dropped);
  manager.showAll();
  assert.equal(b.walkController.isPaused(), false);
  assert.equal(win.passThrough, true);
});

test('renderer navigation clears renderer-owned pauses but preserves chat', t => {
  const { a, b, win } = setup(t);
  a.pause('chat', true);
  a.pause('alert', true);
  b.pause('interact', true);
  b.pause('drag', true);
  b.move(25, 10);
  win.webContents.emit('did-start-loading');
  assert.deepEqual([...a.walkController.pauseReasons], ['chat']);
  assert.equal(b.walkController.isPaused(), false);
  assert.equal(win.passThrough, true);
});

test('connecting a second display keeps live overlays until a pet crosses a seam', t => {
  const { manager, a, b, win, connect } = setup(t);
  a.pause('chat', true);
  b.pause('drag', true);
  connect();
  assert.equal(manager.instances.get('a'), a);
  assert.equal(manager.instances.get('b'), b);
  assert.equal(win.passThrough, false);
  assert.equal(b.coordinates().y, 400);
  b.move(-700, 0);
  const newA = manager.instances.get('a');
  assert.equal(manager.active, newA);
  assert.equal(manager.instances.get('b'), b);
  assert.equal(b.petWindow, win);
  assert.equal(b.petWindow.bounds.x, -1100);
  assert.equal(newA.petWindow.bounds.x, 0);
  assert.notEqual(newA.petWindow, win);
  assert.equal(newA.walkController.pauseReasons.has('chat'), true);
  assert.equal(manager.getByWebContents(win.webContents, 'a'), undefined);
  assert.equal(win.passThrough, false);
  b.save();
  assert.equal(win.passThrough, true);
});

test('a switched primary display does not move the shared surface away from its members', t => {
  const { manager, b, win, connect } = setup(t);
  connect();
  const secondary = manager.screen.getAllDisplays()[1];
  manager.screen.getPrimaryDisplay = () => secondary;
  manager.handleDisplayChange();
  b.move(10, 20);
  assert.equal(manager.instances.get('b'), b);
  assert.deepEqual(win.bounds, { x: 0, y: 0, width: 1400, height: 1040 });
  assert.equal(b.coordinates().y, 420);
});

test('hotplug during a vertical drag with ground snapping defers landing until drop', t => {
  const { manager, b, connect, win } = setup(t);
  manager.updatePet('b', { walk: { enabled: true, snapToGround: true } });
  b.pause('drag', true);
  b.move(30, -180);
  const held = b.coordinates();
  connect();
  assert.deepEqual(b.coordinates(), held);
  assert.equal(manager.instances.get('b'), b);
  assert.equal(win.passThrough, false);
  b.move(-10, 10);
  assert.equal(b.coordinates().y, held.y + 10);
  b.save();
  assert.equal(b.walkController.mode, 'falling');
  assert.equal(win.passThrough, true);
});

test('new actors use their own window after a live monitor connection', t => {
  const { manager, a, b, win, connect } = setup(t);
  connect();
  manager.addPet();
  assert.notEqual(manager.active.petWindow, win);
  assert.equal(a.petWindow, b.petWindow);
});

test('a display layout that separates an existing group preserves the dragging window', t => {
  const { manager, a, b, win, connect } = setup(t);
  b.pause('drag', true);
  const [original] = manager.screen.getAllDisplays();
  const lower = {
    workArea: { x: 0, y: 700, width: 1400, height: 500 },
    bounds: { x: 0, y: 700, width: 1400, height: 540 },
  };
  manager.screen.getDisplayNearestPoint = p => (p.y >= 700 ? lower : original);
  connect();
  assert.notEqual(manager.instances.get('a'), a);
  assert.equal(manager.instances.get('b'), b);
  assert.equal(b.petWindow, win);
  assert.equal(win.passThrough, false);
  assert.equal(b.coordinates().area.y, 700);
});

test('one cursor read per batch, including when another member has just been removed', t => {
  const { manager, a, b, win } = setup(t);
  const channels = {};
  const ipc = { handle() {}, on: (key, fn) => (channels[key] = fn) };
  registerSurfaceIpc(ipc, manager, {});
  let reads = 0;
  manager.screen.getCursorScreenPoint = () => {
    reads++;
    return { x: 400, y: 650 };
  };
  const rect = [345, 205, 470, 305];
  const send = channels['surface:regions'];
  const event = { sender: win.webContents };
  const rows = [a, b].map(pet => [pet.id, [rect], [], rect]);
  send({ sender: {} }, rows);
  send(event, [[null], 1]);
  assert.equal(reads, 0);
  send(event, rows);
  assert.equal(reads, 1);
  assert.equal(win.passThrough, false);
  assert.equal(a.getChatAnchor().petRect.top, 505);
  assert.equal(b.getChatAnchor().petRect.top, 605);
  manager.removePet('b');
  const moved = [345, 320, 470, 360];
  send(event, [['a', [moved], [], moved], rows[1]]);
  assert.equal(win.passThrough, false);
  assert.equal(a.getChatAnchor().petRect.top, 620);
  assert.equal(b.layer.isDestroyed(), true);
});

test('a surface samples native geometry once per batch and rereads it for immediate input', t => {
  const { a, b, win } = setup(t);
  const rect = [345, 205, 470, 305];
  const bounds = t.mock.method(win, 'getContentBounds');
  const zoom = t.mock.method(win.webContents, 'getZoomFactor');
  for (let i = 1; i <= 3; i++) {
    const sample = () => ({ x: 400, y: 650 });
    a.hit([rect], [], rect, sample);
    b.hit([rect], [], rect, sample);
    assert.equal(bounds.mock.callCount(), i);
    assert.equal(zoom.mock.callCount(), i);
    assert.equal(win.passThrough, false);
  }
  win.bounds.x += 500;
  b.hit([rect], [], rect);
  assert.equal(bounds.mock.callCount(), 4);
  assert.equal(zoom.mock.callCount(), 4);
  assert.equal(win.passThrough, true);
});

test('already connected screens always use independent native windows', t => {
  const { a, b } = setup(t, 2);
  assert.notEqual(a.petWindow, b.petWindow);
});

for (const displays of [1, 2]) {
  test(`fullscreen restores a walk started before renderer readiness on ${displays} display(s)`, t => {
    const { manager, a, b } = setup(t, displays);
    manager.updatePet(a.id, { walk: { enabled: true, snapToGround: false, speedMultiplier: 1.5 } });
    manager.setSuspended(true);
    manager.setSuspended(false);
    const win = a.petWindow;
    const walkEvents = id => win.sent.filter(e => e[1] === id && e[2] === 'walk:state').map(e => e[3]);
    const controller = a.walkController;
    controller.idleRemainingSec = 0;
    controller.step(0.01);
    assert.equal(controller.mode, 'walking');
    assert.deepEqual(walkEvents(a.id), []);
    win.ready();
    controller.step(0.01);
    assert.deepEqual(walkEvents(a.id), [
      { moving: true, facing: controller.facing, animTimeScale: 0 },
      { moving: true, facing: controller.facing, animTimeScale: controller._kinematics().animTimeScale },
    ]);
    assert.ok(!walkEvents(b.id).some(state => state.moving));
    manager.setSuspended(true);
    manager.setSuspended(false);
    a.petWindow.ready();
    assert.ok(!a.petWindow.sent.some(e => e[2] === 'walk:state' && e[3].moving));
  });

  test(`fullscreen unloads renderers and resumes visible pets on ${displays} display(s)`, t => {
    const { manager, a, b, win } = setup(t, displays);
    const second = b.petWindow;
    manager.togglePetVisible('b');
    a.move(75, 10);
    a.pause('alert', true);
    a.walkController.setPauseReason('chat', true);
    const pos = a.coordinates();
    manager.setSuspended(true);
    manager.setSuspended(true);
    assert.ok(win.dead && second.dead);
    assert.equal(a.petWindow, null);
    assert.equal(a.walkController.timer, null);
    assert.equal(manager.getByWebContents(win.webContents, a.id), undefined);
    assert.deepEqual(manager.store.data.pets.map(p => p.visible), [true, false]);
    assert.equal(manager.pet(a.id).windowX, pos.x);
    manager.monitorStatus({ state: 'approval', activeTools: ['Kimi Code'], approvalTools: ['kimi'] });
    manager.updatePet('a', { operatorId: 'new' });
    manager.setSuspended(false);
    const restored = a.petWindow;
    manager.setSuspended(false);
    assert.equal(a.petWindow, restored);
    assert.notEqual(restored, win);
    assert.equal(restored === b.petWindow, displays === 1);
    for (const w of new Set([restored, b.petWindow])) w.ready();
    win.webContents.emit('render-process-gone');
    assert.equal(manager.getByWebContents(win.webContents), undefined);
    assert.equal(manager.getByWebContents(restored.webContents, a.id), a);
    assert.deepEqual(a.coordinates(), pos);
    assert.ok(a.walkController.timer);
    assert.deepEqual([...a.walkController.pauseReasons], ['chat']);
    assert.equal(b.walkController.timer, null);
    assert.equal(b.layer.visible, false);
    assert.ok(restored.isVisible());
    const status = restored.sent.find(e => e[1] === a.id && e[2] === 'monitor:status')[3];
    assert.equal(status.state, 'idle');
    assert.deepEqual(status.approvalTools, ['kimi']);
    assert.equal(restored.listenerCount('query-session-end'), 1);
  });
}

test('starting fullscreen defers even the first window and respects changes while unloaded', t => {
  const { manager, a, b, connect } = setup(t, 1, true);
  assert.ok(!a.petWindow && !b.petWindow && !a.walkController.timer);
  manager.togglePetVisible(a.id);
  manager.removePet(b.id);
  connect();
  manager.addPet();
  const added = manager.active;
  assert.ok(!added.petWindow && !added.walkController.timer);
  manager.setSuspended(false);
  a.petWindow.ready();
  added.petWindow.ready();
  assert.equal(a.petWindow.isVisible(), false);
  assert.equal(added.petWindow.isVisible(), true);
  assert.equal(manager.instances.size, 2);
});

test('only the covered display unloads, even when a global shortcut is toggled', t => {
  const { manager, a, b, win } = setup(t, 2);
  b.move(-700, 0);
  b.save();
  const previous = b.petWindow;
  const pos = b.coordinates();
  manager.setAutoHide(false, [2]);
  assert.equal(manager.suspended, false);
  assert.equal(a.petWindow, win);
  assert.ok(a.walkController.timer);
  assert.ok(previous.dead);
  assert.equal(b.petWindow, null);
  assert.equal(b.walkController.timer, null);
  assert.equal(manager.getByWebContents(previous.webContents, b.id), undefined);
  manager.setSuspended(true, 'shortcut');
  assert.equal(manager.suspended, true);
  assert.equal(a.petWindow, null);
  manager.setSuspended(false, 'shortcut');
  a.petWindow.ready();
  assert.ok(a.petWindow.isVisible());
  assert.equal(b.petWindow, null);
  manager.togglePetVisible(b.id);
  manager.setAutoHide(false, []);
  b.petWindow.ready();
  assert.equal(b.petWindow.isVisible(), false);
  assert.deepEqual(b.coordinates(), pos);
  assert.equal(b.walkController.timer, null);
});

test('crossing into a covered monitor ends the drag and preserves the new position', t => {
  const { manager, a, b, win } = setup(t, 2, [2]);
  b.pause('drag', true);
  b.move(-700, 0);
  assert.equal(a.petWindow, win);
  assert.equal(b.petWindow, null);
  assert.equal(b.walkController.pauseReasons.has('drag'), false);
  assert.equal(manager.pet(b.id).windowX, b.coordinates().x);
  manager.setAutoHide(false, []);
  b.petWindow.ready();
  assert.equal(b.petWindow.bounds.x, -1100);
  assert.ok(b.walkController.timer);
});

test('alerts move to a visible pet when the usual speaker is on a covered monitor', t => {
  const { manager, a, b } = setup(t, 2);
  a.move(-700, 0);
  a.save();
  const speakers = [];
  for (const pet of [a, b]) {
    pet.send = (channel, event) => {
      if (channel === 'monitor:status' && event.speaker) speakers.push(pet.id);
    };
  }
  const notify = () => manager.monitorStatus({ state: 'approval', approvalTools: ['codex'] });
  notify();
  manager.setAutoHide(false, [2]);
  notify();
  manager.setAutoHide(true, []);
  notify();
  manager.setAutoHide(false, []);
  a.petWindow.ready();
  b.petWindow.ready();
  notify();
  assert.deepEqual(speakers, ['a', 'b', 'a']);
});

test('startup defers windows on covered monitors without blocking actors added elsewhere', t => {
  const { manager, a, b } = setup(t, 2, [1]);
  assert.equal(manager.suspended, true);
  assert.ok(!a.petWindow && !b.petWindow && !a.walkController.timer);
  manager.addPet({ windowX: -700, windowY: 300 });
  const added = manager.active;
  added.petWindow.ready();
  assert.equal(manager.suspended, false);
  assert.ok(added.petWindow.isVisible());
  manager.removePet(added.id);
  assert.equal(manager.suspended, true);
  manager.setAutoHide(false, []);
  assert.ok(a.petWindow && b.petWindow);
});

test('menu trip targets its sender and temporary positions never replace a locked home', t => {
  const { manager, a, b, win } = setup(t);
  manager.updatePet('b', { lockPosition: true });
  const channels = {};
  registerSurfaceIpc({ handle() {}, on(key, fn) { channels[key] = fn; } }, manager, {});
  const run = start => channels['surface:command']({ sender: win.webContents }, 'b', 'manual-walk', start);
  const home = b.coordinates().x;
  run(true);
  b.walkController.step(.15);
  assert.notEqual(b.coordinates().x, home);
  assert.equal(a.walkController.trip, null);
  manager.savePositions();
  assert.equal(manager.pet('b').windowX, home);
  b.pause('rest', true);
  run(false);
  manager.savePositions();
  assert.equal(manager.pet('b').windowX, home);
  b.pause('rest', false);
  for (let i = 0; i < 100; i++) b.walkController.step(.05);
  assert.equal(b.coordinates().x, home);
});

test('a detached display invalidates a locked trip and its old return point', t => {
  const { manager, b } = setup(t);
  manager.updatePet('b', { lockPosition: true });
  b.walkController.requestManualWalk(true);
  b.walkController.step(.2);
  const display = { workArea: { x: -1100, y: 0, width: 1100, height: 800 } };
  display.bounds = display.workArea;
  manager.screen.getDisplayNearestPoint = () => display;
  b.handleDisplayChange();
  assert.equal(b.walkController.trip, null);
  for (let i = 0; i < 100; i++) b.walkController.step(.1);
  assert.ok(b.coordinates().x + 180 <= 0);
  assert.equal(b.walkController.lockPosition, true);
});
