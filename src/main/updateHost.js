const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, screen, shell } = require('electron');
const { isWindowsInstall, summarizeChanges } = require('./updates');
const { getEffectiveVersion, getLocalRuntime } = require('./appRuntime');
const { createUpdateManager } = require('./updateManager');
const { updateFile } = require('./updateState');
const { relaunchApp } = require('./relaunchApp');

function createUpdateHost({ settings, refreshTray, risks, icon, upgrading, legacyIgnored, isQuiet }) {
  const current = getEffectiveVersion(app);
  const installed = isWindowsInstall(app.isPackaged, process.platform, process.execPath);
  const runtime = getLocalRuntime(app);
  const userDataDir = app.getPath('userData');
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
    if (state.phase === 'error' && state.canRetryDownload) next = '● 更新未完成 v' + version;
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
    runtime, userDataDir,
    requestQuit: () => app.quit(),
    relaunch: () => relaunchApp(app),
    onCommitError: restarting => dialog.showErrorBox('ArkMates 更新失败', restarting
      ? '无法启用更新，将重新启动原版本。请在软件设置中重新下载更新。'
      : '无法启用更新。下次启动后，请在软件设置中重新下载更新。'),
    store: updateFile(path.join(userDataDir, 'update-state.json')),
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
      const { phase, ignoredVersion, release, canRetryDownload } = manager.state();
      const pending = phase === 'available' && ignoredVersion !== release?.version;
      void manager.action(pending || canRetryDownload || phase === 'ready' || phase === 'downloading' ? 'show' : 'check');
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
    commitOnQuit: () => manager.commitOnQuit(),
    cancelPendingInstall: () => manager.cancelPendingInstall(),
  };
}

module.exports = { createUpdateHost };
