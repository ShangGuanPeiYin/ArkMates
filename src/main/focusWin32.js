const path = require('node:path');
const { getForegroundWindowInfo } = require('./windowHelper');

const BROWSER_PROCESSES = new Set([
  'chrome', 'msedge', 'firefox', 'brave', 'vivaldi', 'opera', 'arc',
  'quark', 'qqbrowser', '360chrome', '360se', 'sogouexplorer', 'maxthon',
  'liebao', 'waterfox', 'librewolf', 'floorp', 'zen', 'thorium', 'whale',
  'yandex', 'safari', 'google chrome', 'microsoft edge',
]);

const IGNORED_HOSTS = new Set([
  'antigravity', 'code', 'code - insiders', 'visual studio code', 'cursor',
  'windowsterminal', 'openconsole', 'powershell', 'pwsh', 'cmd', 'conhost',
  'devenv', 'idea64', 'webstorm64', 'pycharm64', 'goland64', 'clion64',
  'arkmates', 'terminal', 'iterm2', 'wezterm-gui', 'alacritty', 'kitty',
]);

const SHELL_PROCESSES = new Set([
  'explorer', 'applicationframehost', 'shellexperiencehost', 'searchhost',
  'textinputhost', 'startmenuexperiencehost', 'lockapp', 'systemsettings',
  'nvidia overlay', 'dwm',
]);

function cleanProcName(name) {
  return String(name || '').trim().replace(/\.exe$/i, '').toLowerCase();
}

function isBrowserProcess(processName) {
  return BROWSER_PROCESSES.has(cleanProcName(processName));
}

function isIgnoredHost(processName, pid, selfPid = process.pid) {
  if (Number.isInteger(pid) && pid > 0 && pid === selfPid) return true;
  const clean = cleanProcName(processName);
  if (!clean) return false;
  return IGNORED_HOSTS.has(clean);
}

let winApi = null;
function loadWin32(koffi = require('koffi')) {
  if (winApi) return winApi;
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()');
  const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(uintptr_t, void *, int)');
  const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void *)');
  const IsWindow = user32.func('int __stdcall IsWindow(uintptr_t)');
  const IsWindowVisible = user32.func('int __stdcall IsWindowVisible(uintptr_t)');
  const IsIconic = user32.func('int __stdcall IsIconic(uintptr_t)');
  const GetWindowLongW = user32.func('int32_t __stdcall GetWindowLongW(uintptr_t, int)');
  const EnumWindows = user32.func('int __stdcall EnumWindows(void *, intptr_t)');
  const ShowWindowAsync = user32.func('int __stdcall ShowWindowAsync(uintptr_t, int)');
  const SetForegroundWindow = user32.func('int __stdcall SetForegroundWindow(uintptr_t)');
  const keybd_event = user32.func('void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)');
  const OpenProcess = kernel32.func('uintptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
  const QueryFullProcessImageNameW = kernel32.func('int __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, void *, void *)');
  const CloseHandle = kernel32.func('int __stdcall CloseHandle(uintptr_t)');

  const EnumWindowsProc = koffi.pointer(koffi.proto('int __stdcall EnumWindowsProc(uintptr_t, intptr_t)'));
  let activeEnumResults = null;
  let activeIncludeMinimized = false;
  const enumCallback = koffi.register((hwnd) => {
    if (!activeEnumResults) return 0;
    if (hwnd && IsWindowVisible(hwnd) && (activeIncludeMinimized || !IsIconic(hwnd))) {
      const style = GetWindowLongW(hwnd, -16);
      const exStyle = GetWindowLongW(hwnd, -20);
      // Exclude WS_CHILD (0x40000000) and WS_EX_TOOLWINDOW (0x80)
      if ((style & 0x40000000) === 0 && (exStyle & 0x80) === 0) {
        const info = inspectWindow(hwnd);
        if (info && (info.title || info.processName)) activeEnumResults.push(info);
      }
    }
    return 1;
  }, EnumWindowsProc);

  const titleBuf = Buffer.alloc(1024);
  const exeBuf = Buffer.alloc(1024);
  const pidArr = new Uint32Array(1);
  const lenArr = new Uint32Array(1);

  function inspectWindow(hwnd) {
    if (!hwnd || !IsWindow(hwnd) || !IsWindowVisible(hwnd)) return null;
    const chars = GetWindowTextW(hwnd, titleBuf, 512);
    const title = chars > 0 ? titleBuf.toString('utf16le', 0, chars * 2) : '';
    pidArr[0] = 0;
    GetWindowThreadProcessId(hwnd, pidArr);
    const pid = pidArr[0];
    let exePath = '';
    let processName = '';
    if (pid) {
      const hProc = OpenProcess(0x1000, 0, pid);
      if (hProc) {
        try {
          lenArr[0] = 512;
          if (QueryFullProcessImageNameW(hProc, 0, exeBuf, lenArr) && lenArr[0] > 0) {
            exePath = exeBuf.toString('utf16le', 0, lenArr[0] * 2);
            processName = path.basename(exePath, path.extname(exePath));
          }
        } finally {
          CloseHandle(hProc);
        }
      }
    }
    return { hwnd, pid, processName, exePath, title };
  }

  function probeForeground() {
    const hwnd = GetForegroundWindow();
    return hwnd ? inspectWindow(hwnd) : null;
  }

  function probeVisibleWindows(includeMinimized = false) {
    const results = [];
    activeEnumResults = results;
    activeIncludeMinimized = Boolean(includeMinimized);
    try {
      EnumWindows(enumCallback, 0);
    } finally {
      activeEnumResults = null;
      activeIncludeMinimized = false;
    }
    return results;
  }

  function dismissWindow(target, verifyTitle) {
    const hwnd = target?.hwnd;
    if (!hwnd) return { closed: false, reason: 'no-hwnd' };
    const live = inspectWindow(hwnd);
    if (!live) return { closed: false, reason: 'window-gone' };
    if (isIgnoredHost(live.processName, live.pid)) return { closed: false, reason: 'ignored-host' };
    if (typeof verifyTitle === 'function' && !verifyTitle(live.title, live.processName)) {
      return { closed: false, reason: 'title-changed' };
    }
    if (isBrowserProcess(live.processName)) {
      SetForegroundWindow(hwnd);
      // VK_CONTROL = 0x11, 'W' = 0x57, KEYEVENTF_KEYUP = 0x0002
      keybd_event(0x11, 0, 0, 0);
      keybd_event(0x57, 0, 0, 0);
      keybd_event(0x57, 0, 2, 0);
      keybd_event(0x11, 0, 2, 0);
      return { closed: true, method: 'close-tab' };
    }
    // SW_MINIMIZE = 6
    ShowWindowAsync(hwnd, 6);
    return { closed: true, method: 'minimize' };
  }

  winApi = { probeForeground, probeVisibleWindows, inspectWindow, dismissWindow };
  return winApi;
}

function summarizeRunningApps(windows, selfPid = process.pid) {
  const byKey = new Map();
  for (const win of Array.isArray(windows) ? windows : []) {
    if (!win || !win.processName) continue;
    if (isIgnoredHost(win.processName, win.pid, selfPid)) continue;
    const key = cleanProcName(win.processName);
    if (!key || SHELL_PROCESSES.has(key)) continue;
    const title = String(win.title || '').trim();
    const existing = byKey.get(key);
    if (!existing) {
      const raw = String(win.processName).trim();
      byKey.set(key, {
        processName: /\.exe$/i.test(raw) ? raw : `${raw}.exe`,
        title,
      });
    } else if (!existing.title && title) {
      existing.title = title;
    }
  }
  return [...byKey.values()].sort((a, b) => a.processName.localeCompare(b.processName, 'en', { sensitivity: 'base' }));
}

function createFocusWindowDriver(platform = process.platform) {
  if (platform === 'win32') {
    try {
      const api = loadWin32();
      return {
        probe: async () => api.probeForeground(),
        probeVisible: async () => api.probeVisibleWindows(false),
        listApps: async () => summarizeRunningApps(api.probeVisibleWindows(true)),
        dismiss: async (target, verifyTitle) => api.dismissWindow(target, verifyTitle),
      };
    } catch {
      // Fall back to portable foreground window query if koffi fails.
    }
  }
  return {
    probe: async () => {
      const info = await getForegroundWindowInfo();
      return info ? { hwnd: 0, pid: 0, processName: info.processName || '', title: info.title || '' } : null;
    },
    probeVisible: async () => [],
    listApps: async () => [],
    dismiss: async () => ({ closed: false, reason: 'unsupported-platform' }),
  };
}

module.exports = {
  BROWSER_PROCESSES,
  IGNORED_HOSTS,
  SHELL_PROCESSES,
  cleanProcName,
  isBrowserProcess,
  isIgnoredHost,
  summarizeRunningApps,
  createFocusWindowDriver,
};
