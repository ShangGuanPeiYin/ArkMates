const test = require('node:test');
const assert = require('node:assert/strict');
const { createFullscreenWatch } = require('../src/main/fullscreenPets');
const { desktopSession, createWindowCoverage, windowsCoverage, x11Coverage } = require('../src/main/windowCoverage');

const visible = { includeMaximized: true, maximizedMode: 'visible', hideScope: 'display' };
const screen = {
  getAllDisplays: () => [{ id: 1 }, { id: 2 }],
  screenToDipPoint: ({ x, y }) => ({ x: x < 0 ? x / 2 : x, y }),
  getDisplayNearestPoint: ({ x }) => ({ id: x < 0 ? 2 : 1 }),
};

function winProbe(windows, options = {}) {
  const api = {
    GetForegroundWindow: () => 1,
    GetTopWindow: () => 1,
    GetWindow: (hwnd, cmd) => {
      assert.equal(cmd, 2);
      return hwnd < windows.length ? hwnd + 1 : 1; // Reordering can return an HWND twice.
    },
    IsZoomed: hwnd => windows[hwnd - 1].max !== false,
    IsWindowVisible: hwnd => !windows[hwnd - 1].invisible,
    IsIconic: hwnd => !!windows[hwnd - 1].minimized,
    GetWindowThreadProcessId(hwnd, pid) {
      pid[0] = windows[hwnd - 1].owner ?? process.pid + 1;
      return 1;
    },
    GetClassNameW: (hwnd, name) => name.write(windows[hwnd - 1].name || 'Editor', 'utf16le') / 2,
    GetWindowLongW: (hwnd, kind) => windows[hwnd - 1][kind === -16 ? 'style' : 'exStyle'] || 0,
    DwmGetWindowAttribute(hwnd, attr, out, bytes) {
      assert.equal(attr, 14);
      assert.equal(bytes, 4);
      out[0] = windows[hwnd - 1].cloaked || 0;
      return windows[hwnd - 1].unknown ? -1 : 0;
    },
    MonitorFromWindow: hwnd => windows[hwnd - 1].monitor ?? 2,
    GetMonitorInfoW(display, info) {
      assert.equal(info[0], 40);
      info.set(display === 2 ? [-2560, -140, 0, 1300] : [0, 0, 1600, 900], 1);
      return 1;
    },
  };
  const koffi = {
    load(name) {
      if (name === 'dwmapi.dll' && options.noDwm) throw new Error('unavailable');
      return { func: sig => api[sig.match(/(\w+)\(/)[1]] };
    },
  };
  return windowsCoverage(options.screen || screen, koffi);
}

test('Windows: background maximized apps count only in visible mode and map by native monitor centre', () => {
  const windows = [{ max: false, monitor: 1 }, {}, {}];
  const seen = [];
  const probe = winProbe(windows, { screen: {
    ...screen, getDisplayNearestPoint: p => { seen.push(p); return screen.getDisplayNearestPoint(p); },
  } });
  assert.deepEqual(probe(visible, false), [2]);
  assert.deepEqual(seen[0], { x: -640, y: 580 });
  assert.deepEqual(probe({ ...visible, maximizedMode: 'foreground' }, false), []);
  assert.deepEqual(probe({ ...visible, includeMaximized: false }, false), []);
  assert.deepEqual(probe({ ...visible, includeMaximized: false }, true), [1]);
  assert.deepEqual(probe(visible, true), [1, 2]);
  windows[0].max = true;
  assert.deepEqual(probe({ ...visible, maximizedMode: 'foreground' }, false), [1]);
  assert.deepEqual(probe({ ...visible, hideScope: 'all' }, false), [1]);
});

test('Windows: hidden, minimized, shell, cloaked, offscreen, tool and own windows cannot suppress pets', () => {
  const windows = [
    { owner: process.pid }, { monitor: 0 }, { minimized: true }, { invisible: true },
    { cloaked: 2 }, { cloaked: 1 }, { unknown: true }, { exStyle: 0x80 }, { style: 0x40000000 },
    ...['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'WorkerW', 'Progman'].map(name => ({ name })),
  ];
  assert.deepEqual(winProbe(windows)(visible, false), []);
  const probe = winProbe([{ max: false }, {}], { noDwm: true });
  assert.deepEqual(probe(visible, false), []);
  assert.deepEqual(probe(visible, true), [2]);
});

function x11Fixture() {
  const states = new Map(), calls = [];
  const state = { desktop: 1, geometry: true };
  const run = async (cmd, ...args) => {
    calls.push([cmd, ...args]);
    if (args[0] === '-root') return [
      '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1',
      '_NET_CURRENT_DESKTOP(CARDINAL) = ' + state.desktop,
      '_NET_CLIENT_LIST_STACKING(WINDOW): window id # ' + [...states.keys()].join(', '),
    ].join('\n');
    const id = args[1];
    if (cmd === 'xwininfo') return state.geometry ?
      '  Absolute upper-left X:  ' + (id === '0x1' ? 0 : -1900) + '\n  Absolute upper-left Y:  0\n  Width: 1800\n  Height: 960' : '';
    return states.get(id) || '';
  };
  return { states, calls, state, probe: x11Coverage(screen, run) };
}

const max = '_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_HORZ, _NET_WM_STATE_MAXIMIZED_VERT\n';
const space = n => '_NET_WM_DESKTOP(CARDINAL) = ' + n + '\n';

test('X11: require two maximization axes, an eligible desktop and a mapped window', async () => {
  const { states, state, probe } = x11Fixture();
  states.set('0x2', max + space(1));
  assert.deepEqual(await probe(visible), [2]);
  assert.deepEqual(await probe({ ...visible, maximizedMode: 'foreground' }), []);
  for (const invalid of [
    max + space(0), max + space(1) + '_NET_WM_STATE_HIDDEN', max + space(1) + '_NET_WM_WINDOW_TYPE_DOCK',
    max + space(1) + '_NET_WM_PID(CARDINAL) = ' + process.pid, '_NET_WM_STATE_MAXIMIZED_VERT\n' + space(1),
  ]) {
    states.set('0x2', invalid);
    assert.deepEqual(await probe(visible), []);
  }
  states.set('0x1', '_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN');
  states.set('0x2', max + space(4294967295));
  assert.deepEqual((await probe(visible)).sort(), [1, 2]);
  assert.deepEqual(await probe({ ...visible, includeMaximized: false }), [1]);
  state.geometry = false;
  assert.equal(await probe(visible), true);
});

test('X11: a bounded rotation eventually finds other windows and drops stale desktop results', async () => {
  const { states, calls, state, probe } = x11Fixture();
  for (let i = 2; i < 32; i++) states.set('0x' + i.toString(16), space(1));
  states.set('0x2', max + space(1));
  let hit = false;
  for (let i = 0; i < 10; i++) {
    calls.length = 0;
    if ((await probe(visible)).includes(2)) hit = true;
    assert.ok(calls.filter(call => call[0] === 'xprop' && call[1] === '-id').length <= 5);
  }
  assert.ok(hit);
  state.desktop = 2;
  assert.deepEqual(await probe(visible), []);
  assert.deepEqual(await x11Coverage(screen, async () => '')(visible), []);
});

test('macOS uses known Space displays, falls back to presentation mode, and Wayland never runs X11', async () => {
  let spaces = [2];
  const read = createWindowCoverage({ session: 'darwin', spaces: () => spaces, foregroundFullscreen: () => true });
  assert.deepEqual(await read(visible), [2]);
  spaces = [];
  assert.equal(await read(visible), true);
  assert.equal(desktopSession('linux', { DISPLAY: ':0' }), 'x11');
  for (const env of [{ DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland' }, { XDG_SESSION_TYPE: 'Wayland' }]) {
    const session = desktopSession('linux', env);
    assert.equal(session, 'wayland');
    assert.equal(await createWindowCoverage({ session })(visible), false);
  }
  assert.equal(desktopSession('linux', {}), 'unsupported');
});

test('restore deadlines are independent, interrupted on re-entry and reset on a scope or enable change', async t => {
  let tick, delay;
  t.mock.method(global, 'setTimeout', (fn, ms) => {
    tick = fn;
    delay = ms;
    return { unref() { return this; } };
  });
  t.mock.method(global, 'clearTimeout', () => {});
  let displays = [1, 2];
  const changes = [];
  const watch = createFullscreenWatch((all, ids) => changes.push([all, ids]), () => displays);
  await watch.enable(true, { ...visible, restoreDelayMs: 1500 });
  displays = [2];
  await tick();
  assert.equal(delay, 800);
  displays = [];
  await tick();
  assert.equal(delay, 700);
  await tick();
  assert.deepEqual(changes, [[false, [1, 2]], [false, [2]]]);
  displays = [2];
  await tick();
  assert.equal(changes.length, 2);
  await watch.enable(true, { ...visible, hideScope: 'all', restoreDelayMs: 0 });
  assert.deepEqual(changes.at(-1), [true, []]);
  displays = [];
  await tick();
  assert.deepEqual(changes.at(-1), [false, []]);
  displays = [1];
  await watch.enable(true, { ...visible, restoreDelayMs: 3000 });
  displays = [];
  await tick();
  await tick();
  await tick();
  await tick();
  assert.equal(delay, 600);
  assert.deepEqual(changes.at(-1), [false, [1]]);
  await tick();
  assert.deepEqual(changes.at(-1), [false, []]);
  watch.enable(false);
});
