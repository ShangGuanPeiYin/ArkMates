// Shared by the automatic update prompt and the optional pet visibility check.
let checkWindows;
let checkMac;

function windowsProbe() {
  const user = require('koffi').load('user32.dll');
  const foreground = user.func('uintptr_t __stdcall GetForegroundWindow()');
  const owner = user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void *)');
  const className = user.func('int __stdcall GetClassNameW(uintptr_t, void *, int)');
  const minimized = user.func('int __stdcall IsIconic(uintptr_t)');
  const maximized = user.func('int __stdcall IsZoomed(uintptr_t)');
  const style = user.func('int32_t __stdcall GetWindowLongW(uintptr_t, int)');
  const clientRect = user.func('int __stdcall GetClientRect(uintptr_t, void *)');
  const toScreen = user.func('int __stdcall ClientToScreen(uintptr_t, void *)');
  const monitor = user.func('uintptr_t __stdcall MonitorFromWindow(uintptr_t, uint32_t)');
  const monitorInfo = user.func('int __stdcall GetMonitorInfoW(uintptr_t, void *)');
  return (includeMaximized = false) => {
    const win = foreground();
    const pid = new Uint32Array(1);
    if (!win || minimized(win) || !owner(win, pid) || pid[0] === process.pid) return false;
    const name = Buffer.alloc(512);
    const length = className(win, name, name.length / 2);
    if (!length || /^(Progman|WorkerW|Shell_(Secondary)?TrayWnd)$/i.test(name.toString('utf16le', 0, length * 2))) {
      return false;
    }
    if (includeMaximized && maximized(win)) return true;
    // A maximized framed window can extend past the monitor's edges.
    // Browsers can retain the zoom flag when switching to borderless F11.
    const WS_CAPTION = 0x00c00000;
    if (maximized(win) && (style(win, -16) & WS_CAPTION) === WS_CAPTION) return false;

    // Keep both rectangles in native screen coordinates. Mixing Win32 and
    // Electron DIP origins would misclassify monitors with different DPI.
    const display = monitor(win, 0);
    const info = new Int32Array(10); // MONITORINFO, including rcMonitor and rcWork
    info[0] = info.byteLength;
    const rect = new Int32Array(4);
    if (!display || !monitorInfo(display, info) || !clientRect(win, rect)) return false;
    if (!toScreen(win, rect) || !toScreen(win, rect.subarray(2))) return false;
    return rect[0] <= info[1] && rect[1] <= info[2] && rect[2] >= info[3] && rect[3] >= info[4];
  };
}

function macProbe() {
  // Read the active app's system presentation flags via our own NSApplication.
  // This avoids Accessibility, Apple Events and screen capture permissions.
  const objc = require('koffi').load('/usr/lib/libobjc.A.dylib');
  const getClass = objc.func('uintptr_t objc_getClass(const char *)');
  const selector = objc.func('uintptr_t sel_registerName(const char *)');
  const send = objc.func('uintptr_t objc_msgSend(uintptr_t, uintptr_t)');
  const app = send(getClass('NSApplication'), selector('sharedApplication'));
  const options = selector('currentSystemPresentationOptions');
  const fullScreen = 1 << 10;
  const hideDockAndMenu = (1 << 1) | (1 << 3);
  return () => {
    const flags = Number(send(app, options));
    return Boolean(flags & fullScreen) || (flags & hideDockAndMenu) === hideDockAndMenu;
  };
}

// Only the worker calls SkyLight. AppKit presentation flags stay on its UI thread.
function macActiveSpaceProbe() {
  const sky = require('koffi').load('/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/SkyLight');
  const main = sky.func('int CGSMainConnectionID()');
  const activeSpace = sky.func('uint64_t CGSGetActiveSpace(int)');
  const spaceType = sky.func('int CGSSpaceGetType(int, uint64_t)');
  const cid = main();
  return () => spaceType(cid, activeSpace(cid)) === 4;
}

function macDisplayProbe() {
  const koffi = require('koffi');
  const sky = koffi.load('/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/SkyLight');
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  const colorSync = koffi.load('/System/Library/Frameworks/ColorSync.framework/ColorSync');
  const main = sky.func('int CGSMainConnectionID()');
  const copyManagedDisplaySpaces = sky.func('void *CGSCopyManagedDisplaySpaces(int)');
  const arrayCount = cf.func('long CFArrayGetCount(void *)');
  const arrayValue = cf.func('void *CFArrayGetValueAtIndex(void *, long)');
  const dictGetValue = cf.func('void *CFDictionaryGetValue(void *, void *)');
  const stringCreate = cf.func('void *CFStringCreateWithCString(void *, const char *, uint32_t)');
  const stringGetCString = cf.func('bool CFStringGetCString(void *, char *, long, uint32_t)');
  const numberGetValue = cf.func('bool CFNumberGetValue(void *, int, void *)');
  const release = cf.func('void CFRelease(void *)');
  const uuidCreateString = cf.func('void *CFUUIDCreateString(void *, void *)');
  const displayUUID = colorSync.func('void *CGDisplayCreateUUIDFromDisplayID(uint32_t)');
  const cid = main();
  const keyDisplayIdentifier = stringCreate(null, 'Display Identifier', 0x08000100);
  const keyCurrentSpace = stringCreate(null, 'Current Space', 0x08000100);
  const keyType = stringCreate(null, 'type', 0x08000100);

  function cString(ptr, buffer) {
    if (!ptr) return '';
    try {
      if (!stringGetCString(ptr, buffer, buffer.length, 0x08000100)) return '';
      const end = buffer.indexOf(0);
      return buffer.toString('utf8', 0, end < 0 ? buffer.length : end);
    } catch {
      return '';
    }
  }

  return (displayIds = []) => {
    // Only a successfully decoded Space can confirm that a connected screen
    // has left full screen. Disconnected displays are absent from this set.
    const unknown = new Set(displayIds);
    const uuidToDisplay = new Map();
    for (const id of unknown) {
      try {
        const uuid = displayUUID(id);
        if (!uuid) continue;
        let text;
        try { text = uuidCreateString(null, uuid); } finally { release(uuid); }
        if (!text) continue;
        const key = cString(text, Buffer.alloc(128));
        release(text);
        if (key) uuidToDisplay.set(key, id);
      } catch { /* Ignore a single display that cannot be resolved. */ }
    }
    if (!uuidToDisplay.size) return { displays: [], unknown: [...unknown] };
    const spaces = copyManagedDisplaySpaces(cid);
    if (!spaces) throw new Error('Unable to read managed display Spaces');
    const displays = [];
    try {
      const count = Number(arrayCount(spaces));
      for (let i = 0; i < count; i++) {
        const info = arrayValue(spaces, i);
        if (!info) continue;
        const current = dictGetValue(info, keyCurrentSpace);
        if (!current) continue;
        const type = dictGetValue(current, keyType);
        if (!type) continue;
        const value = new Int32Array(1);
        if (!numberGetValue(type, 9, value) || (value[0] !== 0 && value[0] !== 4)) continue;
        const identifier = dictGetValue(info, keyDisplayIdentifier);
        if (!identifier) continue;
        const id = uuidToDisplay.get(cString(identifier, Buffer.alloc(128)));
        if (id === undefined) continue;
        unknown.delete(id);
        if (value[0] === 4) displays.push(id);
      }
    } finally {
      release(spaces);
    }
    return { displays, unknown: [...unknown] };
  };
}

let checkMacDisplays, checkActiveSpace;
function readMacSpaces(displayIds = []) {
  let active = false;
  let state = { displays: [], unknown: displayIds };
  if (process.platform === 'darwin') {
    // macOS may expose one set of private symbols without the other.
    try { active = (checkActiveSpace ??= macActiveSpaceProbe())(); } catch { /* AppKit fallback */ }
    try { state = (checkMacDisplays ??= macDisplayProbe())(displayIds); } catch { /* Retry next poll */ }
  }
  return { active, ...state };
}

function xprop(...args) {
  return new Promise(resolve => {
    require('node:child_process').execFile('xprop', args, { timeout: 1000, maxBuffer: 8192 },
      (error, result) => resolve(error ? '' : result));
  });
}

async function isFullscreen({ platform = process.platform, activeSpace = false, includeMaximized = false } = {}) {
  try {
    if (platform === 'win32') return (checkWindows ??= windowsProbe())(includeMaximized);
    if (platform === 'darwin') return activeSpace || (checkMac ??= macProbe())();
    const { DISPLAY, WAYLAND_DISPLAY, XDG_SESSION_TYPE } = process.env;
    if (platform !== 'linux' || !DISPLAY || WAYLAND_DISPLAY || XDG_SESSION_TYPE?.toLowerCase() === 'wayland') {
      return false;
    }
    const root = await xprop('-root', '_NET_ACTIVE_WINDOW');
    const id = root.match(/\b0x[0-9a-f]+\b/i)?.[0];
    if (!id || !Number(id)) return false;
    const state = await xprop('-id', id, '_NET_WM_STATE', '_NET_WM_PID');
    const owner = state.match(/_NET_WM_PID[^=]*=\s*(\d+)/)?.[1];
    return Number(owner) !== process.pid && /\b_NET_WM_STATE_FULLSCREEN\b/.test(state);
  } catch {
    // Native helpers and optional X11 tools can be unavailable.
    return false;
  }
}

module.exports = { isFullscreen, readMacSpaces };
