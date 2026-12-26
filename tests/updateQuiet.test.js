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
  return { check: module.exports.isFullscreen, spaces: module.exports.readMacSpaces, loads };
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
  assert.equal(await check({ includeMaximized: true }), true);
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

test('macOS maps each managed display and only reports its full-screen Spaces', () => {
  let serial = 1;
  const objects = new Map();
  const make = value => {
    const id = serial++;
    objects.set(id, value);
    return id;
  };
  const read = id => objects.get(id);
  const string = text => make({ kind: 'string', value: text });
  const number = value => make({ kind: 'number', value });
  const dictionary = entries => make({ kind: 'dict', value: new Map(entries) });
  const displayUuids = new Map([[1, 'UUID-1'], [2, 'UUID-2'], [3, 'UUID-3']]);
  const spaces = [
    { uuid: 'UUID-1', type: 4 },
    { uuid: 'UUID-2', type: 0 },
    { uuid: 'UUID-3', type: 4 },
  ];
  const info = spaces.map(space => dictionary([
    ['Display Identifier', string(space.uuid)],
    ['Current Space', dictionary([['type', number(space.type)]])],
  ]));
  const api = {
    CGSMainConnectionID: () => 7,
    CGSCopyManagedDisplaySpaces: () => make({ kind: 'array', value: info }),
    CFArrayGetCount: ptr => read(ptr).value.length,
    CFArrayGetValueAtIndex: (ptr, index) => read(ptr).value[index],
    CFDictionaryGetValue: (ptr, key) => {
      const dict = read(ptr);
      const name = read(key);
      return dict?.value.get(name?.value) || 0;
    },
    CFStringCreateWithCString: (_allocator, text) => string(text),
    CFStringGetCString: (ptr, buffer) => {
      const value = read(ptr);
      if (value?.kind !== 'string') return false;
      buffer.fill(0);
      buffer.write(value.value, 0, 'utf8');
      return true;
    },
    CFNumberGetValue: (ptr, type, out) => {
      const value = read(ptr);
      if (value?.kind !== 'number') return false;
      out[0] = value.value;
      return true;
    },
    CFRelease: ptr => { objects.delete(ptr); },
    CGDisplayCreateUUIDFromDisplayID: id => displayUuids.has(id)
      ? make({ kind: 'uuid', value: displayUuids.get(id) }) : 0,
    CFUUIDCreateString: (_allocator, ptr) => string(read(ptr).value),
  };
  const { spaces: snapshot } = probe('darwin', api);
  const displays = ids => snapshot(ids).displays;
  assert.deepEqual([...displays([1, 2, 3])], [1, 3]);
  assert.deepEqual([...displays([2])], []);
  assert.deepEqual([...displays([1, 2])], [1]);
  assert.deepEqual([...displays([1, 99])], [1]);
  assert.deepEqual([...displays([])], []);
  assert.deepEqual([...snapshot([1, 99]).unknown], [99]);
  displayUuids.delete(1);
  assert.deepEqual([...snapshot([1, 2, 3]).unknown], [1]);
  read(info[2]).value.delete('Current Space');
  assert.deepEqual([...snapshot([1, 2, 3]).unknown], [1, 3]);
  displayUuids.clear();
  assert.deepEqual([...snapshot([1, 2, 3]).unknown], [1, 2, 3]);
});

test('macOS active Space is sampled by the worker even without display mapping APIs', async () => {
  let calls = 0;
  const { check, spaces, loads } = probe('darwin', {
    CGSMainConnectionID: () => 7,
    CGSGetActiveSpace: () => { calls++; return 2; },
    CGSSpaceGetType: () => 4,
  });
  assert.equal(await check({ activeSpace: true }), true);
  assert.deepEqual(loads, []);
  const snapshot = spaces([1]);
  assert.equal(snapshot.active, true);
  assert.deepEqual([...snapshot.unknown], [1]);
  assert.equal(await check({ activeSpace: snapshot.active }), true);
  assert.equal(await check({ activeSpace: false }), false);
  assert.equal(calls, 1);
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
