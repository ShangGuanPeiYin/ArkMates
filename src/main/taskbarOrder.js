// Windows can promote Explorer's taskbar above a window already marked
// topmost. Only repair that inversion while a pet actually overlaps it.
function nativeApi() {
  const lib = require('koffi').load('user32.dll');
  const previous = lib.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)');
  const getClass = lib.func('int __stdcall GetClassNameW(uintptr_t, void*, int)');
  const visible = lib.func('int __stdcall IsWindowVisible(uintptr_t)');
  const getRect = lib.func('int __stdcall GetWindowRect(uintptr_t, void*)');
  const place = lib.func('int __stdcall SetWindowPos(uintptr_t, intptr_t, int, int, int, int, uint32_t)');
  const name = Buffer.alloc(128);
  return {
    above: h => previous(h, 3), // GW_HWNDPREV
    isTray(h) {
      const cls = name.toString('utf16le', 0, getClass(h, name, 64) * 2);
      return (cls === 'Shell_TrayWnd' || cls === 'Shell_SecondaryTrayWnd') && visible(h);
    },
    rect(h) {
      const rect = new Int32Array(4);
      return getRect(h, rect) ? rect : null;
    },
    // Keep unrelated windows above the tray in place. No focus, size,
    // position, owner order or taskbar settings are changed.
    raise: (h, after) => place(h, after || -1, 0, 0, 0, 0, 0x1 | 0x2 | 0x10 | 0x200),
  };
}

function restoreOrder(handle, api) {
  const seen = new Set();
  for (let h = api.above(handle); h && !seen.has(h) && seen.size < 128; h = api.above(h)) {
    seen.add(h);
    if (!api.isTray(h)) continue;
    const a = api.rect(handle), b = api.rect(h);
    if (!a || !b || a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3]) continue;
    const after = api.above(h);
    if (after !== handle) api.raise(handle, after);
    return;
  }
}

function watchTaskbar(win, overlaps) {
  if (process.platform !== 'win32' || !win.getNativeWindowHandle) return () => {};
  let timer, api;
  const stop = () => { clearTimeout(timer); timer = null; };
  function check() {
    stop();
    if (win.isDestroyed() || !win.isVisible() || !overlaps()) return;
    try {
      api ??= nativeApi();
      const raw = win.getNativeWindowHandle();
      restoreOrder(Number(raw.length === 8 ? raw.readBigUInt64LE() : raw.readUInt32LE()), api);
      timer = setTimeout(check, 300);
      timer.unref();
    } catch (error) {
      console.warn('Taskbar order check unavailable:', error.message);
    }
  }
  win.once('closed', stop);
  win.on('hide', stop);
  win.on('show', check);
  return () => { if (!timer) check(); };
}
module.exports = { watchTaskbar, restoreOrder };
