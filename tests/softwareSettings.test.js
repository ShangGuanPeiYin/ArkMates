const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { desktopSession } = require('../src/main/windowCoverage');
const { normalizePerformance, options } = require('../src/renderer/performanceConfig');
const { bindSoftwareSettings } = require('../src/renderer/softwareSettings');

function profile(t, saved) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-software-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  if (saved) fs.writeFileSync(file, JSON.stringify(saved));
  return new ConfigStore(file);
}

test('new installs use balanced settings and per-display hiding with a 1.5 second delay', t => {
  const store = profile(t);
  const cfg = store.getAll();
  assert.deepEqual(cfg.performance, {
    mode: 'balanced', fps: 30, scale: 1.5, gpu: 'default', anisotropy: 2, mouseMs: 32, hitMs: 50,
    monitorMs: 1500, adaptive: true, boost: true, onBattery: true,
  });
  assert.equal(cfg.hideOnFullscreen, false);
  assert.equal(cfg.includeMaximized, false);
  assert.equal(cfg.maximizedMode, 'visible');
  assert.equal(cfg.hideScope, 'display');
  assert.equal(cfg.restoreDelayMs, 1500);
  assert.equal(cfg.fullscreenPlatform, desktopSession());
  assert.equal(cfg.onBatteryPower, false);
  store.onBatteryPower = true;
  const next = store.update({ onBatteryPower: false, fullscreenPlatform: 'forged' });
  assert.equal(next.onBatteryPower, true);
  assert.equal(next.fullscreenPlatform, desktopSession());
  assert.deepEqual(next.performance, cfg.performance);
  const saved = JSON.parse(fs.readFileSync(store.configPath, 'utf8'));
  assert.equal('onBatteryPower' in saved || 'fullscreenPlatform' in saved, false);
  assert.deepEqual(new ConfigStore(store.configPath).getAll().performance, cfg.performance);
  assert.deepEqual(profile(t, []).getAll().performance, cfg.performance);
});

test('an old profile retains its frame, graphics, polling and hiding preferences across unrelated writes', t => {
  for (const includeMaximized of [true, false]) {
    const store = profile(t, { includeMaximized, hideOnFullscreen: true });
    store.update({ opacity: 0.5 });
    const cfg = new ConfigStore(store.configPath).getAll();
    assert.deepEqual(cfg.performance, {
      mode: 'custom', fps: 0, scale: 2, gpu: 'high-performance', anisotropy: 4, mouseMs: 20,
      hitMs: 32, monitorMs: 0, adaptive: false, boost: false, onBattery: false,
    });
    assert.equal(cfg.hideOnFullscreen, true);
    assert.equal(cfg.includeMaximized, includeMaximized);
    assert.equal(cfg.maximizedMode, 'visible');
    assert.equal(cfg.hideScope, 'all');
    assert.equal(cfg.restoreDelayMs, 800);
  }
});

test('presets replace stale parameters while custom edits keep the other parameters global', t => {
  const store = profile(t);
  const change = performance => store.update({ performance }).performance;
  const quality = change({ mode: 'quality' });
  assert.deepEqual(quality, { ...normalizePerformance({ mode: 'custom' }), mode: 'quality', fps: 60 });
  const eco = change({ mode: 'eco', scale: 2 });
  assert.deepEqual(eco, {
    mode: 'eco', fps: 24, scale: 1, gpu: 'low-power', anisotropy: 0, mouseMs: 50, hitMs: 100,
    monitorMs: 2500, adaptive: true, boost: false, onBattery: true,
  });
  const custom = change({ mode: 'custom', fps: 120, monitorMs: 3000 });
  assert.deepEqual(custom, { ...eco, mode: 'custom', fps: 120, monitorMs: 3000 });
  assert.deepEqual(change({ fps: 0, onBattery: false }), { ...custom, fps: 0, onBattery: false });
  assert.equal('performance' in store.data.pets[0], false);
  assert.deepEqual(change({ mode: 'balanced' }), normalizePerformance());
});

test('custom values, fullscreen choices and delays accept only their documented types and ranges', () => {
  for (const mode of [null, '__proto__', 'constructor', {}, ['eco']]) {
    assert.deepEqual(normalizePerformance({ mode }), normalizePerformance());
  }
  const fallback = normalizePerformance({ mode: 'custom' });
  for (const [key, values] of Object.entries(options)) {
    for (const value of values) assert.equal(normalizePerformance({ mode: 'custom', [key]: value })[key], value);
    for (const value of [true, NaN, '30', null, -1, [], 9999]) {
      assert.deepEqual(normalizePerformance({ mode: 'custom', [key]: value }), fallback);
    }
  }
  assert.deepEqual(normalizePerformance({ mode: 'custom', boost: 1, adaptive: 'true', onBattery: {}, extra: 1 }), fallback);
  const cfg = normalizeConfig({ hideOnFullscreen: 'true', includeMaximized: 1, maximizedMode: 'invalid',
    hideScope: [], restoreDelayMs: '800' });
  assert.deepEqual([cfg.hideOnFullscreen, cfg.includeMaximized, cfg.maximizedMode, cfg.hideScope, cfg.restoreDelayMs],
    [false, false, 'visible', 'display', 1500]);
  for (const restoreDelayMs of [0, 800, 1500, 3000]) {
    assert.equal(normalizeConfig({ restoreDelayMs }).restoreDelayMs, restoreDelayMs);
  }
});

function settings(t, platform = 'win32') {
  const store = profile(t);
  const html = fs.readFileSync(path.join(__dirname, '../src/renderer/settings.html'), 'utf8');
  const nodes = new Map();
  function field(tag) {
    const attrs = Object.fromEntries([...tag.matchAll(/(\w+)="([^"]+)"/g)].map(([, key, value]) => [key, value]));
    return {
      ...attrs, children: [], classList: { toggle(name, flag) { this[name] = flag; } },
      append(node) { this.children.push(node); }, addEventListener(name, handler) { this[name] = handler; },
    };
  }
  const modes = [...html.matchAll(/<input [^>]*name="performance-mode"[^>]*>/g)].map(([tag]) => field(tag));
  function get(id) {
    if (!nodes.has(id)) {
      const tag = html.match(new RegExp('<[^>]*id="' + id + '"[^>]*>'))?.[0];
      assert.ok(tag, id);
      nodes.set(id, field(tag));
    }
    return nodes.get(id);
  }
  const doc = { getElementById: get, querySelectorAll: () => modes, createElement: () => ({}) };
  const config = () => ({ ...store.getAll(), fullscreenPlatform: platform });
  const api = {
    updateConfig(patch) { store.update(patch); return config(); },
    onPowerChanged(cb) { this.power = cb; },
  };
  const render = bindSoftwareSettings(doc, api, () => {});
  render(config());
  return { get, modes, api, config };
}

test('settings use saved parameters during transient battery changes and revert rejected custom edits', async t => {
  const { get, modes, api, config } = settings(t);
  assert.deepEqual(modes.map(input => input.checked), [false, true, false, false]);
  for (const [key, values] of Object.entries(options)) {
    assert.deepEqual(get('perf-' + key).children.map(entry => entry.value), values.map(String));
  }
  const fps = get('perf-fps');
  fps.value = '45';
  api.power(true);
  assert.match(get('battery-status').textContent, /省电/);
  assert.equal(fps.value, '45');
  await fps.change();
  assert.equal(config().performance.fps, 45);
  assert.equal(config().performance.mode, 'custom');
  assert.equal(modes[3].checked, true);
  assert.equal(get('perf-gpu').value, 'default');
  api.power(false);
  assert.equal(get('battery-status').textContent, '');
  await modes[2].change();
  assert.equal(fps.value, '24');
  assert.equal(get('perf-gpu').value, 'low-power');
  api.updateConfig = async () => { throw new Error('read only'); };
  fps.value = '60';
  await fps.change();
  assert.equal(fps.value, '24');
  assert.match(get('performance-error').textContent, /保存/);
});

test('maximized and scope settings follow the desktop session and preserve inactive choices', async t => {
  for (const platform of ['win32', 'x11', 'darwin', 'wayland', 'unsupported']) {
    const { get, config } = settings(t, platform);
    const hide = get('cfg-hide-fullscreen');
    assert.equal(get('fullscreen-options').classList.hidden, true);
    if (platform === 'wayland' || platform === 'unsupported') {
      assert.equal(hide.disabled, true);
      assert.match(get('fullscreen-note').textContent, /快捷键/);
      continue;
    }
    hide.checked = true;
    await hide.change();
    assert.equal(get('fullscreen-options').classList.hidden, false);
    assert.equal(get('maximized-row').classList.hidden, platform === 'darwin');
    if (platform === 'darwin') continue;
    get('cfg-maximized').checked = true;
    await get('cfg-maximized').change();
    assert.equal(get('maximized-mode-row').classList.hidden, false);
    get('cfg-maximized-mode').value = 'foreground';
    await get('cfg-maximized-mode').change();
    get('cfg-hide-scope').value = 'all';
    await get('cfg-hide-scope').change();
    get('cfg-restore-delay').value = '0';
    await get('cfg-restore-delay').change();
    hide.checked = false;
    await hide.change();
    const cfg = config();
    assert.deepEqual([cfg.includeMaximized, cfg.maximizedMode, cfg.hideScope, cfg.restoreDelayMs],
      [true, 'foreground', 'all', 0]);
  }
});
