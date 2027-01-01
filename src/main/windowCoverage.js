const { execFile } = require('node:child_process');

function desktopSession(platform = process.platform, env = process.env) {
  if (platform === 'win32' || platform === 'darwin') return platform;
  if (platform !== 'linux') return 'unsupported';
  if (env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE?.toLowerCase() === 'wayland') return 'wayland';
  return env.DISPLAY ? 'x11' : 'unsupported';
}

// Win32 and X11 use physical coordinates. Convert the monitor or window
// centre on its own display, not using the primary display's scale factor.
function displayAt(screen, x, y) {
  const point = screen.screenToDipPoint({ x: Math.round(x), y: Math.round(y) });
  return screen.getDisplayNearestPoint(point).id;
}

function windowsCoverage(screen, koffi = require('koffi')) {
  const user = koffi.load('user32.dll');
  const foreground = user.func('uintptr_t __stdcall GetForegroundWindow()');
  const first = user.func('uintptr_t __stdcall GetTopWindow(uintptr_t)');
  const next = user.func('uintptr_t __stdcall GetWindow(uintptr_t, uint32_t)');
  const visible = user.func('int __stdcall IsWindowVisible(uintptr_t)');
  const iconic = user.func('int __stdcall IsIconic(uintptr_t)');
  const zoomed = user.func('int __stdcall IsZoomed(uintptr_t)');
  const owner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void *)');
  const style = user.func('int32_t __stdcall GetWindowLongW(uintptr_t, int)');
  const className = user.func('int __stdcall GetClassNameW(uintptr_t, void *, int)');
  const monitor = user.func('uintptr_t __stdcall MonitorFromWindow(uintptr_t, uint32_t)');
  const monitorInfo = user.func('int __stdcall GetMonitorInfoW(uintptr_t, void *)');
  let attribute;
  try {
    attribute = koffi.load('dwmapi.dll').func('int32_t __stdcall DwmGetWindowAttribute(uintptr_t, uint32_t, void *, uint32_t)');
  } catch { /* Without cloaking information, only trust the foreground window. */ }

  const pid = new Uint32Array(1), cloaked = new Uint32Array(1);
  const name = Buffer.alloc(512), info = new Int32Array(10);
  const shell = /^(Progman|WorkerW|Shell_(Secondary)?TrayWnd|MultitaskingViewFrame|TaskSwitcherWnd|NotifyIconOverflowWindow)$/i;
  return ({ includeMaximized, maximizedMode, hideScope }, isFull) => {
    const active = foreground();
    const hits = new Set();
    function inspect(win) {
      const focused = win === active;
      if (!(focused && isFull) && !(includeMaximized && zoomed(win))) return;
      if (!visible(win) || iconic(win) || !owner(win, pid) || pid[0] === process.pid) return;
      // WS_CHILD / WS_EX_TOOLWINDOW. Never query titles or application content.
      if ((style(win, -16) & 0x40000000) || (style(win, -20) & 0x80)) return;
      const length = className(win, name, name.length / 2);
      if (!length || shell.test(name.toString('utf16le', 0, length * 2))) return;
      // Off-desktop windows retain WS_VISIBLE. DWM cloaks them, including
      // windows hidden by the shell on a different virtual desktop.
      if (attribute) {
        const result = attribute(win, 14, cloaked, cloaked.byteLength); // DWMWA_CLOAKED
        if (result === 0 ? cloaked[0] : !focused) return;
      }
      const display = monitor(win, 0); // Ignore windows completely off-screen.
      info[0] = info.byteLength;
      if (!display || !monitorInfo(display, info)) return;
      hits.add(displayAt(screen, (info[1] + info[3]) / 2, (info[2] + info[4]) / 2));
    }
    if (active) inspect(active);
    if (attribute && includeMaximized && maximizedMode === 'visible') {
      const limit = hideScope === 'all' ? 1 : screen.getAllDisplays().length;
      const seen = new Set();
      // The z-order may change during enumeration. Avoid repeated HWNDs.
      for (let win = first(0); win && !seen.has(win) && seen.size < 2048 && hits.size < limit; win = next(win, 2)) {
        seen.add(win);
        if (win !== active) inspect(win);
      }
    }
    return [...hits];
  };
}

function runX11(command, ...args) {
  return new Promise(resolve => {
    execFile(command, args, { timeout: 1000, maxBuffer: 65536, env: { ...process.env, LC_ALL: 'C' } },
      (error, text) => resolve(error ? '' : text));
  });
}

function x11Coverage(screen, run = runX11) {
  let cursor = 0, desktop;
  const maximized = new Map();
  async function locate(id) {
    const geometry = await run('xwininfo', '-id', id, '-stats');
    const x = geometry.match(/^\s*Absolute upper-left X:\s*(-?\d+)/m)?.[1];
    const y = geometry.match(/^\s*Absolute upper-left Y:\s*(-?\d+)/m)?.[1];
    const w = geometry.match(/^\s*Width:\s*(\d+)/m)?.[1];
    const h = geometry.match(/^\s*Height:\s*(\d+)/m)?.[1];
    if (!w || !h || !x || !y) return true; // xwininfo is optional: global fallback.
    return displayAt(screen, Number(x) + w / 2, Number(y) + h / 2);
  }

  return async ({ includeMaximized, maximizedMode, hideScope }) => {
    const scan = includeMaximized && maximizedMode === 'visible';
    const root = await run('xprop', '-root', '_NET_ACTIVE_WINDOW',
      ...(scan ? ['_NET_CURRENT_DESKTOP', '_NET_CLIENT_LIST_STACKING'] : []));
    const active = root.match(/_NET_ACTIVE_WINDOW[^\n]*?\b(0x[\da-f]+)/i)?.[1];
    const current = root.match(/_NET_CURRENT_DESKTOP[^=\n]*=\s*(\d+)/)?.[1];
    const stack = root.match(/_NET_CLIENT_LIST_STACKING[^\n]*/)?.[0];
    const windows = new Set(stack?.match(/0x[\da-f]+/ig)?.reverse() || []);
    if (!scan || current === undefined || current !== desktop) maximized.clear();
    desktop = current;
    for (const id of maximized.keys()) if (!windows.has(id)) maximized.delete(id);
    const ids = new Set();
    if (Number(active)) ids.add(active);
    if (scan && current !== undefined && windows.size) {
      // Bound process creation even with hundreds of open windows. Refresh
      // known hits first and rotate through the remainder across polls.
      for (const id of [...maximized.keys()].slice(0, 2)) ids.add(id);
      const list = [...windows];
      const budget = 5;
      for (let i = 0; i < list.length && ids.size < budget; i++) {
        ids.add(list[cursor++ % list.length]);
      }
    }
    const perDisplay = hideScope === 'display' && screen.getAllDisplays().length > 1;
    const hits = new Set();
    await Promise.all([...ids].map(async id => {
      const state = await run('xprop', '-id', id, '_NET_WM_STATE', '_NET_WM_PID', '_NET_WM_DESKTOP', '_NET_WM_WINDOW_TYPE');
      const pid = state.match(/_NET_WM_PID[^=\n]*=\s*(\d+)/)?.[1];
      const space = state.match(/_NET_WM_DESKTOP[^=\n]*=\s*(\d+)/)?.[1];
      maximized.delete(id);
      if (Number(pid) === process.pid || /\b_NET_WM_STATE_HIDDEN\b/.test(state) ||
          /\b_NET_WM_WINDOW_TYPE_(DESKTOP|DOCK|MENU|SPLASH|NOTIFICATION|TOOLBAR|UTILITY)\b/.test(state)) return;
      if (id !== active && space !== current && space !== '4294967295') return;
      const full = id === active && /\b_NET_WM_STATE_FULLSCREEN\b/.test(state);
      const zoomed = includeMaximized && /\b_NET_WM_STATE_MAXIMIZED_HORZ\b/.test(state) &&
        /\b_NET_WM_STATE_MAXIMIZED_VERT\b/.test(state);
      if (!full && !zoomed) return;
      const hit = perDisplay ? await locate(id) : true;
      if (scan && zoomed) maximized.set(id, hit);
      hits.add(hit);
    }));
    for (const hit of maximized.values()) hits.add(hit);
    return hits.has(true) ? true : [...hits];
  };
}

// The update prompt still uses the original foreground-only probe. A boolean
// means the system knows a window is fullscreen but cannot map its display.
function createWindowCoverage({ screen, foregroundFullscreen, spaces, session = desktopSession() }) {
  if (session === 'x11') {
    // Async checks from a previous configuration must not repopulate the
    // rotating cache after a scope change or a disable/enable.
    let cycle, probe;
    return options => {
      if (cycle !== options) {
        cycle = options;
        probe = x11Coverage(screen);
      }
      return probe(options);
    };
  }
  let windows;
  return async options => {
    if (session === 'darwin') {
      const displays = spaces();
      return displays.length ? displays : foregroundFullscreen();
    }
    if (session !== 'win32') return false;
    const full = await foregroundFullscreen();
    try {
      return (windows ??= windowsCoverage(screen))(options, full);
    } catch { return full; }
  };
}

module.exports = { desktopSession, createWindowCoverage, windowsCoverage, x11Coverage };
