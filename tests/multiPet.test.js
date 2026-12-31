const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { PetManager } = require('../src/main/petManager');

class Window extends EventEmitter {
  constructor() {
    super();
    this.webContents = Object.assign(new EventEmitter(), { send() {}, isDestroyed: () => this.dead });
  }
  loadFile(file, options) { this.id = options.query.petId; }
  setIgnoreMouseEvents() {}
  removeMenu() {}
  setHiddenInMissionControl() {}
  setAlwaysOnTop() {}
  setBounds() {}
  isDestroyed() { return !!this.dead; }
  isVisible() { return !!this.visible; }
  isFocusable() { return false; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  destroy() { this.dead = true; this.emit('closed'); }
}

function fixture(t, platform) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-pet-'));
  const configStore = new ConfigStore(path.join(dir, 'config.json'));
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1600, height: 940 },
    workArea: { x: 0, y: 0, width: 1600, height: 900 },
  };
  const manager = new PetManager({ platform, configStore, BrowserWindow: Window, settings: () => null,
    screen: { getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display },
    context: { record() {} } });
  t.after(() => {
    manager.destroyAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  manager.initFromConfig();
  return manager;
}

test('a reconnected library refreshes every pet even when root and operator IDs stay unchanged', t => {
  const manager = fixture(t, 'win32');
  manager.addPet();
  const sent = [];
  for (const pet of manager.instances.values()) {
    pet.send = (channel, config, refresh) => {
      if (channel === 'config:changed') sent.push([pet.id, config.operatorId, refresh]);
    };
  }
  const cfg = manager.store.getAll();
  manager.sync(cfg, cfg, true);
  assert.deepEqual(sent, cfg.pets.map(pet => [pet.id, pet.operatorId, true]));
});

test('a full-screen display switches only its own pets to the full display bounds', t => {
  const manager = fixture(t, 'darwin');
  const pet = manager.active;
  assert.equal(pet.getDisplayId(), 1);
  assert.equal(pet.coordinates().area.height, 900);
  const initialY = pet.coordinates().y;
  let handled = 0;
  const original = pet.handleDisplayChange;
  pet.handleDisplayChange = () => {
    handled++;
    original();
  };
  manager.setFullscreenDisplays([1]);
  assert.equal(handled, 1);
  assert.equal(pet.coordinates().area.height, 940);
  assert.equal(pet.coordinates().y, initialY + 40);
  manager.setFullscreenDisplays([1]);
  assert.equal(handled, 1);
  manager.setFullscreenDisplays([]);
  assert.equal(handled, 2);
  assert.equal(pet.coordinates().area.height, 900);
  assert.equal(pet.coordinates().y, initialY);
});

test('full-screen state changes skip pets on unaffected displays', () => {
  const manager = Object.create(PetManager.prototype);
  manager.fullscreenDisplays = new Set();
  manager.instances = new Map();
  const calls = { a: [], b: [] };
  for (const [key, displayId] of [['a', 1], ['b', 2]]) {
    manager.instances.set(key, {
      getDisplayId: () => displayId,
      handleDisplayChange: () => calls[key].push(displayId),
    });
  }
  manager.setFullscreenDisplays([1]);
  assert.deepEqual(calls, { a: [1], b: [] });
  manager.setFullscreenDisplays([1, 2]);
  assert.deepEqual(calls, { a: [1], b: [2] });
  manager.setFullscreenDisplays([2]);
  assert.deepEqual(calls, { a: [1, 1], b: [2] });
  assert.deepEqual([...manager.fullscreenDisplays], [2]);
});

test('legacy migration preserves coordinates, AI, click overrides and patrol', () => {
  const legacy = { operatorId: '102_texas', scale: 1.3, opacity: 0.4, flipX: true, lockPosition: true,
    windowX: -200, windowY: 0, randomWalk: false };
  for (const pets of [undefined, []]) {
    const cfg = normalizeConfig({ ...legacy, pets, walk: { speedMultiplier: 2, enabled: false },
      ai: { userNickname: 'D', apiKey: 'shared' }, audio: { perOperator: { '102_texas': { voiceLang: 'jp' } } } });
    assert.equal(cfg.activePetId, 'pet_default');
    const [pet] = cfg.pets;
    for (const [k,v] of Object.entries(legacy)) assert.equal(pet[k], v);
    assert.equal(pet.walk.speedMultiplier, 2);
    assert.equal(pet.audio.voiceLang, 'jp');
    assert.equal(pet.ai.apiKey, undefined);
    assert.equal(cfg.ai.apiKey, 'shared');
    assert.equal(pet.ai.userNickname, 'D');
    assert.equal(cfg.operatorId, undefined);
  }
});

test('repeat deployment, sender routing, drag, visibility, guide and cleanup', t => {
  const manager = fixture(t);
  const first = manager.active;
  first.walkGuide.setMode('edit');
  manager.addPet();
  const second = manager.active;
  assert.equal(first.walkGuide.snapshot().mode, 'off');
  assert.notEqual(first.coordinates().x, second.coordinates().x);
  assert.equal(second.petWindow.id, second.id);
  const x = second.coordinates().x;
  manager.getByWebContents(first.petWindow.webContents).move(-100, 0);
  assert.equal(second.coordinates().x, x);
  assert.equal(manager.getByWebContents({}), undefined);
  manager.togglePetVisible(second.id);
  second.petWindow.emit('ready-to-show');
  assert.equal(second.petWindow.isVisible(), false);
  manager.showAll();
  assert.equal(second.petWindow.isVisible(), true);
  while (manager.instances.size < 11) manager.addPet();
  manager.duplicatePet(first.id);
  assert.equal(manager.instances.size, 12);
  assert.equal(new ConfigStore(manager.store.configPath).getAll().pets.length, 12);
  assert.throws(() => manager.addPet(), /12/);
  assert.throws(() => manager.duplicatePet(first.id), /12/);
  manager.handleDisplayChange();
  manager.setActivePet(second.id);
  manager.removePet(second.id);
  assert.equal(second.petWindow.dead, true);
  assert.ok(!second.walkController.timer);
  assert.equal(manager.getByWebContents(second.petWindow.webContents), undefined);
  assert.equal(manager.active, first);
  for (const id of manager.instances.keys()) if (id !== first.id) manager.removePet(id);
  assert.throws(() => manager.removePet(first.id), /至少/);
});

test('late mouse IPC during shutdown skips destroyed windows', t => {
  const manager = fixture(t);
  const win = manager.active.petWindow;
  const sender = win.webContents;
  win.destroy();
  Object.defineProperty(win, 'webContents', { get() { throw new Error('Object has been destroyed'); } });
  assert.equal(manager.getByWebContents(sender), undefined);
});

test('session end preserves both outfits, visibility, active slot and off-track positions across restart', t => {
  const manager = fixture(t);
  const first = manager.active;
  manager.updatePet(first.id, { operatorId: '128_plosis_epoque#3', scale: 0.6, flipX: true,
    walk: { enabled: false, minXRatio: 0.8, snapToGround: false } });
  first.move(100 - first.coordinates().x, 200 - first.coordinates().y);
  first.save();
  manager.togglePetVisible(first.id);
  manager.addPet({ operatorId: '002_amiya_epoque#4', opacity: 0.5, walk: { minXRatio: 0.8 } });
  const second = manager.active;
  second.move(350 - second.coordinates().x, 270 - second.coordinates().y);
  manager.updatePet(second.id, { lockPosition: true });
  second.petWindow.emit('query-session-end');
  const snapshot = new ConfigStore(manager.store.configPath).data;
  assert.equal(snapshot.activePetId, second.id);
  assert.deepEqual(snapshot.pets.map(p => [p.operatorId, p.windowX, p.windowY, p.visible]), [
    ['128_plosis_epoque#3', 100, 200, false], ['002_amiya_epoque#4', 350, 270, true],
  ]);
  assert.equal(snapshot.pets[0].flipX, true);
  assert.equal(snapshot.pets[0].scale, 0.6);
  assert.equal(snapshot.pets[1].opacity, 0.5);
  manager.destroyAll();
  manager.store.data = snapshot;
  manager.initFromConfig();
  manager.handleDisplayChange();
  assert.equal(manager.active.coordinates().x, 350);
  assert.equal(manager.active.coordinates().y, 270);
  assert.equal(manager.instances.get(first.id).coordinates().x, 100);
  const update = t.mock.method(manager.store, 'update');
  manager.savePositions();
  assert.equal(update.mock.callCount(), 0);
});

test('in-progress patrols are saved together without changing the active operator', t => {
  const manager = fixture(t);
  manager.addPet();
  const id = manager.active.id;
  manager.monitorStatus({ state: 'working', activeTools: ['Codex'] });
  for (const instance of manager.instances.values()) instance.walkController.step(0.1);
  manager.savePositions();
  const saved = new ConfigStore(manager.store.configPath).data;
  assert.equal(saved.activePetId, id);
  for (const pet of saved.pets) {
    assert.equal(pet.windowX, Math.round(manager.instances.get(pet.id).coordinates().x));
  }
});

test('same operator copies retain isolated settings and audio inheritance across restart', t => {
  const manager = fixture(t);
  const first = manager.active.id;
  manager.updatePet(first, { scale: 1.5, ai: { userNickname: 'A' } });
  manager.duplicatePet(first);
  const second = manager.active.id;
  manager.updatePet(second, { name: 'B', audio: { clickVoiceVolume: 0 }, walk: { speedMultiplier: 2 },
    monitors: { receiveAlerts: false }, reminders: { receiveReminders: false } });
  manager.store.update({ ai: { userNickname: 'B', model: 'shared' }, audio: { defaults: { clickVoiceVolume: 1 } } });
  const store = new ConfigStore(manager.store.configPath);
  const [a,b] = store.data.pets;
  assert.equal(store.data.activePetId, second);
  assert.equal(a.audio.clickVoiceVolume, 1);
  assert.equal(b.audio.clickVoiceVolume, 0);
  assert.equal(b.scale, 1.5);
  assert.equal(a.walk.speedMultiplier, 1);
  assert.equal(a.monitors.receiveAlerts, true);
  assert.equal(a.reminders.receiveReminders, true);
  assert.equal(store.getAll(first).ai.userNickname, 'A');
  assert.equal(store.getAll(first).ai.model, 'shared');
  assert.equal(store.getAll().ai.userNickname, 'B');
  store.updatePet(second, { audio: { followGlobal: true } });
  assert.equal(store.data.pets[1].audio.clickVoiceVolume, 1);
});

test('Claude completion and four simultaneous tools respect per-pet settings and visibility', t => {
  const manager = fixture(t);
  const first = manager.active;
  manager.addPet({ monitors: { receiveAlerts: false } });
  const quiet = manager.active;
  manager.addPet({ visible: false });
  const hidden = manager.active;
  if (manager.pet(hidden.id).visible) manager.togglePetVisible(hidden.id);
  const activeTools = ['Antigravity', 'Codex', 'DSH 客户端', 'Claude Code'];
  const events = [];
  for (const pet of [first, quiet, hidden]) {
    pet.send = (channel, evt) => events.push([channel, evt.tool, evt.state, evt.activeTools.length]);
  }
  manager.monitorStatus({ tool: 'claude', state: 'completed', activeTools });
  assert.deepEqual(events, [
    ['monitor:status', 'claude', 'completed', 4],
    ['monitor:status', 'claude', 'idle', 4],
    ['monitor:status', 'claude', 'idle', 0],
  ]);
});

test('only one visible subscribed pet speaks and the approval badge is independent of patrol', t => {
  const manager = fixture(t);
  const quiet = manager.active;
  manager.updatePet(quiet.id, { monitors: { receiveAlerts: false } });
  manager.addPet({ monitors: { walkWhileWorking: false, receiveAlerts: true } });
  const stationary = manager.active;
  manager.addPet({ monitors: { receiveAlerts: true } });
  const other = manager.active;
  const events = [];
  for (const pet of [quiet, stationary, other]) {
    pet.send = (_, evt) => events.push([evt.state, evt.speaker, evt.approvalTools, evt.activeTools]);
  }
  manager.monitorStatus({ state: 'approval', tool: 'codex', approvalTools: ['codex'], activeTools: ['Codex'] });
  assert.deepEqual(events, [
    ['idle', false, ['codex'], ['Codex']],
    ['approval', true, ['codex'], []],
    ['approval', false, ['codex'], ['Codex']],
  ]);
});

test('work animation, completion and reminder subscriptions are independent', t => {
  const manager = fixture(t);
  const first = manager.active;
  manager.addPet({ monitors: { walkWhileWorking: false }, reminders: { receiveReminders: false } });
  const second = manager.active;
  manager.updatePet(first.id, { monitors: { receiveAlerts: false } });
  const events = [];
  for (const i of [first, second]) i.send = (channel, event) => events.push([i.id, channel, event.state]);
  manager.monitorStatus({ state: 'completed', activeTools: ['Codex'] });
  manager.notifyReminder('reminder:trigger', { kind: 'water' });
  assert.equal(first.walkController.isWorking, true);
  assert.equal(second.walkController.isWorking, false);
  assert.deepEqual(events, [
    [first.id, 'monitor:status', 'idle'],
    [second.id, 'monitor:status', 'completed'],
    [first.id, 'reminder:trigger', undefined],
  ]);
});
