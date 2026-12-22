const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPetBandWindow, showPetWindow, setPetChatFocusable } = require('../src/main/petWindow');

// Model the side effects of NativeWindowViews::SetFocusable on Windows.
class FakeWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.visible = options.show;
    this.focusable = options.focusable;
    this.skipTaskbar = options.skipTaskbar;
    this.calls = [];
  }

  isDestroyed() { return Boolean(this.destroyed); }
  isVisible() { return this.visible; }
  isFocusable() { return this.focusable; }
  removeMenu() { this.calls.push(['removeMenu']); }
  setHiddenInMissionControl(hidden) { this.calls.push(['hiddenInMissionControl', hidden]); }
  setAlwaysOnTop(...args) { this.calls.push(['top', ...args]); }
  setIgnoreMouseEvents(...args) { this.calls.push(['ignore', ...args]); }
  showInactive() { this.visible = true; this.calls.push(['showInactive']); }
  setFocusable(enabled) {
    this.focusable = enabled;
    this.skipTaskbar = !enabled;
    this.calls.push(['focusable', enabled]);
    this.emit('blur');
  }
  setSkipTaskbar(skip) { this.skipTaskbar = skip; this.calls.push(['skip', skip]); }
  focus() { this.calls.push(['focus']); }
}

const bounds = { x: -1707, y: 623, width: 1707, height: 420 };
const createWindow = () => createPetBandWindow(FakeWindow, bounds);

test('Electron is pinned to a release with the Windows deactivation fix (electron#47957)', () => {
  const { devDependencies } = require('../package.json');
  const { packages } = require('../package-lock.json');
  const electron = devDependencies.electron;
  assert.match(electron, /^\d+\.\d+\.\d+$/);
  const [major, minor, patch] = electron.split('.').map(Number);
  assert.ok(major >= 38 ||
    (major === 37 && (minor > 2 || (minor === 2 && patch >= 6))) ||
    (major === 36 && (minor > 7 || (minor === 7 && patch >= 4))));
  assert.equal(packages[''].devDependencies.electron, electron);
  assert.equal(packages['node_modules/electron'].version, electron);
});

test('the full-width transparent band is configured before first paint', () => {
  const win = createWindow();
  const opts = win.options;
  for (const [key, value] of Object.entries(bounds)) assert.equal(opts[key], value);
  for (const key of ['show', 'frame', 'thickFrame', 'hasShadow', 'roundedCorners',
    'resizable', 'minimizable', 'maximizable', 'fullscreenable', 'focusable']) {
    assert.equal(opts[key], false, key);
  }
  assert.equal(opts.transparent, true);
  if (process.platform === 'win32') {
    assert.equal(Math.trunc(opts.opacity * 255), 254, 'keep the band below native opaque alpha');
  } else {
    assert.equal(opts.opacity, undefined);
  }
  assert.equal(opts.backgroundColor, '#00000000');
  assert.equal(opts.skipTaskbar, true);
  assert.equal(opts.title, '');
  assert.equal(opts.type, process.platform === 'darwin' ? 'panel' : undefined);
  assert.equal(opts.backgroundMaterial, undefined);
  assert.equal(opts.webPreferences.backgroundThrottling, false);
  assert.equal(opts.webPreferences.contextIsolation, true);
  assert.equal(opts.webPreferences.nodeIntegration, false);
  let prevented = false;
  win.emit('page-title-updated', { preventDefault() { prevented = true; } });
  assert.ok(prevented);
  const expected = [['removeMenu']];
  if (process.platform === 'darwin') expected.push(['hiddenInMissionControl', true]);
  expected.push(['top', true, 'screen-saver'], ['ignore', true]);
  assert.deepEqual(win.calls, expected);
});

test('tray and second-instance requests wait for first paint and never steal focus', () => {
  const win = createWindow();
  win.calls.length = 0;
  showPetWindow(win);
  assert.equal(win.visible, false);
  win.emit('ready-to-show');
  showPetWindow(win);
  win.emit('blur');
  assert.deepEqual(win.calls, [['showInactive']]);
  win.visible = false;
  showPetWindow(win);
  assert.deepEqual(win.calls, [['showInactive'], ['showInactive']]);
});

test('chat focus survives blur and restores taskbar exclusion without touching the frame or mouse', () => {
  const win = createWindow();
  win.emit('ready-to-show');
  win.calls.length = 0;
  for (let n = 0; n < 2; n++) {
    setPetChatFocusable(win, true, 'win32');
    win.emit('blur');
    assert.ok(win.focusable && win.skipTaskbar);
    setPetChatFocusable(win, false, 'win32');
    assert.ok(!win.focusable && win.skipTaskbar);
    assert.deepEqual(win.calls.splice(0), [
      ['focusable', true], ['skip', true], ['focus'], ['focusable', false],
    ]);
  }
});

test('an early chat shortcut only activates a live, painted window if chat is still open', () => {
  for (const closeChat of [true, false]) {
    const win = createWindow();
    setPetChatFocusable(win, true, 'win32');
    if (closeChat) setPetChatFocusable(win, false, 'win32');
    assert.ok(!win.calls.some(([call]) => call === 'focus'));
    win.calls.length = 0;
    win.emit('ready-to-show');
    assert.deepEqual(win.calls, closeChat ? [['showInactive']] : [['showInactive'], ['focus']]);
  }
  const closed = createWindow();
  closed.destroyed = true;
  closed.calls.length = 0;
  closed.emit('ready-to-show');
  showPetWindow(closed);
  showPetWindow(null);
  setPetChatFocusable(closed, true, 'win32');
  assert.deepEqual(closed.calls, []);
});
