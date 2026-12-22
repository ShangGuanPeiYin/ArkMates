const path = require('node:path');

// A tray click or a second launch can arrive before the first composited frame.
const readyWindows = new WeakSet();

function showPetWindow(win) {
  if (!readyWindows.has(win) || win.isDestroyed() || win.isVisible()) return;
  win.showInactive();
}

function createPetBandWindow(BrowserWindow, bounds, visible = () => true) {
  // Electron #47946 / #47957. Let Chromium own the translucent HWND throughout
  // its lifetime. Even backgroundMaterial: 'none' can reset the glass margins.
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    title: '',
    // macOS: use an NSPanel so the pet does not activate the app, joins all
    // Spaces, and can float above full-screen apps.
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    transparent: true,
    // On Windows Electron otherwise drops WS_EX_LAYERED when a hit disables
    // click-through. Keep alpha one step below opaque so Chromium excludes
    // even a full-display pet surface from its native occlusion calculation.
    ...(process.platform === 'win32' ? { opacity: 254 / 255 } : {}),
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.removeMenu();
  win.on('page-title-updated', (event) => event.preventDefault());
  if (process.platform === 'darwin') win.setHiddenInMissionControl(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    readyWindows.add(win);
    if (visible()) showPetWindow(win);
    // The chat shortcut may have arrived while the first frame was pending.
    if (win.isFocusable()) win.focus();
  });
  return win;
}

function setPetChatFocusable(win, enabled, platform = process.platform) {
  if (!win || win.isDestroyed()) return;
  if (win.isFocusable() !== enabled) {
    win.setFocusable(enabled);
    // On Windows SetFocusable also calls SetSkipTaskbar(!enabled) and Focus(false).
    if (platform === 'win32' && enabled) win.setSkipTaskbar(true);
  }
  if (enabled && readyWindows.has(win)) win.focus();
  if (!enabled && platform !== 'win32') win.blur();
}

module.exports = { createPetBandWindow, showPetWindow, setPetChatFocusable };
