const { app, BrowserWindow, Tray, Menu, ipcMain, protocol, net, globalShortcut, nativeImage, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ConfigStore } = require('./configStore');
const { AssetCatalog } = require('./assetCatalog');
const { MonitorManager } = require('./monitors/monitorManager');
const { isToolFocused, focusToolWindow } = require('./windowHelper');
const { chatWithPet } = require('./llmClient');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'arkpet',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

let petWindow = null;
let settingsWindow = null;
let tray = null;
let configStore = null;
let catalog = null;
let monitorManager = null;

let pomodoroTimer = null;
let pomodoroEndAt = 0;
let waterTimer = null;

function createAppIcon() {
  const assetsDir = path.join(__dirname, '..', '..', 'assets');
  for (const file of ['icon.ico', 'icon.png', 'tray-icon.png']) {
    const p = path.join(assetsDir, file);
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

function createTrayIcon() {
  const assetsDir = path.join(__dirname, '..', '..', 'assets');
  // Windows Tray renders .ico natively across 16/24/32px DPI scales; PNG is fallback.
  for (const file of ['icon.ico', 'tray-icon.png', 'icon.png']) {
    const p = path.join(assetsDir, file);
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

function registerAssetProtocol() {
  protocol.handle('arkpet', (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'model') {
        return new Response('Not found', { status: 404 });
      }
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length < 2) {
        return new Response('Bad path', { status: 400 });
      }
      const operatorId = decodeURIComponent(parts[0]);
      const fileName = decodeURIComponent(parts.slice(1).join('/'));
      const assets = catalog.getOperatorAssets(operatorId);
      if (!assets) {
        return new Response('Operator not found', { status: 404 });
      }
      const targetPath = path.resolve(assets.modelDir, fileName);
      if (!targetPath.startsWith(path.resolve(assets.modelDir))) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(targetPath)) {
        return new Response('File not found', { status: 404 });
      }
      return net.fetch(pathToFileURL(targetPath).toString());
    } catch {
      return new Response('Server error', { status: 500 });
    }
  });
}

const PET_WIN_W = 360;
const PET_WIN_H = 420;

function createPetWindow() {
  const cfg = configStore.getAll();
  const display = screen.getPrimaryDisplay().workArea;
  const winW = PET_WIN_W;
  const winH = PET_WIN_H;
  const defaultX = Math.round(display.x + display.width - winW - 40);
  const defaultY = Math.round(display.y + display.height - winH - 20);

  const x = typeof cfg.windowX === 'number' ? cfg.windowX : defaultX;
  const y = typeof cfg.windowY === 'number' ? cfg.windowY : defaultY;

  petWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x,
    y,
    title: '',
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    roundedCorners: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  petWindow.removeMenu();
  petWindow.setAlwaysOnTop(true, 'screen-saver');
  petWindow.setIgnoreMouseEvents(true, { forward: true });
  petWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'));

  petWindow.on('closed', () => {
    petWindow = null;
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 960,
    height: 690,
    minWidth: 840,
    minHeight: 600,
    title: 'PRTS 桌宠终端 — 明日方舟 AI 桌面宠物',
    backgroundColor: '#edf0f4',
    autoHideMenuBar: true,
    icon: createAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWindow.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'));
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function buildContextMenu() {
  const cfg = configStore.getAll();
  return Menu.buildFromTemplate([
    {
      label: '💬 打开快捷对话 (Alt+Space)',
      click: () => petWindow && petWindow.webContents.send('pet:toggle-chat'),
    },
    {
      label: pomodoroTimer ? '🍅 停止番茄钟' : `🍅 开始番茄钟 (${cfg.reminders.pomodoroMinutes} 分钟)`,
      click: () => {
        if (pomodoroTimer) stopPomodoro();
        else startPomodoro();
      },
    },
    { type: 'separator' },
    {
      label: cfg.lockPosition ? '🔓 解锁桌宠位置' : '🔒 锁定桌宠位置',
      click: () => applyConfigPatch({ lockPosition: !cfg.lockPosition }),
    },
    {
      label: cfg.soundEnabled ? '🔇 关闭提示音' : '🔊 开启提示音',
      click: () => applyConfigPatch({ soundEnabled: !cfg.soundEnabled }),
    },
    {
      label: '⚙️ 打开设置与切换干员',
      click: () => openSettingsWindow(),
    },
    { type: 'separator' },
    {
      label: '❌ 退出桌宠',
      click: () => app.quit(),
    },
  ]);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('明日方舟 AI 桌面宠物');
  tray.setContextMenu(buildContextMenu());
  tray.on('double-click', () => openSettingsWindow());
  tray.on('click', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.show();
    }
  });
}

function applyConfigPatch(patch) {
  const prev = configStore.getAll();
  const next = configStore.update(patch);

  if (patch.arkPetsRoot && patch.arkPetsRoot !== prev.arkPetsRoot) {
    catalog.setRoot(next.arkPetsRoot);
  }
  if (patch.monitors) {
    monitorManager.applyConfig(next.monitors);
  }
  if (patch.reminders) {
    setupWaterReminder();
  }
  if (tray) {
    tray.setContextMenu(buildContextMenu());
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('config:changed', next);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('config:changed', next);
  }
  return next;
}

function getPomodoroState() {
  if (!pomodoroTimer) return { active: false, remainingSec: 0 };
  const remainingSec = Math.max(0, Math.ceil((pomodoroEndAt - Date.now()) / 1000));
  return { active: true, remainingSec };
}

function broadcastPomodoroState() {
  const st = getPomodoroState();
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('reminder:pomodoro-state', st);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('reminder:pomodoro-state', st);
  }
}

function startPomodoro() {
  stopPomodoro();
  const mins = Math.max(1, Number(configStore.getAll().reminders.pomodoroMinutes) || 25);
  pomodoroEndAt = Date.now() + mins * 60 * 1000;
  pomodoroTimer = setInterval(() => {
    const rem = pomodoroEndAt - Date.now();
    if (rem <= 0) {
      stopPomodoro();
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send('reminder:trigger', {
          kind: 'pomodoro',
          title: '番茄钟时间到！',
          detail: `已完成 ${mins} 分钟专注，博士记得休息一下眼睛~`,
        });
      }
    } else {
      broadcastPomodoroState();
    }
  }, 1000);
  broadcastPomodoroState();
  if (tray) tray.setContextMenu(buildContextMenu());
  return getPomodoroState();
}

function stopPomodoro() {
  if (pomodoroTimer) {
    clearInterval(pomodoroTimer);
    pomodoroTimer = null;
  }
  pomodoroEndAt = 0;
  broadcastPomodoroState();
  if (tray) tray.setContextMenu(buildContextMenu());
  return getPomodoroState();
}

function setupWaterReminder() {
  if (waterTimer) {
    clearInterval(waterTimer);
    waterTimer = null;
  }
  const rem = configStore.getAll().reminders;
  if (!rem.waterEnabled) return;
  const ms = Math.max(5, Number(rem.waterMinutes) || 45) * 60 * 1000;
  waterTimer = setInterval(() => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('reminder:trigger', {
        kind: 'water',
        title: '喝水休息提醒',
        detail: '已经连续工作一段时间啦，喝口水伸个懒腰吧！',
      });
    }
  }, ms);
}

function registerIpc() {
  ipcMain.handle('config:get', () => configStore.getAll());
  ipcMain.handle('config:update', (_e, patch) => applyConfigPatch(patch));

  ipcMain.handle('catalog:search', (_e, query, tagFilter) => catalog.search(query, 180, tagFilter));
  ipcMain.handle('catalog:get', (_e, id) => {
    const item = catalog.getOperatorAssets(id);
    if (!item) return null;
    const encodedId = encodeURIComponent(item.id);
    return {
      ...item,
      skelUrl: `arkpet://model/${encodedId}/${encodeURIComponent(item.skelFile)}`,
      atlasUrl: `arkpet://model/${encodedId}/${encodeURIComponent(item.atlasFile)}`,
      pngUrl: `arkpet://model/${encodedId}/${encodeURIComponent(item.pngFile)}`,
    };
  });

  ipcMain.on('pet:ignore-mouse', (_e, ignore) => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
    }
  });

  ipcMain.on('pet:move-by', (_e, dx, dy) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const [x, y] = petWindow.getPosition();
    petWindow.setBounds({
      x: Math.round(x + dx),
      y: Math.round(y + dy),
      width: PET_WIN_W,
      height: PET_WIN_H,
    });
  });

  ipcMain.on('pet:save-pos', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const [windowX, windowY] = petWindow.getPosition();
    configStore.update({ windowX, windowY });
  });

  ipcMain.on('pet:context-menu', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      buildContextMenu().popup({ window: petWindow });
    }
  });

  ipcMain.on('app:open-settings', () => openSettingsWindow());

  ipcMain.handle('tool:focus', (_e, toolId) => focusToolWindow(toolId));

  ipcMain.handle('monitor:test-alert', (_e, toolId = 'codex') => {
    const labels = {
      antigravity: 'Antigravity',
      codex: 'Codex',
      dsh: 'DSH 客户端',
    };
    const label = labels[toolId] || 'Codex';
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('monitor:status', {
        tool: toolId,
        label,
        state: 'completed',
        detail: `${label} 对话已完成！（测试提醒）`,
        activeTools: [],
        mutedByFocus: false,
        timestamp: Date.now(),
      });
    }
    return true;
  });

  ipcMain.handle('reminder:start-pomodoro', () => startPomodoro());
  ipcMain.handle('reminder:stop-pomodoro', () => stopPomodoro());
  ipcMain.handle('reminder:pomodoro-state', () => getPomodoroState());

  ipcMain.handle('ai:ask', async (_e, payload) => {
    const cfg = configStore.getAll();
    const op = catalog.getOperatorAssets(cfg.operatorId);
    return chatWithPet({
      ...cfg.ai,
      operatorName: op ? op.name : '阿米娅',
      history: payload?.history || [],
      userMessage: payload?.message || '',
    });
  });
}

const isSmokeTest = process.argv.includes('--smoke-test');
if (!isSmokeTest) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.show();
      }
      openSettingsWindow();
    });
  }
}

app.whenReady().then(() => {
  const cfgPath = path.join(app.getPath('userData'), 'config.json');
  configStore = new ConfigStore(cfgPath);
  const cfg = configStore.getAll();

  catalog = new AssetCatalog(cfg.arkPetsRoot);
  monitorManager = new MonitorManager(cfg.monitors);

  monitorManager.on('status', async (evt) => {
    let mutedByFocus = false;
    if (evt.state === 'completed' && configStore.getAll().dndWhenFocused) {
      mutedByFocus = await isToolFocused(evt.tool);
    }
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('monitor:status', {
        ...evt,
        mutedByFocus,
      });
    }
  });

  registerAssetProtocol();
  registerIpc();
  createPetWindow();
  createTray();
  setupWaterReminder();
  monitorManager.startAll();

  if (!isSmokeTest && cfg.openSettingsOnStart !== false) {
    openSettingsWindow();
  }

  globalShortcut.register('Alt+Space', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send('pet:toggle-chat');
    }
  });

  if (process.argv.includes('--smoke-test')) {
    const errors = [];
    petWindow.webContents.on('console-message', (event) => {
      if (event.level >= 3) errors.push(event.message);
    });
    const deadline = Date.now() + 12000;
    const poll = setInterval(async () => {
      if (!petWindow || petWindow.isDestroyed()) {
        clearInterval(poll);
        process.exit(1);
      }
      try {
        const res = await petWindow.webContents.executeJavaScript(
          '({ op: window.__petLoadedOperator || null, err: window.__petLoadError || null, anims: window.__petAnimations || [] })',
        );
        if (res.err || errors.length > 0) {
          clearInterval(poll);
          console.error('SMOKE_FAIL', res.err || errors.join('; '));
          app.exit(1);
        } else if (res.op) {
          clearInterval(poll);
          console.log('SMOKE_OK', JSON.stringify(res));
          app.exit(0);
        } else if (Date.now() > deadline) {
          clearInterval(poll);
          console.error('SMOKE_TIMEOUT');
          app.exit(1);
        }
      } catch {
        if (Date.now() > deadline) {
          clearInterval(poll);
          console.error('SMOKE_TIMEOUT');
          app.exit(1);
        }
      }
    }, 300);
  }
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (monitorManager) monitorManager.stopAll();
  stopPomodoro();
  if (waterTimer) clearInterval(waterTimer);
});

app.on('window-all-closed', (e) => {
  // Keep app alive in system tray on Windows
  e.preventDefault();
});
