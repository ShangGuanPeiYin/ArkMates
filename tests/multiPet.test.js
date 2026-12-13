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
  setAlwaysOnTop() {}
  setBounds() {}
  isDestroyed() { return !!this.dead; }
  isVisible() { return !!this.visible; }
  isFocusable() { return false; }
  showInactive() { this.visible = true; }
  hide() { this.visible = false; }
  destroy() { this.dead = true; this.emit('closed'); }
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-pet-'));
  const configStore = new ConfigStore(path.join(dir, 'config.json'));
  const display = { workArea: { x: 0, y: 0, width: 1600, height: 900 } };
  const manager = new PetManager({ configStore, BrowserWindow: Window, settings: () => null,
    screen: { getPrimaryDisplay: () => display, getDisplayNearestPoint: () => display },
    context: { record() {} } });
  t.after(() => {
    manager.destroyAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  manager.initFromConfig();
  return manager;
}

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
  while (manager.instances.size < 8) manager.addPet();
  assert.throws(() => manager.addPet(), /8/);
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
