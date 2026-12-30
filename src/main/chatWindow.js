const path = require('node:path');

function computeChatBounds({ petRect: pet, workArea: area, width = 380, height = 480, gap = 16, margin = 12 }) {
  const inset = Math.max(0, Math.min(margin, Math.floor((Math.min(area.width, area.height) - 1) / 2)));
  const left = area.x + inset;
  const top = area.y + inset;
  const right = area.x + area.width - inset;
  const bottom = area.y + area.height - inset;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));
  width = clamp(width, 1, right - left);
  height = clamp(height, 1, bottom - top);
  let x = (pet.left + pet.right - width) / 2;
  let y = Math.floor(pet.top - gap - height);
  if (y < top) {
    // Clamping an oversized side placement leaves it flush with the farther edge.
    x = right - pet.right >= pet.left - left
      ? Math.ceil(pet.right + gap) : Math.floor(pet.left - gap - width);
    y = pet.bottom - height;
  }
  return { x: clamp(x, left, right - width), y: clamp(y, top, bottom - height), width, height };
}

function createChatWindow(BrowserWindow, { configStore, getAnchor, setPaused, onHide = () => {}, resizeDelay = 250 }) {
  let win, timer, pendingSize;
  let quitting = false;
  let paused = false;
  const prefs = () => configStore.getAll().chatWindow;
  const alive = () => win && !win.isDestroyed();
  const isVisible = () => Boolean(alive() && win.isVisible());
  const getState = () => ({ alwaysOnTop: prefs().alwaysOnTop !== false, visible: isVisible() });
  function send(channel, data) {
    if (alive() && !win.webContents.isDestroyed()) win.webContents.send(channel, data);
  }
  function pause(active) {
    if (paused === active) return;
    paused = active;
    setPaused(active);
  }
  function flushSize() {
    clearTimeout(timer);
    if (!pendingSize) return;
    const size = pendingSize;
    pendingSize = null;
    configStore.update({ chatWindow: size });
  }
  function hide() {
    pause(false);
    flushSize();
    onHide();
  }
  function close() {
    if (isVisible()) win.hide();
    hide();
  }
  function bounds() {
    return computeChatBounds({ ...prefs(), ...getAnchor() });
  }
  function redock() {
    if (!alive()) return;
    flushSize();
    const rect = bounds();
    // A tiny display can be smaller than the normal native minimum.
    win.setMinimumSize(Math.min(320, rect.width), Math.min(300, rect.height));
    win.setBounds(rect);
  }
  function pin(flag) {
    if (flag) win.setAlwaysOnTop(true, 'screen-saver');
    else win.setAlwaysOnTop(false);
  }
  function setAlwaysOnTop(flag) {
    configStore.update({ chatWindow: { alwaysOnTop: !!flag } });
    if (alive()) pin(flag);
    send('chat:state', getState());
  }
  function focusInput() {
    if (!isVisible()) return;
    send('chat:state', getState());
    send('chat:focus-input');
  }
  function build() {
    const rect = bounds();
    win = new BrowserWindow({
      ...rect, minWidth: Math.min(320, rect.width), minHeight: Math.min(300, rect.height),
      show: false, frame: false, transparent: false, backgroundColor: '#f6f8fa',
      thickFrame: true, roundedCorners: true, hasShadow: true, resizable: true,
      focusable: true, skipTaskbar: true, maximizable: false, fullscreenable: false,
      alwaysOnTop: getState().alwaysOnTop,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
    });
    pin(getState().alwaysOnTop);
    win.on('resize', () => {
      if (!isVisible() || win.isMaximized() || win.isMinimized()) return;
      const { width, height } = win.getBounds();
      pendingSize = { width, height };
      clearTimeout(timer);
      timer = setTimeout(flushSize, resizeDelay);
    });
    win.on('hide', () => {
      hide();
      send('chat:state', getState());
    });
    win.on('close', event => {
      if (!quitting) {
        event.preventDefault();
        close();
      }
    });
    win.on('closed', () => {
      win = null;
      hide();
    });
    const instance = win;
    win.webContents.on('did-finish-load', focusInput);
    win.webContents.on('render-process-gone', () => instance.destroy());
    win.loadFile(path.join(__dirname, '../renderer/chat.html')).catch(error => {
      console.error('无法加载独立对话窗', error);
      if (!instance.isDestroyed()) instance.destroy();
    });
  }
  function open() {
    if (quitting || configStore.getAll().ai.chatEnabled === false) return;
    if (!alive()) build();
    else redock();
    win.show();
    pause(true);
    win.focus();
    focusInput();
  }
  function quit() {
    quitting = true;
    hide();
  }
  return { open, close, redock, setAlwaysOnTop, getState, isVisible, send, quit,
    getContents: () => alive() ? win.webContents : null,
    toggle: () => isVisible() ? close() : open() };
}

module.exports = { computeChatBounds, createChatWindow };
