const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, screen, shell } = require('electron');
const { isWindowsInstall, summarizeChanges } = require('./updates');
const { createUpdateManager } = require('./updateManager');
const { updateFile } = require('./updateState');

function createUpdateHost({ settings, refreshTray, risks, icon, upgrading, legacyIgnored, isQuiet, experimental=false }) {
  const current = app.getVersion();
  if (experimental) {
    // No release feed, updater instance, persistent state or install path.
    const state={experimental:true,current,installed:false,phase:'disabled',
      error:'原生实验版已停用正式版更新，请使用独立实验包。',
      preferences:{startup:false,periodic:false,intervalHours:24,autoDownload:false}};
    function disabled(event) {
      if (event.sender!==settings()?.webContents || event.senderFrame!==event.sender.mainFrame)
        throw Error('无法访问更新操作');
      return state;
    }
    ipcMain.handle('updates:get',disabled);
    ipcMain.handle('updates:action',disabled);
    return {start(){},stop(){},guardQuit:()=>false,installOnQuit:()=>false,install(){},
      menuItem:()=>({label:'原生实验版 · 正式版更新已停用',enabled:false})};
  }
  const installed = isWindowsInstall(app.isPackaged, process.platform, process.execPath);
  let popup, quitting = false, locked = false, suspended = false;
  let label = '检查更新', cachedNotes;

  function localChanges() {
    if (cachedNotes !== undefined) return cachedNotes;
    try {
      const { releaseNotes } = require('../../scripts/releaseNotes');
      const file = path.join(__dirname, '../../CHANGELOG.md');
      cachedNotes = summarizeChanges(releaseNotes(fs.readFileSync(file, 'utf8'), 'v' + current));
    } catch { cachedNotes = ''; }
    return cachedNotes;
  }

  function hide() {
    const win = popup;
    popup = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  function show(manual) {
    if (quitting) return;
    if (popup && !popup.isDestroyed()) {
      if (manual) popup.show();
      return;
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const width = Math.min(540, area.width), height = Math.min(460, area.height);
    const win = popup = new BrowserWindow({
      width, height, x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      icon: icon(), title: 'ArkMates 更新', show: false, frame: false, resizable: false,
      backgroundColor: '#edf0f4', maximizable: false, fullscreenable: false,
      webPreferences: {
        preload: path.join(__dirname, 'updatePreload.js'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
      },
    });
    win.removeMenu();
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => {
      if (win !== popup || quitting) return;
      if (manual) win.show();
      else win.showInactive();
    });
    win.on('close', event => {
      if (quitting || win !== popup) return;
      event.preventDefault();
      void manager.action('close', null, true);
    });
    win.once('closed', () => { if (popup === win) popup = null; });
    win.webContents.on('render-process-gone', () => {
      if (!quitting && popup === win) void manager.action('background');
    });
    win.loadFile(path.join(__dirname, '../renderer/update.html')).catch(() => {
      if (!quitting && popup === win) void manager.action('background');
    });
  }

  function changed(state, panel) {
    const win = settings();
    if (win && !win.isDestroyed()) win.webContents.send('updates:state', state);
    if (popup && panel && !popup.isDestroyed()) popup.webContents.send('updates:state', panel);
    const version = state.release?.version;
    let next = '检查更新';
    if (state.phase === 'downloading') next = '● 正在下载 v' + version;
    if (state.phase === 'available' && state.ignoredVersion !== version) next = '● 发现新版本 v' + version;
    if (state.phase === 'ready') next = '● 安装更新 v' + version;
    if (next !== label) {
      label = next;
      refreshTray();
    }
  }

  async function confirm(tasks) {
    if (!tasks.length) return true;
    const { response } = await dialog.showMessageBox({
      title: 'ArkMates 更新', type: 'warning', message: '确定中断当前任务并重启安装吗？',
      detail: '以下任务尚未结束，请确认已保存需要保留的内容。\n\n' + tasks.join('、'),
      buttons: ['稍后安装', '重启并安装'], defaultId: 0, cancelId: 0,
    });
    return response === 1;
  }

  const manager = createUpdateManager({
    current, installed, portable: app.isPackaged && !installed, upgrading, legacyIgnored,
    store: updateFile(path.join(app.getPath('userData'), 'update-state.json')),
    fetchRelease: (url, options) => net.fetch(url, options),
    open: url => shell.openExternal(url), getUpdater: () => require('electron-updater').autoUpdater,
    isQuiet,
    localChanges, risks, confirm, show, hide, changed,
  });

  function fromPopup(event) {
    const sender = event.sender;
    const panel = popup?.webContents === sender;
    if ((!panel && settings()?.webContents !== sender) || event.senderFrame !== sender.mainFrame) {
      throw new Error('无法访问更新操作');
    }
    return panel;
  }

  ipcMain.handle('updates:get', event => manager.state(fromPopup(event)));
  ipcMain.handle('updates:action', async (event, name, value) => {
    const panel = fromPopup(event);
    if ((panel && name === 'preferences') ||
        (!panel && !['preferences', 'show', 'check', 'log', 'page', 'restore'].includes(name))) {
      throw new Error('不支持的更新操作');
    }
    await manager.action(name, value, panel);
    return manager.state(panel);
  });

  function start() {
    powerMonitor.on('lock-screen', () => { locked = true; manager.pause(true); });
    powerMonitor.on('suspend', () => { suspended = true; manager.pause(true); });
    powerMonitor.on('unlock-screen', () => { locked = false; manager.pause(suspended); });
    powerMonitor.on('resume', () => { suspended = false; manager.pause(locked); });
    manager.start();
  }

  function menuItem() {
    return { label, click: () => {
      const { phase, ignoredVersion, release } = manager.state();
      const pending = phase === 'available' && ignoredVersion !== release?.version;
      void manager.action(pending || phase === 'ready' || phase === 'downloading' ? 'show' : 'check');
    } };
  }

  return {
    start, menuItem,
    stop() { quitting = true; manager.stop(); },
    guardQuit() {
      const state = manager.state();
      if (!state.installOnQuit || state.installing || !state.risks.length) return false;
      return dialog.showMessageBoxSync({
        title: 'ArkMates 更新', type: 'warning', message: '退出将中断以下任务并安装更新',
        detail: state.risks.join('、'), buttons: ['取消', '退出并安装'], cancelId: 0, defaultId: 0,
      }) !== 1;
    },
    installOnQuit: () => manager.state().installOnQuit,
    install: () => manager.action('install'),
  };
}

module.exports = { createUpdateHost };
