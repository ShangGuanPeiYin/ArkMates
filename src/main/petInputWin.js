// Chromium can hide its input child on occlusion while the transparent band
// keeps painting. The non-focusable parent then eats WM_MOUSEACTIVATE clicks.
const INPUT_CLASS = 'Chrome_RenderWidgetHostHWND';
const SW_SHOWNOACTIVATE = 4;

function loadUser32() {
  const lib = require('koffi').load('user32.dll');
  return {
    find: lib.func('uintptr_t __stdcall FindWindowExW(uintptr_t, uintptr_t, str16, str16)'),
    visible: lib.func('int __stdcall IsWindowVisible(uintptr_t)'),
    show: lib.func('int __stdcall ShowWindow(uintptr_t, int)'),
  };
}

function createInputRepair(win, user32) {
  if (!user32 && (process.platform !== 'win32' || !win.getNativeWindowHandle)) return null;
  try {
    user32 ??= loadUser32();
    const handle = win.getNativeWindowHandle();
    const parent = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
    return () => {
      if (win.isDestroyed() || !win.isVisible() || win.isMinimized() ||
          win.webContents.isDestroyed() || win.webContents.isLoadingMainFrame()) return;
      // Resolve on each hit. Navigation can replace the HWND, and temporarily
      // leave both the old and new views attached. Never show an inactive view.
      const child = user32.find(parent, 0, INPUT_CLASS, null);
      if (!child || user32.visible(child) || user32.find(parent, child, INPUT_CLASS, null)) return;
      user32.show(child, SW_SHOWNOACTIVATE);
    };
  } catch (error) {
    console.warn('Windows pet input repair unavailable:', error.message);
    return null;
  }
}

module.exports = { createInputRepair };
