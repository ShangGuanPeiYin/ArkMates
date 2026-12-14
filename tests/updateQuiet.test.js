const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/main/updateQuiet'), 'utf8');
function probe(platform, api = {}, env = {}) {
  const module = {};
  const loads = [];
  function load(name) {
    loads.push(name);
    if (name === 'node:child_process') return api;
    return { load: () => ({ func: signature => api[signature.match(/(\w+)\(/)[1]] }) };
  }
  vm.runInNewContext(source, { Buffer, module, require: load, process: { pid: 13, platform, env } });
  return { check: module.exports.isFullscreen, loads };
}

test('Windows compares the native client and full monitor, including negative origins and mixed DPI', async () => {
  const win = { x: -2560, y: -140, w: 2560, h: 1440, pid: 42, name: 'game' };
  const { check, loads } = probe('win32', {
    GetForegroundWindow: () => 72,
    GetWindowThreadProcessId: (_, pid) => { pid[0] = win.pid; return 1; },
    GetClassNameW: (_, buf) => buf.write(win.name, 'utf16le') / 2,
    IsIconic: () => win.iconic,
    IsZoomed: () => win.zoomed,
    GetWindowLongW: () => win.style,
    GetClientRect: (_, rect) => { rect.set([0, 0, win.w, win.h]); return 1; },
    ClientToScreen: (_, point) => { point[0] += win.x; point[1] += win.y; return 1; },
    MonitorFromWindow: () => 5,
    GetMonitorInfoW: (monitor, info) => {
      if (monitor !== 5 || info[0] !== 40) return 0;
      info.set([-2560, -140, 0, 1300, -2560, -140, 0, 1240], 1);
      return 1;
    },
  });
  assert.deepEqual(loads, []);
  assert.equal(await check(), true);
  win.h = 1380;
  assert.equal(await check(), false);
  Object.assign(win, { h: 1440, zoomed: true, style: 0x00cf0000 });
  assert.equal(await check(), false);
  win.style = 0x80000000; // Borderless F11
  assert.equal(await check(), true);
  win.iconic = true;
  assert.equal(await check(), false);
  Object.assign(win, { iconic: false, pid: 13 });
  assert.equal(await check(), false);
  win.pid = 42;
  for (const name of ['WorkerW', 'Progman', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']) {
    win.name = name;
    assert.equal(await check(), false);
  }
  assert.deepEqual(loads, ['koffi']);
});

test('macOS checks presentation flags without querying window titles or Accessibility', async () => {
  let options = 0;
  const { check, loads } = probe('darwin', {
    objc_getClass: name => name,
    sel_registerName: name => name,
    objc_msgSend: (receiver, key) => {
      if (receiver === 'NSApplication' && key === 'sharedApplication') return 42;
      if (receiver === 42 && key === 'currentSystemPresentationOptions') return options;
      throw new Error('Unexpected selector');
    },
  });
  assert.equal(await check(), false);
  options = 1; // Auto-hide Dock alone
  assert.equal(await check(), false);
  options = 1025;
  assert.equal(await check(), true);
  options = 10;
  assert.equal(await check(), true);
  assert.deepEqual(loads, ['koffi']);
});

test('X11 only reads foreground window ID, fullscreen state and owner', async () => {
  const calls = [];
  let state = '_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN';
  const { check } = probe('linux', {
    execFile(command, args, opts, done) {
      calls.push([command, ...args].join(' '));
      done(null, args[0] === '-root' ? '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x123' : state);
    },
  }, { DISPLAY: ':0' });
  assert.equal(await check(), true);
  assert.deepEqual(calls, ['xprop -root _NET_ACTIVE_WINDOW', 'xprop -id 0x123 _NET_WM_STATE _NET_WM_PID']);
  state += '\n_NET_WM_PID(CARDINAL) = 13';
  assert.equal(await check(), false);
  state = '_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_MAXIMIZED_VERT';
  assert.equal(await check(), false);
});

test('headless, Wayland and unavailable desktop helpers degrade quietly', async () => {
  for (const env of [{}, { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0' },
    { DISPLAY: ':0', XDG_SESSION_TYPE: 'Wayland' }]) {
    const { check, loads } = probe('linux', {}, env);
    assert.equal(await check(), false);
    assert.deepEqual(loads, []);
  }
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.equal(await probe(platform, {}, { DISPLAY: ':0' }).check(), false);
  }
});
