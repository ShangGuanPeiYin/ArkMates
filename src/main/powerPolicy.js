const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizePerformance } = require('../renderer/performanceConfig');
const { setPointerInterval } = require('./petMouse');

// Only the transient copy sent to a pet is overridden. Settings always
// shows the user's plugged-in profile, even while they edit it on battery.
function effectivePerformance(saved, onBattery) {
  return onBattery && saved?.onBattery ? normalizePerformance({ mode: 'eco' }) : saved;
}

function petConfig(store, id) {
  const cfg = store.getAll(id);
  if (cfg.performance) cfg.performance = effectivePerformance(cfg.performance, store.onBatteryPower);
  return cfg;
}

// Electron 36 only documents on-ac/on-battery events on Windows and macOS.
// One read per supply, ignoring wireless mice and other peripheral batteries.
async function linuxBattery(root = '/sys/class/power_supply') {
  const devices = await fs.readdir(root);
  let charging = false;
  for (const device of devices) {
    const info = await fs.readFile(path.join(root, device, 'uevent'), 'utf8').catch(() => '');
    if (!/^POWER_SUPPLY_TYPE=Battery$/m.test(info) ||
        /^POWER_SUPPLY_(SCOPE=Device|PRESENT=0)$/m.test(info)) continue;
    if (/^POWER_SUPPLY_STATUS=Discharging$/m.test(info)) return true;
    if (/^POWER_SUPPLY_STATUS=(Charging|Full|Not charging)$/m.test(info)) charging = true;
  }
  return charging ? false : undefined;
}

function bindPowerPolicy({ store, screen, monitors, power, changed, platform = process.platform,
  battery = linuxBattery }) {
  let timer, disposed = false, sampling = false;
  async function sample() {
    if (disposed || sampling) return;
    sampling = true;
    let value;
    try { value = await battery(); }
    catch { value = undefined; }
    finally { sampling = false; }
    if (!disposed) update(value ?? readPower());
  }
  function apply() {
    const profile = effectivePerformance(store.data.performance, store.onBatteryPower);
    setPointerInterval(screen, profile.mouseMs);
    monitors.setPollInterval(profile.monitorMs);
  }
  function update(onBattery) {
    if (store.onBatteryPower === onBattery) return;
    store.onBatteryPower = onBattery;
    apply();
    changed();
  }
  function readPower() {
    try { return power.isOnBatteryPower(); }
    catch { return store.onBatteryPower ?? false; }
  }
  store.onBatteryPower = readPower();
  apply();
  const handlers = {
    'on-battery': () => update(true),
    'on-ac': () => update(false),
    resume: () => platform === 'linux' ? sample() : update(readPower()),
  };
  if (platform === 'linux') {
    sample();
    timer = setInterval(sample, 30000);
    timer.unref?.();
  }
  for (const [name, handler] of Object.entries(handlers)) power.on(name, handler);
  return {
    apply,
    dispose() {
      disposed = true;
      clearInterval(timer);
      for (const [name, handler] of Object.entries(handlers)) power.off(name, handler);
    },
  };
}

module.exports = { bindPowerPolicy, petConfig, linuxBattery };
