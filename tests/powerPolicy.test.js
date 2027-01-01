const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { bindPowerPolicy, linuxBattery, petConfig } = require('../src/main/powerPolicy');
const { ConfigStore } = require('../src/main/configStore');
const { BaseMonitor } = require('../src/main/monitors/baseMonitor');
const { createPetMouse } = require('../src/main/petMouse');

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-power-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('battery policy updates live mouse and AI timers and restores the saved settings without a write', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const file = path.join(directory(t), 'config.json');
  const store = new ConfigStore(file);
  store.update({ performance: { mode: 'balanced' } });
  const saved = fs.readFileSync(file, 'utf8');
  let ticks = 0, reads = 0, changes = 0;
  const monitors = new BaseMonitor('test', 'test', 1200);
  monitors.poll = () => ticks++;
  const screen = { getCursorScreenPoint() { reads++; return { x: 10, y: 10 }; } };
  const power = Object.assign(new EventEmitter(), { isOnBatteryPower: () => false });
  const policy = bindPowerPolicy({ store, screen, monitors, power, platform: 'win32', changed: () => changes++ });
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { getZoomFactor: () => 1 }),
    isVisible: () => true, isDestroyed: () => false, setIgnoreMouseEvents() {},
    getContentBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
  });
  createPetMouse(win, screen, () => {}).update([[0, 0, 20, 20]]);
  monitors.start();
  reads = ticks = 0;
  t.mock.timers.tick(1600);
  assert.deepEqual([reads, ticks], [50, 1]);
  power.emit('on-battery');
  power.emit('on-battery');
  assert.equal(store.getAll().performance.mode, 'balanced');
  assert.equal(petConfig(store).performance.mode, 'eco');
  reads = ticks = 0;
  t.mock.timers.tick(2500);
  assert.deepEqual([reads, ticks], [50, 1]);
  power.emit('resume');
  assert.equal(petConfig(store).performance.mode, 'balanced');
  assert.equal(monitors.pollIntervalMs, 1500);
  assert.equal(changes, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), saved);
  monitors.setEnabled(false);
  store.update({ performance: { mode: 'quality' } });
  policy.apply();
  assert.equal(monitors.pollIntervalMs, 1200);
  assert.equal(monitors.timer, null);
  power.emit('on-battery');
  assert.equal(petConfig(store).performance.mode, 'quality');
  win.emit('closed');
  policy.dispose();
  assert.equal(power.listenerCount('on-battery'), 0);
});

test('Linux ignores peripheral batteries and follows system charge state', async t => {
  const root = directory(t);
  const supply = (name, details) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'uevent'), 'POWER_SUPPLY_TYPE=Battery\n' + details);
  };
  supply('mouse', 'POWER_SUPPLY_SCOPE=Device\nPOWER_SUPPLY_STATUS=Discharging');
  assert.equal(await linuxBattery(root), undefined);
  supply('BAT0', 'POWER_SUPPLY_STATUS=Full');
  assert.equal(await linuxBattery(root), false);
  supply('BAT1', 'POWER_SUPPLY_STATUS=Discharging');
  assert.equal(await linuxBattery(root), true);
});
