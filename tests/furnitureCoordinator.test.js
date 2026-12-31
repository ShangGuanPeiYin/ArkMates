const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { PetManager } = require('../src/main/petManager');
const { registerSurfaceIpc } = require('../src/main/surfaceIpc');
const catalog = require('../src/main/furnitureCatalog.json');
const { profile } = require('../src/furniture');

const chair = 'furni_s1_comchair_01', bed = 'furni_s1_bed_01', sofa = 'furni_s1_sofa_01';
const place = (id, x = 0.5, extra = {}) => ({ key: id, id, x, ...extra });
const pet = (id, windowX, extra = {}) => ({ id, windowX, windowY: 504, ...extra });

class Window extends EventEmitter {
  constructor({ x, y, width, height }) {
    super();
    this.bounds = { x, y, width, height };
    this.messages = [];
    this.webContents = Object.assign(new EventEmitter(), {
      send: (...args) => this.messages.push(args),
      isDestroyed: () => !!this.dead, getZoomFactor: () => 1,
    });
  }
  loadFile() {}
  removeMenu() {}
  setAlwaysOnTop() {}
  setHiddenInMissionControl() {}
  setIgnoreMouseEvents(flag) { this.ignore = flag; }
  setBounds(rect) { this.bounds = rect; }
  getContentBounds() { return this.bounds; }
  isDestroyed() { return !!this.dead; }
  isFocusable() { return false; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  isVisible() { return this.visible; }
  destroy() { this.dead = true; this.emit('closed'); }
  ready() { this.webContents.emit('did-finish-load'); this.emit('ready-to-show'); }
}

function setup(t, { pets = [pet('a', 0)], placements = [place(chair)], defaults = {}, room = {}, dual = false } = {}) {
  const primary = {
    id: 7, bounds: { x: 0, y: 0, width: 1200, height: 940 },
    workArea: { x: 0, y: 30, width: 1200, height: 870 },
  };
  const other = {
    id: -8, bounds: { x: -1200, y: -900, width: 1200, height: 940 },
    workArea: { x: -1200, y: -870, width: 1200, height: 870 },
  };
  const configStore = Object.create(ConfigStore.prototype);
  configStore.data = normalizeConfig({
    activePetId: pets[0].id, pets, furnitureDefaults: { enabled: true, mode: 'fixed', ...defaults },
    furnitureRoom: { placements, ...room },
  });
  configStore.update = function (patch) {
    this.data = normalizeConfig({ ...this.data, ...patch,
      furnitureRoom: { ...this.data.furnitureRoom, ...patch.furnitureRoom } });
    return this.getAll();
  };
  const items = catalog.filter(row => [chair, sofa, bed].includes(row.id)).map(row => ({
    ...row, ...profile(row), back: 'arkpet://furniture/' + row.id, front: '', ratio: 2,
  }));
  const manager = new PetManager({
    configStore, BrowserWindow: Window, context: { record() {} }, settings: () => null,
    furnitureItems: () => items,
    screen: {
      getPrimaryDisplay: () => primary, getAllDisplays: () => dual ? [primary, other] : [primary],
      getDisplayNearestPoint: point => dual && point.x < 0 ? other : primary,
      getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    },
  });
  t.after(() => manager.destroyAll());
  manager.initFromConfig();
  for (const win of new Set([...manager.instances.values()].map(instance => instance.petWindow))) win.ready();
  const ipc = { on() {}, handle(key, fn) { this[key] = fn; } };
  registerSurfaceIpc(ipc, manager, {});
  const request = (owner, phase, data = {}) => ipc['furniture:request']({ sender: owner.petWindow.webContents },
    owner.id, { phase, sit: true, sleep: true, move: true, ...data });
  const [a, b, c] = manager.instances.values();
  return { a, b, c, manager, items, request, ipc };
}

function arrive(instance) {
  const walk = instance.walkController;
  for (let i = 0; walk.trip && i < 2000; i++) walk.step(.05);
  assert.equal(walk.trip, null, 'expected the walk to finish');
}

function layouts(owner) {
  return owner.petWindow.messages.filter(([event, id, channel]) =>
    event === 'surface:event' && id === owner.id && channel === 'furniture:layout').map(row => row[3]);
}

test('a single seat is reserved before arrival, while alerts still pause the trip', async t => {
  const { a, b, request, manager } = setup(t, { pets: [pet('a', 0), pet('b', 520)] });
  a.walkController.setWorking(true);
  const pending = request(a, 'sit');
  assert.ok(pending instanceof Promise);
  assert.equal(await request(b, 'sit'), null);
  a.walkController.step(.1);
  assert.ok(a.coordinates().x > 0 && a.coordinates().x < 420);
  a.pause('alert', true);
  const before = a.coordinates().x;
  a.walkController.step(.15);
  assert.equal(a.coordinates().x, before);
  a.pause('alert', false);
  arrive(a);
  const result = await pending;
  assert.deepEqual([result.key, result.phase, result.dx, result.dy], [chair, 'sit', 0, 0]);
  assert.deepEqual([a.coordinates().x, a.coordinates().y], [420, 504]);
  assert.equal(manager.pet('a').windowX, 0);
  a.pause('chat', true);
  a.pause('rest', true);
  a.pause('alert', true);
  assert.equal(await request(b, 'sit'), null);
  request(a, 'active');
  a.pause('rest', false);
  assert.deepEqual([...a.walkController.pauseReasons].sort(), ['alert', 'chat']);
  const next = request(b, 'sit');
  arrive(b);
  assert.equal((await next).key, chair);
});

test('two mirrored sofa seats share a prop, lying down needs both and keeps a seated fallback', async t => {
  const { a, b, c, request } = setup(t, {
    pets: [pet('a', 50), pet('b', 700), pet('c', 280)], placements: [place(sofa, .5, { flip: true })],
  });
  const first = request(a, 'sit'), second = request(b, 'sit');
  assert.equal(await request(c, 'sleep'), null);
  assert.equal(await request(c, 'sit'), null);
  arrive(a);
  arrive(b);
  const left = await first, right = await second;
  assert.deepEqual([left.slot, right.slot], [.72, .28]);
  assert.deepEqual([left.dx, right.dx], [73, -73]);
  assert.equal((await request(a, 'sleep')).phase, 'sit');
  request(b, 'active');
  const alone = request(a, 'sleep');
  assert.equal(await request(b, 'sit'), null);
  arrive(a);
  const lying = await alone;
  assert.deepEqual([lying.phase, lying.slot, lying.dx, lying.key], ['sleep', .5, 0, sofa]);
  assert.equal(await request(c, 'sit'), null);
});

test('a daytime seat is nearest, a night seat prefers a compatible bed and remains on it', async t => {
  const { a, request } = setup(t, { placements: [place(chair, .2), place(bed, .6)] });
  const first = request(a, 'sit');
  arrive(a);
  assert.equal((await first).item.id, chair);
  request(a, 'active');
  const next = request(a, 'sit', { night: true });
  arrive(a);
  assert.equal((await next).item.id, bed);
  assert.equal((await request(a, 'sleep')).item.id, bed);
  assert.equal(a.walkController.trip, null);
});

test('refreshing unrelated items never lets a seated sleeper claim both sofa seats', async t => {
  const { a, b, request, manager, items } = setup(t, {
    pets: [pet('a', 50), pet('b', 700)], placements: [place(sofa)],
  });
  const first = request(a, 'sit'), second = request(b, 'sit');
  arrive(a);
  arrive(b);
  const left = await first, right = await second;
  assert.equal((await request(a, 'sleep')).phase, 'sit');
  for (const edit of [
    () => manager.commit({ furnitureRoom: { favorites: [chair] } }),
    () => manager.commit({ furnitureRoom: { placements: [place(sofa), place(chair, .15)] } }),
    () => manager.commit({ furnitureRoom: { tuning: [{ id: sofa, seat: .66 }] } }),
    () => { items.find(item => item.id === chair).back = ''; manager.furniture.refresh(); },
  ]) {
    edit();
    assert.equal(manager.furniture.bookings.size, 2);
    const sleeping = await request(a, 'sleep');
    assert.equal(sleeping.phase, 'sit');
    assert.equal(sleeping.slot, left.slot);
    assert.equal((await request(b, 'sit')).slot, right.slot);
  }
  assert.equal((await request(a, 'sleep')).item.seat, .66);
  manager.commit({ furnitureRoom: { tuning: [{ id: sofa, seats: 1 }] } });
  assert.equal(manager.furniture.bookings.size, 0);
});

test('an in-flight reservation survives library updates unless its own destination changes', async t => {
  const { a, b, request, manager } = setup(t, { pets: [pet('a', 0), pet('b', 420)] });
  const pending = request(a, 'sit');
  a.walkController.step(.1);
  manager.furniture.refresh();
  manager.commit({ furnitureRoom: { favorites: [bed] } });
  assert.ok(a.walkController.trip);
  assert.equal(await request(b, 'sit'), null);
  manager.commit({ furnitureRoom: { placements: [place(chair, .75)] } });
  assert.equal(await pending, null);
  assert.equal(a.walkController.trip, null);
  assert.equal(manager.furniture.bookings.size, 0);
});

test('repeated renderer requests after favorite and asset changes share one continuous walk', async t => {
  const { a, items, request, manager } = setup(t);
  const stops = () => a.petWindow.messages.filter(([, id, channel, row]) =>
    id === a.id && channel === 'walk:state' && !row.moving).length;
  const first = request(a, 'sit', { facing: -1 });
  a.walkController.step(.1);
  const trip = a.walkController.trip;
  assert.ok(trip);
  const before = stops();
  manager.commit({ furnitureRoom: { favorites: [bed] } });
  const second = request(a, 'sit', { facing: 1 });
  assert.equal(second, first);
  assert.equal(a.walkController.trip, trip);
  items.find(item => item.id === bed).back = '';
  manager.furniture.refresh();
  const third = request(a, 'sit');
  assert.equal(third, first);
  assert.equal(a.walkController.trip, trip);
  assert.equal(stops(), before);
  arrive(a);
  const results = await Promise.all([first, second, third]);
  assert.deepEqual(results.map(plan => plan.key), [chair, chair, chair]);
  assert.equal(manager.furniture.bookings.size, 1);
});

test('changing capabilities, night priority or furniture preferences supersedes the pending walk', async t => {
  const { a, request, manager } = setup(t, { placements: [place(chair, .2), place(bed, .6)] });
  const day = request(a, 'sit');
  const night = request(a, 'sit', { night: true });
  assert.notEqual(night, day);
  assert.equal(await day, null);
  assert.equal(a.walkController.trip.target, 540);
  manager.updatePet(a.id, { furniture: { sleep: 'none' } });
  const updated = request(a, 'sit', { night: true });
  assert.notEqual(updated, night);
  assert.equal(await night, null);
  assert.equal(a.walkController.trip.target, 60);
  assert.equal(await request(a, 'sit', { night: true, move: false }), null);
  assert.equal(await updated, null);
  assert.equal(a.walkController.trip, null);
});

test('follow uses tuned dimensions, actual model capabilities, mirror, favorites and night preferences', async t => {
  const { a, items, request, manager } = setup(t, {
    pets: [pet('a', 440, { scale: .75 })],
    defaults: { mode: 'follow', sit: 'favorites', scale: 1.2, opacity: .6 },
    room: { favorites: [chair, bed], tuning: [{ id: bed, width: 200, bed: .7 }] },
  });
  assert.equal(layouts(a).length, 0);
  assert.equal(await request(a, 'drop'), null);
  assert.equal(await request(a, 'sleep', { sleep: false }), null);
  const sitting = await request(a, 'sit', { night: true, facing: -1 });
  assert.deepEqual([sitting.item.id, sitting.width, sitting.height, sitting.flip, sitting.opacity], [bed, 180, 90, true, .6]);
  assert.equal(sitting.item.bed, .7);
  assert.equal((await request(a, 'sleep')).item.id, bed);
  assert.equal(a.coordinates().x, 440);
  manager.updatePet('a', { furniture: { sit: chair, sleep: 'none' } });
  assert.equal(await request(a, 'sleep'), null);
  assert.equal((await request(a, 'sit')).item.id, chair);
  items.find(row => row.id === chair).back = '';
  manager.furniture.refresh();
  assert.equal(await request(a, 'sit'), null);
  assert.equal(a.walkController.isPaused(), false);
});

test('drops interrupt gravity, prefer sleeping on beds and reject distant or occupied props', async t => {
  const { a, b, request } = setup(t, { pets: [pet('a', 0), pet('b', 420)], placements: [place(bed)] });
  assert.equal(await request(a, 'drop'), null);
  a.pause('drag', true);
  a.move(400, -98);
  a.save();
  assert.equal(a.walkController.mode, 'falling');
  const plan = await request(a, 'drop', { move: false });
  assert.equal(plan.phase, 'sleep');
  assert.deepEqual([a.coordinates().x, a.coordinates().y], [420, 504]);
  assert.equal(a.walkController.pendingReturn, null);
  assert.equal(await request(b, 'drop'), null);
  a.pause('drag', true);
  assert.equal((await request(b, 'drop', { sleep: false })).phase, 'sit');
});

test('a portable chair stays inside the work area at the bottom right without moving the locked pet', async t => {
  const { a, request } = setup(t, {
    pets: [pet('a', 1020, { windowY: 564, lockPosition: true, scale: 1 })],
    defaults: { mode: 'follow', sit: chair },
  });
  const { dx, dy } = await request(a, 'sit');
  assert.deepEqual([dx, dy], [-62, -60]);
  assert.deepEqual([a.coordinates().x, a.coordinates().y], [1020, 564]);
});

test('random follow keeps the same item through scale, calibration and library edits until wake', async t => {
  const { a, manager, request } = setup(t, { defaults: { mode: 'follow' } });
  const draw = t.mock.method(Math, 'random', () => 0);
  const first = await request(a, 'sit');
  draw.mock.mockImplementation(() => .99);
  manager.updatePet('a', { scale: 1.5, furniture: { opacity: .6 } });
  manager.commit({ furnitureRoom: { tuning: [{ id: first.item.id, seat: .73 }] } });
  manager.furniture.refresh();
  const adjusted = await request(a, 'sit');
  assert.equal(adjusted.item.id, first.item.id);
  assert.deepEqual([adjusted.opacity, adjusted.item.seat], [.6, .73]);
  assert.ok(adjusted.width > first.width);
  request(a, 'active');
  assert.notEqual((await request(a, 'sit')).item.id, first.item.id);
});

test('disabled, locked, raised, out-of-track and missing movement cases stay in place', async t => {
  const { a, manager, request } = setup(t);
  assert.equal(await request(a, 'sit', { move: false }), null);
  for (const patch of [
    { furniture: { enabled: false } },
    { furniture: { enabled: true }, lockPosition: true },
    { lockPosition: false, walk: { enabled: false } },
    { walk: { enabled: true, maxXRatio: .25 } },
    { walk: { maxXRatio: 1, groundOffsetPx: 200 } },
  ]) {
    manager.updatePet(a.id, patch);
    assert.equal(await request(a, 'sit'), null);
    assert.equal(a.walkController.trip, null);
    assert.equal(a.coordinates().x, 0);
  }
});

test('timeout, wake, drag, skin, hiding, removal and surface loss release pending and occupied seats', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { a, b, manager, request } = setup(t, { pets: [pet('a', 0), pet('b', 420)] });
  for (const abort of [
    () => t.mock.timers.tick(40000),
    () => request(a, 'active'),
    () => { a.pause('drag', true); a.pause('drag', false); },
    () => manager.updatePet(a.id, { operatorId: 'new-skin' }),
    () => { manager.togglePetVisible(a.id); manager.togglePetVisible(a.id); },
    () => { a.petWindow.webContents.emit('did-start-loading'); a.petWindow.ready(); },
    () => { manager.setSuspended(true); manager.setSuspended(false); a.petWindow.ready(); },
    () => manager.removePet(a.id),
  ]) {
    const pending = request(a, 'sit');
    assert.ok(a.walkController.trip);
    abort();
    assert.equal(await pending, null);
    assert.equal(a.walkController.trip, null);
    assert.equal((await request(b, 'sit')).item.id, chair);
    request(b, 'active');
  }
  assert.equal(manager.furniture.bookings.size, 0);
});

test('layout is sent by one owner, re-homed when hidden, and stays stable while dragging', t => {
  const { a, b, manager, ipc } = setup(t, { pets: [pet('a', 0), pet('b', 420)] });
  assert.equal(layouts(a).length, 1);
  assert.equal(layouts(b).length, 0);
  const [row] = layouts(a)[0];
  assert.deepEqual([row.left, row.top, row.docTop], [538, 334, 838]);
  assert.equal(a.petWindow.ignore, true);
  a.pause('drag', true);
  a.move(8, -130);
  a.move(12, -70);
  assert.equal(layouts(a).length, 1);
  manager.togglePetVisible(a.id);
  assert.deepEqual(layouts(a).at(-1), []);
  assert.equal(layouts(b).at(-1)[0].key, chair);
  const invoke = ipc['furniture:request'];
  assert.equal(invoke({ sender: {} }, b.id, { phase: 'sit', sit: true }), null);
  assert.equal(invoke({ sender: b.petWindow.webContents, senderFrame: {} }, b.id, { phase: 'sit', sit: true }), null);
  assert.equal(invoke({ sender: b.petWindow.webContents }, b.id, { phase: 'bad' }), null);
  assert.equal(invoke({ sender: b.petWindow.webContents }, a.id, { phase: 'sit', sit: true }), null);
});

test('disabling a fixed layout during suspension restores the ordinary surface on remount', async t => {
  const { a, manager, request } = setup(t, { pets: [pet('a', 420)] });
  assert.equal((await request(a, 'sit')).key, chair);
  assert.equal(a.petWindow.bounds.y, 0);
  manager.setSuspended(true);
  assert.equal(manager.furniture.bookings.size, 0);
  manager.updatePet('a', { furniture: { enabled: false } });
  manager.setSuspended(false);
  a.petWindow.ready();
  assert.equal(a.petWindow.bounds.y, 504);
  assert.equal(layouts(a).length, 0);
  assert.equal(a.walkController.isPaused(), false);
});

test('unrelated updates preserve an occupied seat, a changed placement invalidates it', async t => {
  const { a, manager, request } = setup(t, { pets: [pet('a', 420)] });
  assert.equal((await request(a, 'sit')).key, chair);
  manager.updatePet('a', { opacity: .9 });
  assert.equal(manager.furniture.bookings.size, 1);
  assert.equal(layouts(a).length, 1);
  manager.commit({ furnitureRoom: { placements: [place(bed)] } });
  assert.equal(manager.furniture.bookings.size, 0);
  assert.equal(a.walkController.isPaused(), false);
  assert.equal(layouts(a).at(-1)[0].key, bed);
  assert.equal((await request(a, 'sleep')).key, bed);
});

test('independent windows on one display carry the two halves of a shared mirrored sofa', async t => {
  const { a, b, request, manager } = setup(t, {
    dual: true, pets: [pet('a', 30), pet('b', 750)], placements: [place(sofa, .5, { flip:true })],
  });
  assert.notEqual(a.petWindow, b.petWindow);
  const second = request(b, 'sit');
  arrive(b);
  assert.equal((await second).slot, .28);
  assert.deepEqual(layouts(a).at(-1), []);
  assert.equal(layouts(b).at(-1)[0].half, undefined);
  const first = request(a, 'sit');
  arrive(a);
  assert.equal((await first).slot, .72);
  assert.equal(layouts(a).at(-1)[0].half, 'right');
  assert.equal(layouts(b).at(-1)[0].half, 'left');
  assert.equal(layouts(a).at(-1)[0].docTop, layouts(b).at(-1)[0].docTop);
  await request(a, 'active');
  assert.deepEqual(layouts(a).at(-1), []);
  assert.equal(layouts(b).at(-1)[0].half, undefined);
  manager.togglePetVisible(b.id);
  assert.deepEqual(layouts(b).at(-1), []);
  assert.equal(layouts(a).at(-1)[0].key, sofa);
  assert.equal(manager.furniture.bookings.size, 0);
});

test('independent windows select only their own display and convert negative desktop coordinates', async t => {
  const { a, b, manager, request, ipc } = setup(t, {
    dual: true, pets: [pet('a', 10), pet('b', -780, { windowY: -396 })],
    placements: [place(chair), place(sofa, .5, { display: '-8' })],
  });
  assert.notEqual(a.petWindow, b.petWindow);
  assert.equal(a.petWindow.bounds.height, 940);
  assert.equal(b.petWindow.bounds.y, -900);
  assert.deepEqual(layouts(a)[0].map(row => row.key), [chair]);
  assert.deepEqual(layouts(b)[0].map(row => row.key), [sofa]);
  assert.equal(layouts(b)[0][0].docTop, 735);
  assert.equal(ipc['furniture:request']({ sender: b.petWindow.webContents }, 'a', { phase: 'sit', sit: true }), null);
  assert.equal((await request(b, 'sleep')).key, sofa);
  manager.handleDisplayChange();
  assert.equal(manager.furniture.bookings.size, 0);
  assert.ok(b.petWindow.messages.some(row => row[2] === 'furniture:reload'));
  manager.updatePet('b', { furniture: { enabled: false } });
  assert.equal(b.petWindow.bounds.y, -396);
  assert.deepEqual(layouts(b).at(-1), []);
});
