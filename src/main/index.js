const { app, BrowserWindow, Tray, Menu, ipcMain, MessageChannelMain, protocol, net, globalShortcut, nativeImage, screen, dialog, shell, powerMonitor } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { readAnimationPatch } = require('./animationPatches');
const { validateWebP } = require('./furnitureWebP');
const { FurnitureLibrary } = require('./furnitureLibrary');
const { registerFurnitureIpc } = require('./furnitureIpc');
const { ConfigStore } = require('./configStore');
const { bindPowerPolicy, petConfig } = require('./powerPolicy');
const { defaultAssetRoot, loadAssetLibrary, targetCatalog } = require('./assetRoot');
const { createAssetLocation } = require('./assetLocation');
const { createLoginStartup } = require('./loginStartup');
const { createUpdateHost } = require('./updateHost');
const { getBuiltinAssetsDir, getBuiltinResourcesDir, getRuntimeContext, markBootHealthy, markBootFailed } = require('./appRuntime');
const { waitForBootRenderers } = require('./bootHealth');
const { AudioCache, AUDIO_EXTENSIONS, audioRoot, cachePath, focusVoiceCachePath, customAudioPath } = require('./audioCache');
const { chatShortcutEnabled, syncChatShortcut, chatMenuLabel } = require('./chatShortcut');
const { createPetShortcut } = require('./petShortcut');
const {
  rewriteAtlasTextureUrls,
  resolveVirtualSkeletonFile,
  resolveAssetFilePath,
} = require('./assetCatalog');
const { downloadOperatorAssets, downloadOperatorBatch } = require('./assetDownloader');
const { PetManager, MAX_PETS } = require('./petManager');
const { createFullscreenWatch, createFullscreenDisplayWatch } = require('./fullscreenPets');
const { createWindowCoverage } = require('./windowCoverage');
const { isFullscreen } = require('./updateQuiet');
const { createFullscreenDisplayProbe } = require('./fullscreenDisplayProbe');
const { registerSurfaceIpc, behaviorMenu } = require('./surfaceIpc');
const { computeGroundOffsetFromWindowY } = require('./walkController');
const { MonitorManager } = require('./monitors/monitorManager');
const { approvalHook } = require('./monitors/approvalHooks');
const { isToolFocused, focusToolWindow } = require('./windowHelper');
const { createChatWindow } = require('./chatWindow');
const { createCompanionNoteWindows } = require('./companionNoteWindow');
const { ConversationService } = require('./conversationService');
const { CompanionContext } = require('./companionContext');
const { LoreStore, resolveOperatorBaseId } = require('./loreStore');
const { VoiceCatalog } = require('./voiceCatalog');
const context = new CompanionContext();
let conversations;
const { consolidateMemory, testConnection } = require('./llmClient');
const { MemoryStore, resolveThreadKey } = require('./memoryStore');

const STARTER_OPERATOR_IDS = ['002_amiya', '003_kalts', '103_angel', '102_texas', '377_gdglow'];

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'arkpet',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let manager, furnitureLibrary;
let fullscreenWatch;
let configurePetShortcut;
let shortcutUnavailable = false;
let fullscreenDisplayWatch;
let fullscreenDisplayProbe;
let settingsWindow = null;
let quitting = false;
let noteWindows;
let tray = null;
let restarting = false;
let updates;
let configStore = null;
let daily, dailyTimer, busyUntil=0;
const { Daily } = require('./daily');
let focusGuard, focusTimer;
const { FocusGuard } = require('./focusGuard');
const { createFocusWindowDriver } = require('./focusWin32');

function broadcastFocusState() {
  if (!focusGuard) return;
  const view = focusGuard.view();
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('focus:state', view);
  }
  manager?.notifyReminder('focus:todos', {
    show: view.c.showTodosOnPet === true,
    todos: view.todos || [],
    gain: view.c.todoTrustGain || 3,
  });
  if (tray) tray.setContextMenu(buildContextMenu());
}

function deliverFocus(payload) {
  if (!manager) return false;
  if (payload.mode === 'clear') {
    for (const i of manager.instances.values()) i.send('reminder:trigger', { kind: 'focus', mode: 'clear' });
    return true;
  }
  if (manager.approvalTools?.length) return false;
  if (payload.mode === 'catch' && !payload.preview && manager.suspended) {
    if (manager.shortcutHidden) manager.setSuspended(false, 'shortcut');
    if (manager.fullscreenHidden) manager.setAutoHide(false, []);
  }
  if (catalog?.hasIndex && !getLoreStore().data.updatedAt) {
    syncLore().catch(() => {});
  }
  const activeId = configStore.data.activePetId;
  const candidates = configStore.data.pets.filter(p =>
    p.visible && p.reminders.receiveReminders !== false && manager.instances.get(p.id)?.layer.isVisible());
  const pet = candidates.find(p => p.id === activeId) || candidates[0];
  if (!pet) return false;
  busyUntil = Date.now() + 15000;
  manager.instances.get(pet.id).send('reminder:trigger', { kind: 'focus', ...payload });
  return true;
}

function focusMenu(id) {
  if (!focusGuard) return null;
  const v = focusGuard.view();
  const cfg = configStore.getAll(id);
  const pendingTodos = (v.todos || []).filter(item => !item.done);
  const todoGain = v.c.todoTrustGain || 3;
  const todoSubmenu = {
    label: `📋 今日正事待办 (${pendingTodos.length} 项待办)`,
    submenu: [
      {
        label: v.c.showTodosOnPet ? '🙈 隐藏头顶待办卡片' : '👁 显示头顶待办卡片',
        click: () => { focusGuard.act('config', { showTodosOnPet: !v.c.showTodosOnPet }).then(broadcastFocusState); },
      },
      { type: 'separator' },
      ...(pendingTodos.length
        ? pendingTodos.map(item => ({
            label: `☐ ${item.text} (+${todoGain}% 信赖)`,
            click: () => { focusGuard.act('toggle-todo', item.id).then(broadcastFocusState); },
          }))
        : [{ label: '✓ 当前待办已全部完成', enabled: false }]),
      { type: 'separator' },
      { label: '⚙️ 添加 / 管理待办', click: () => openSettingsWindow('focus') },
    ],
  };
  return {
    label: `🎯 专注督导 (${v.c.enabled ? '开启' : '关闭'} · 🧡 ${v.operator.trust}%)`,
    submenu: [
      { label: `${v.operator.name} · 信赖 ${v.operator.trust}% / 200%`, enabled: false },
      { label: `今日克制 ${v.daily.resists} 次 · 专注 ${v.daily.focusMinutes} 分钟`, enabled: false },
      { type: 'separator' },
      todoSubmenu,
      { type: 'separator' },
      {
        label: pomodoroTimer ? '🍅 停止专注番茄钟' : `🍅 开始专注番茄钟 (${cfg.reminders.pomodoroMinutes} 分钟)`,
        click: () => { if (pomodoroTimer) stopPomodoro(); else startPomodoro(); },
      },
      ...(v.break?.active ? [{
        label: `⏹ 提前结束休息 (剩 ${Math.ceil(v.break.remainingSec / 60)} 分钟)`,
        click: () => { focusGuard.act('cancel-break').then(() => { broadcastPomodoroState(); broadcastFocusState(); }); },
      }] : []),
      ...(v.pass.active ? [{
        label: `⏹ 结束限时放行 (剩 ${Math.ceil(v.pass.remainingSec / 60)} 分钟)`,
        click: () => { focusGuard.act('cancel-pass').then(() => { broadcastPomodoroState(); broadcastFocusState(); }); },
      }] : []),
      {
        label: v.c.enabled ? '⏸ 暂停分心抓包督导' : '▶ 开启分心抓包督导',
        click: () => { focusGuard.act('config', { enabled: !v.c.enabled }).then(broadcastFocusState); },
      },
      { label: '⚙️ 督导与信赖语音设置', click: () => openSettingsWindow('focus') },
    ],
  };
}

function deliverDaily(mode, id) {
  if (mode==='clear') {
    for (const i of manager.instances.values()) i.send('reminder:trigger',{kind:'daily',mode});
    return true;
  }
  if (manager.suspended || manager.approvalTools?.length || (mode==='prompt' && Date.now()<busyUntil)) return false;
  const {c,s}=daily;
  const pets=configStore.data.pets.filter(p=>p.visible && p.reminders.receiveReminders && manager.instances.get(p.id)?.layer.isVisible());
  const pet=pets.find(p=>p.id===(id||c.speaker)) || pets[Math.floor(Math.random()*pets.length)];
  if (!pet) return false;
  manager.instances.get(pet.id).send('reminder:trigger',{kind:'daily',mode,id:pet.id,start:s.start,
    message:c.message,duration:c.duration,sound:c.sound,motion:c.motion,next:daily.view().next});
  return true;
}

function dailyMenu(id) {
  const v=daily.view();
  const item=(label,action,value)=>({label,click:()=>{
    const result=daily.act(action,value,v.start,id);
    if (result.error) dialog.showErrorBox('明日方舟日常',result.error);
  }});
  return { label:'明日方舟日常', submenu:[
    {label:v.label,enabled:false},
    ...(v.status ? [item('恢复今日提醒','undo')] : [
      item('我今天已经做啦','done'),
      {label:'稍后提醒',submenu:[10,30,60,120].map(n=>item(n+' 分钟后','later',n))},
      item('今天跳过','skip')]),
    {label:'提醒设置',click:()=>openSettingsWindow('daily')},
  ]};
}
let loadedLore = null;
let memoryStore = null;
const consolidatingThreads = new Set();
let catalog = null;
let defaultCacheRoot;
let monitorManager = null;
let powerPolicy;

let pomodoroTimer = null;
let pomodoroEndAt = 0;
let waterTimer = null;
let activeDownloadController = null;
let downloadProgress = null;

function broadcastDownloadProgress(payload) {
  downloadProgress = payload.phase === 'downloading' ? payload : null;
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('catalog:download-progress', payload);
  }
}

function getIconSearchDirs() {
  const dirs = [];
  if (app.isPackaged) {
    const activeAssets = getBuiltinAssetsDir(app);
    if (activeAssets) dirs.push(activeAssets);
    if (process.resourcesPath) {
      const baseAssets = path.join(process.resourcesPath, 'assets');
      if (!dirs.includes(baseAssets)) dirs.push(baseAssets);
    }
  }
  dirs.push(path.join(__dirname, '..', '..', 'assets'));
  return dirs;
}

function loadIcon(pngFiles) {
  const files = process.platform === 'win32' ? ['icon.ico', ...pngFiles] : pngFiles;
  for (const file of files) {
    for (const dir of getIconSearchDirs()) {
      const iconPath = path.join(dir, file);
      if (!fs.existsSync(iconPath)) continue;
      const image = nativeImage.createFromPath(iconPath);
      if (!image.isEmpty()) return image;
    }
  }
  return nativeImage.createEmpty();
}

function createAppIcon() {
  return loadIcon(['icon.png', 'tray-icon.png']);
}

function createTrayIcon() {
  const icon = loadIcon(['tray-icon.png', 'icon.png']);
  return process.platform === 'darwin' && !icon.isEmpty() ? icon.resize({ height: 18 }) : icon;
}

let audioCache;
let voices;
function currentAudioCache() {
  const root = audioRoot(catalog.arkPetsRoot, app.getPath('userData'));
  if (audioCache?.root !== root) audioCache = new AudioCache(root, (url, opts) => {
    if (!catalog.hasIndex) throw new Error('请先确认素材目录');
    return net.fetch(url, opts);
  }, voices);
  return audioCache;
}

function registerAssetProtocol() {
  protocol.handle('arkpet', (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'furniture') return furnitureLibrary.response(url);
      if (url.hostname === 'audio') {
        let file;
        if (url.pathname.startsWith('/cache/')) {
          file = cachePath(currentAudioCache().root, decodeURIComponent(url.pathname.slice(7)));
        } else if (url.pathname.startsWith('/focus-voice/')) {
          file = focusVoiceCachePath(currentAudioCache().root, decodeURIComponent(url.pathname.slice(13)));
        } else if (url.pathname === '/custom') {
          file = customAudioPath(url.searchParams.get('path'));
        }
        if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
          return new Response('Audio not found', { status: 404 });
        }
        // Chromium's file loader streams audio and handles range requests.
        const range = request.headers.get('range');
        return net.fetch(pathToFileURL(file).href, { headers: range ? { Range: range } : {} });
      }
      if (url.hostname !== 'model') {
        return new Response('Not found', { status: 404 });
      }
      const model = catalog.parseModelPath(url.pathname);
      if (!model) return new Response('Bad or obsolete model path', { status: 400 });
      const { operatorId, fileName } = model;
      const assets = catalog.getEntry(operatorId) || catalog.getOperatorAssets(operatorId);
      if (!assets) {
        return new Response('Operator not found', { status: 404 });
      }
      const resolved = resolveAssetFilePath(assets, fileName);
      if (resolved && resolved.forbidden) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!resolved || !resolved.targetPath) {
        return new Response('File not found', { status: 404 });
      }
      const { targetPath, contentType } = resolved;
      if (/\.atlas$/i.test(targetPath)) {
        const rawAtlas = fs.readFileSync(targetPath, 'utf8');
        const safeAtlas = rewriteAtlasTextureUrls(rawAtlas, catalog.defaultPma);
        return new Response(safeAtlas, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (contentType) {
        return new Response(fs.readFileSync(targetPath), {
          status: 200,
          headers: { 'Content-Type': contentType },
        });
      }
      return net.fetch(pathToFileURL(targetPath).toString());
    } catch {
      return new Response('Server error', { status: 500 });
    }
  });
}

function openSettingsWindow(target = false) {
  const page = target === true ? 'memory' : (['memory', 'lore', 'ai-setup', 'daily', 'focus', 'furniture'].includes(target) ? target : '');
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    if (page === 'daily') settingsWindow.webContents.send('daily:open');
    else if (page === 'focus') settingsWindow.webContents.send('focus:open');
    else if (page === 'furniture') settingsWindow.webContents.send('settings:furniture');
    else if (page === 'lore') settingsWindow.webContents.send('settings:lore');
    else if (page === 'ai-setup') settingsWindow.webContents.send('settings:ai-setup');
    else if (page === 'memory') settingsWindow.webContents.send('settings:memory');
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 960,
    height: 740,
    minWidth: 840,
    minHeight: 600,
    title: 'ArkMates — PRTS 终端',
    backgroundColor: '#edf0f4',
    autoHideMenuBar: true,
    icon: createAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Local calibration drafts never enter the config until Save. A native
  // close or reload should offer the same choice as the in-page Back button.
  settingsWindow.webContents.on('will-prevent-unload', event => {
    if (quitting || dialog.showMessageBoxSync(settingsWindow, {
      type: 'question', message: '放弃未保存的家具校准？',
      buttons: ['继续编辑', '放弃修改'], defaultId: 0, cancelId: 0,
    }) === 1) event.preventDefault();
  });
  settingsWindow.webContents.on('did-finish-load', () => manager.active?.walkGuide.publish());
  settingsWindow.webContents.on('did-start-loading', () => manager.active?.walkGuide.stop());
  settingsWindow.webContents.on('render-process-gone', () => manager.active?.walkGuide.stop());
  settingsWindow.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'), page ? { hash: page } : {});
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    manager.active?.walkGuide.stop();
  });
}

let chatWindow;
function toggleChat() {
  if (configStore.getAll().ai.chatEnabled) chatWindow?.toggle();
}


function chatWith(id) {
  if (!manager.pet(id).ai.chatEnabled) return;
  if (manager.active.id === id) return toggleChat();
  manager.setActivePet(id);
  chatWindow.open();
}

function buildContextMenu(id, available = []) {
  const cfg = configStore.getAll(id);
  const edit = key => { manager.setActivePet(key); openSettingsWindow(); };
  const add = { label: '+ 添加新桌宠', enabled: cfg.pets.length < MAX_PETS,
    click: () => { manager.addPet(); openSettingsWindow(); } };
  if (id) return Menu.buildFromTemplate([
    ...(focusGuard ? [focusMenu(id)] : []),
    ...(daily?.c.enabled ? [dailyMenu(id)] : []),
    { label: '触发行为', submenu: behaviorMenu(available, kind =>
      manager.instances.get(id)?.send('pet:behavior', kind)) },
    { label: '管理宿舍家具', click: () => {
      if (!manager.instances.has(id)) return;
      manager.setActivePet(id);
      openSettingsWindow('furniture');
    } },
    { label: chatMenuLabel(chatShortcutEnabled(cfg.ai)), enabled: cfg.ai.chatEnabled, click: () => chatWith(id) },
    { label: cfg.lockPosition ? '解锁此桌宠位置' : '锁定此桌宠位置',
      click: () => manager.updatePet(id, { lockPosition: !cfg.lockPosition }) },
    { label: '在 PRTS 终端中编辑此桌宠', click: () => edit(id) }, add,
    updates.menuItem(),
    { label: '隐藏此桌宠', click: () => manager.updatePet(id, { visible: false }) },
    { label: '移除此桌宠', enabled: cfg.pets.length > 1, click: () => manager.removePet(id) },
  ]);
  return Menu.buildFromTemplate([
    ...(focusGuard ? [focusMenu()] : []),
    { label: '显示全部桌宠', click: () => manager.showAll() }, add,
    { label: '已部署桌宠', submenu: cfg.pets.map((pet, index) => ({
      label: (index + 1) + ' · ' + (pet.name || catalog.getEntry(pet.operatorId)?.name || pet.operatorId),
      submenu: [
        { label: pet.visible ? '隐藏' : '显示', click: () => manager.togglePetVisible(pet.id) },
        { label: '编辑', click: () => edit(pet.id) },
      ],
    })) },
    {
      label: pomodoroTimer ? '🍅 停止番茄钟' : `🍅 开始番茄钟 (${cfg.reminders.pomodoroMinutes} 分钟)`,
      click: () => {
        if (pomodoroTimer) stopPomodoro();
        else startPomodoro();
      },
    },
    { type: 'separator' },
    {
      label: cfg.soundEnabled ? '🔇 关闭提示音' : '🔊 开启提示音',
      click: () => applyConfigPatch({ soundEnabled: !cfg.soundEnabled }),
    },
    {
      label: '⚙️ 打开设置与切换干员',
      click: () => openSettingsWindow(),
    },
    updates.menuItem(),
    { type: 'separator' },
    {
      label: '重启软件',
      click: function restart() {
        if (restarting) return;
        if (noteWindows?.guardQuit(restart)) return;
        if (updates.installOnQuit()) return void updates.install();
        restarting = true;
        app.relaunch();
        app.quit();
      },
    },
    {
      label: '❌ 退出 ArkMates',
      click: () => app.quit(),
    },
  ]);
}

function createTray() {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('ArkMates');
  tray.setContextMenu(buildContextMenu());
  tray.on('double-click', () => openSettingsWindow());
  tray.on('click', () => manager.showAll());
}

function applyConfigPatch(patch, id) {
  const prev = configStore.getAll();
  const next = configStore.update(patch, id);
  manager.sync(prev, next);
  publishConfig(prev, next, patch);
  return next;
}

function publishConfig(prev, next, patch) {
  if (['hideOnFullscreen', 'includeMaximized', 'maximizedMode', 'hideScope', 'restoreDelayMs']
    .some(key => prev[key] !== next[key])) fullscreenWatch?.enable(next.hideOnFullscreen, next);
  const switched = prev.activePetId !== next.activePetId;
  if (switched) {
    context.reset('interaction');
    manager.active.walkGuide.publish();
    if (chatWindow?.isVisible()) {
      manager.instances.get(prev.activePetId)?.walkController.setPauseReason('chat', false);
      manager.active.walkController.setPauseReason('chat', true);
      chatWindow.redock();
    }
  }
  if (switched || prev.operatorId !== next.operatorId || prev.ai.memoryScope !== next.ai.memoryScope) {
    conversations?.cancelRequest(null, false);
  }
  for (const group of ['interaction', 'pomodoro', 'toolActivity']) {
    if (!next.ai.context[group]) context.reset(group);
  }
  if (prev.operatorId !== next.operatorId) {
    context.reset('interaction');
    if (resolveOperatorBaseId(prev.operatorId) === resolveOperatorBaseId(next.operatorId)) {
      context.record('skin', next.ai.context);
    }
  }

  if (prev.ai.chatEnabled && !next.ai.chatEnabled) {
    chatWindow?.close();
    conversations?.cancelRequest();
  }
  if (chatShortcutEnabled(prev.ai) !== chatShortcutEnabled(next.ai)) {
    syncChatShortcut(globalShortcut, chatShortcutEnabled(next.ai), toggleChat);
  }
  if (patch.performance) powerPolicy?.apply();
  if (patch.monitors) {
    monitorManager.applyConfig(next.monitors);
    manager.monitorStatus({ state: 'idle', ...monitorManager.statusLists() });
  }
  if (patch.reminders) {
    setupWaterReminder();
  }
  if (tray) {
    tray.setContextMenu(buildContextMenu());
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('config:changed', next);
  }
  chatWindow?.send('config:changed', next);
  if (prev.operatorId !== next.operatorId || patch.arkPetsRoot) broadcastLore();
  if (switched || prev.operatorId !== next.operatorId || prev.ai.memoryScope !== next.ai.memoryScope) {
    broadcastMemoryUpdate();
  }
}

function memoryId(cfg) {
  const base = resolveOperatorBaseId(cfg.operatorId, catalog.getEntry(cfg.operatorId)?.type);
  return cfg.activePetId === 'pet_default' ? base : cfg.activePetId + ':' + base;
}

function getActiveThreadKey(cfg = configStore.getAll()) {
  return resolveThreadKey(cfg.ai.memoryScope, memoryId(cfg));
}

// Desktop-only sessions need neither the handbook nor its voice line index.
// The first request from settings, chat or a conversation opens both files.
function getLoreStore() {
  return loadedLore ??= new LoreStore(
    path.join(app.getPath('userData'), 'operator-lore.json'),
    (url, opts) => net.fetch(url, opts),
    voices,
  );
}

function loreStatus() {
  const loreStore = getLoreStore();
  const { operatorId } = configStore.getAll();
  const entry = catalog.getEntry(operatorId);
  const { index, updatedAt } = loreStore.data;
  return {
    schemaVersion: loreStore.data.version, synced: !!updatedAt, operatorCount: Object.keys(index).length, updatedAt,
    syncing: !!loreStore.syncPromise,
    currentOperator: { name: entry?.name || operatorId, skinLabel: entry?.skinLabel, ...loreStore.getOperatorLore(operatorId, entry?.type) },
  };
}

function broadcastLore() {
  // Both consumers request a fresh snapshot before using updates.
  if (!loadedLore) return;
  const status = loreStatus();
  chatWindow?.send('lore:updated', status);
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('lore:updated', status);
}

function syncLore() {
  const loreStore = getLoreStore();
  if (loreStore.syncPromise) return loreStore.syncPromise;
  const task = loreStore.sync(configStore.getAll().assetSource?.mirror);
  broadcastLore();
  return task.finally(broadcastLore);
}

function getActiveMemory() {
  const cfg = configStore.getAll();
  const thread = memoryStore.getThread(getActiveThreadKey(cfg), 200);
  thread.operatorBaseId = resolveOperatorBaseId(cfg.operatorId, catalog.getEntry(cfg.operatorId)?.type);
  thread.doctorFacts = cfg.ai.memoryScope === 'hybrid' ? memoryStore.data.doctorProfile.facts : [];
  thread.memoryScope = cfg.ai.memoryScope;
  thread.operatorName = catalog.getEntry(cfg.operatorId)?.name || cfg.operatorId;
  return thread;
}

function broadcastMemoryUpdate() {
  const snapshot = getActiveMemory();
  chatWindow?.send('memory:updated', snapshot);
  for (const win of [manager.active.petWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send('memory:updated', snapshot);
  }
}

async function runConsolidation(threadKey, cfg, { force = false } = {}) {
  const failure = (message) => ({ ok: false, consolidatedCount: 0, addedFacts: 0, message });
  if (!cfg.ai.apiKey?.trim()) return failure('请先填写 API Key 并保存对话配置。');
  if (consolidatingThreads.has(threadKey)) return failure('当前记忆正在整理中，请稍候。');
  consolidatingThreads.add(threadKey);
  try {
    const batch = memoryStore.getPendingForConsolidation(threadKey, { force, maxBatch: 100 });
    if (!batch.length) return failure('至少需要 2 条未整理的消息，再聊几句吧。');
    const { rollingSummary, facts, conversationId } = memoryStore.getThread(threadKey, 0);
    // Scope is captured at send time. A later preferences change must never
    // promote private or legacy content into the shared doctor profile.
    const share = memoryStore.canShareBatch(cfg.ai.memoryScope, batch);
    const existingFacts = facts.map(f => ({ ...f, scope: 'operator' }));
    if (share) existingFacts.push(...memoryStore.data.doctorProfile.facts.map(f => ({ ...f, scope: 'doctor' })));
    const result = await consolidateMemory({
      ...cfg.ai, operatorName: catalog.getEntry(cfg.operatorId)?.name || '阿米娅',
      existingSummary: rollingSummary, existingFacts, messagesToDigest: batch,
    });
    if (!result.ok) throw new Error(result.error);
    if (getActiveThreadKey() !== threadKey || memoryStore.getThread(threadKey, 0).conversationId !== conversationId ||
        configStore.getAll().ai.memoryScope !== cfg.ai.memoryScope) return failure('会话已切换。');
    const addedFacts = memoryStore.applyConsolidation(threadKey, { share,
      rollingSummary: result.summary, newFacts: result.facts, consolidatedUpToId: batch.at(-1).id,
    });
    broadcastMemoryUpdate();
    return {
      ok: true, consolidatedCount: batch.length, addedFacts,
      message: `已整理 ${batch.length} 条消息，新增 ${addedFacts} 条记忆。`,
    };
  } catch (err) {
    console.warn('记忆整理失败', err.message);
    return failure(err.message);
  } finally {
    consolidatingThreads.delete(threadKey);
  }
}

function getPomodoroState() {
  if (!pomodoroTimer) return { active: false, remainingSec: 0 };
  const remainingSec = Math.max(0, Math.ceil((pomodoroEndAt - Date.now()) / 1000));
  return { active: true, remainingSec };
}


function broadcastPomodoroState() {
  const st = getPomodoroState();
  const petPill = st.active ? st : (focusGuard ? focusGuard.hudPillState() : st);
  chatWindow?.send('reminder:pomodoro-state', st);
  manager?.notifyReminder('reminder:pomodoro-state', petPill);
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
      context.record('finished', configStore.getAll().ai.context);
      stopPomodoro();
      busyUntil=Date.now()+15000;
      if (focusGuard) {
        focusGuard.onPomodoroFinish(mins);
        broadcastFocusState();
      } else {
        manager?.notifyReminder('reminder:trigger', {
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
  focusGuard?.onPomodoroStart(mins);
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
    busyUntil=Date.now()+15000;
    manager?.notifyReminder('reminder:trigger', {
      kind: 'water',
      title: '喝水休息提醒',
      detail: '已经连续工作一段时间啦，喝口水伸个懒腰吧！',
    });
  }, ms);
}

function registerIpc() {
  const sender = (event, id) => manager.getByWebContents(event.sender, id);
  noteWindows = createCompanionNoteWindows({
    BrowserWindow, dialog, manager, icon: createAppIcon, operatorName: id => catalog.getEntry(id)?.name,
  });
  ipcMain.handle('note:open', (event, id) => {
    if (event.sender !== settingsWindow?.webContents || id !== manager.active.id) {
      throw new Error('请从当前桌宠的设置页打开编辑窗口');
    }
    return noteWindows.open(id);
  });
  registerFurnitureIpc(ipcMain, {
    manager, settings: () => settingsWindow, screen, dialog, library: furnitureLibrary,
    preview: (pet, kind) => manager.furniture.preview(pet, kind),
  });
  registerSurfaceIpc(ipcMain, manager, {
    chat: chatWith,
    menu: (pet, available) => buildContextMenu(pet.id, available).popup({ window: pet.petWindow }),
    settings: id => { manager.setActivePet(id); openSettingsWindow(); },
  });
  const startup = createLoginStartup(app);
  ipcMain.handle('startup:get', () => startup ? startup.enabled() : null);
  ipcMain.handle('startup:set', (event, enabled) => {
    if (!startup || event.sender !== settingsWindow?.webContents || typeof enabled !== 'boolean') {
      throw new Error('无法更改系统登录项');
    }
    startup.set(enabled);
    return startup.enabled();
  });
  for (const [channel, method] of Object.entries({
    add: 'addPet', remove: 'removePet', duplicate: 'duplicatePet', select: 'setActivePet',
    update: 'updatePet', 'toggle-visible': 'togglePetVisible',
  })) ipcMain.handle('pets:' + channel, (_, ...args) => manager[method](...args));
  ipcMain.handle('config:get', event => {
    const cfg = configStore.getAll(sender(event)?.id);
    if (event.sender === settingsWindow?.webContents) cfg.shortcutUnavailable = shortcutUnavailable;
    return cfg;
  });
  for (const action of ['click', 'alert']) {
    ipcMain.handle('audio:resolve-' + action, (_event, options = {}, petId) => {
      const instance = sender(_event, petId);
      if (petId !== undefined && !instance) throw new Error('桌宠已移除');
      const cfg = configStore.getAll(instance?.id);
      cfg.audio.defaults = manager.pet(instance?.id || cfg.activePetId).audio;
      cfg.audio.perOperator = {};
      const requested = instance ? cfg.operatorId : options.operatorId || cfg.operatorId;
      // Stay in sync with the pet when its configured skin is unavailable.
      const operatorId = requested === cfg.operatorId ? catalog.getOperatorAssets(requested)?.id || requested : requested;
      const type = catalog.getEntry(operatorId)?.type;
      return currentAudioCache()[action](cfg.audio, { ...options, operatorId }, type);
    });
  }
  ipcMain.handle('audio:pick-file', async event => {
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
      title: '选择本地通知音', properties: ['openFile'],
      filters: [{ name: '音频文件', extensions: AUDIO_EXTENSIONS }],
    });
    return result.canceled ? null : customAudioPath(result.filePaths[0]);
  });
  ipcMain.handle('config:update', (_e, patch) => {
    if ('petShortcut' in patch || 'petShortcutEnabled' in patch) {
      if (_e.sender !== settingsWindow?.webContents) throw new Error('请在设置中心修改热键');
      const { petShortcutEnabled: enabled, petShortcut: key } = patch;
      let result;
      const saved = configurePetShortcut(enabled, key, () => {
        result = applyConfigPatch({ petShortcutEnabled: enabled, petShortcut: key });
      });
      if (!saved) throw new Error('热键不可用');
      shortcutUnavailable = false;
      return result;
    }
    if ('arkPetsRoot' in patch) throw new Error('请在素材库管理中选择目录');
    if ('pets' in patch || 'activePetId' in patch) throw new Error('请使用队列管理操作');
    return applyConfigPatch(patch, sender(_e)?.id);
  });

  // Lock before opening the folder dialog too, so no download can start while it is open.
  const fetchImpl = (url, opts) => net.fetch(url, opts);
  function fromSettings(event) {
    return settingsWindow && !settingsWindow.isDestroyed() && event.sender === settingsWindow.webContents &&
      event.senderFrame === settingsWindow.webContents.mainFrame;
  }
  function catalogTask(channel, task) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!fromSettings(event)) return { ok: false, error: '请从设置中心管理素材' };
      if (activeDownloadController) {
        return { ok: false, error: '正在下载素材、同步或选择目录，请稍后再试' };
      }
      const controller = new AbortController();
      activeDownloadController = controller;
      try {
        return await task(controller, ...args);
      } catch (err) {
        return { ok: false, error: controller.signal.aborted ? '已停止下载' : String(err.message || err) };
      } finally {
        activeDownloadController = null;
      }
    });
  }

  const location = createAssetLocation({
    store: configStore, current: () => catalog, proposed: defaultCacheRoot,
    parent: () => settingsWindow, dialog, fetchImpl,
    onActivated(nextCatalog, prev, next, patch) {
      catalog = nextCatalog;
      manager.sync(prev, next, true);
      publishConfig(prev, next, patch);
    },
  });
  ipcMain.handle('catalog:meta', () => ({
    ...location.meta(),
    isDownloading: Boolean(downloadProgress),
    downloadProgress,
  }));
  catalogTask('catalog:pick-folder', location.pick);
  catalogTask('catalog:retry-folder', location.retry);

  catalogTask('catalog:sync-index', location.syncIndex);

  catalogTask('catalog:download-operator', async (controller, id) => {
    const requested = catalog.getEntry(id);
    if (!requested) {
      return { ok: false, error: '干员不存在于当前目录索引中' };
    }
    const cfg = configStore.getAll();
    const targetRoot = await location.confirmDownload(controller, '下载「' + requested.name + '」的模型素材');
    if (!targetRoot) return { ok: false, canceled: true };
    const target = targetCatalog(catalog, targetRoot);
    const entry = target.getEntry(id);
    if (!entry) return { ok: false, error: '所选目录中没有这款模型，请先同步目录。' };
    let progress = { mode: 'single' };
    try {
      await downloadOperatorAssets(entry, targetRoot, {
        fetchImpl,
        signal: controller.signal,
        onProgress: p => {
          progress = { ...p, mode: 'single' };
          broadcastDownloadProgress({ ...progress, phase: 'downloading' });
        },
        mirror: cfg.assetSource?.mirror || 'jsdelivr',
        customBaseUrl: cfg.assetSource?.customBaseUrl || '',
      });
      controller.signal.throwIfAborted();
      if (target.getEntry(id) !== entry || !target.refreshEntryStatus(id)) {
        throw new Error('素材目录已变更或文件不完整，请重新选择服装。');
      }
      if (target !== catalog) location.select(targetRoot);
      broadcastDownloadProgress({ ...progress, phase: 'done', completed: progress.total });
      return { ok: true, meta: location.meta() };
    } catch (err) {
      const cancelled = controller.signal.aborted;
      broadcastDownloadProgress({ ...progress, phase: cancelled ? 'cancelled' : 'failed', errorSummary: err.message });
      return { ok: false, error: cancelled ? '已停止下载' : String(err.message || err) };
    }
  });

  catalogTask('catalog:download-batch', async (controller, mode = 'starter') => {
    const cfg = configStore.getAll();
    if (!catalog.hasIndex) {
      return { ok: false, error: '请先获取在线干员目录' };
    }
    const targetRoot = await location.confirmDownload(controller, mode === 'all' ? '下载全部模型素材' : '下载热门干员素材');
    if (!targetRoot) return { ok: false, canceled: true };
    const target = targetCatalog(catalog, targetRoot);

    let entries = [];
    if (mode === 'all') {
      entries = target.getAllEntries();
    } else {
      entries = STARTER_OPERATOR_IDS.map((id) => target.getEntry(id)).filter(Boolean);
      if (entries.length === 0) {
        entries = target.getAllEntries().slice(0, 5);
      }
    }

    try {
      const result = await downloadOperatorBatch(entries, targetRoot, {
        fetchImpl,
        mirror: cfg.assetSource?.mirror || 'jsdelivr',
        customBaseUrl: cfg.assetSource?.customBaseUrl || '',
        concurrency: mode === 'all' ? 5 : 3,
        signal: controller.signal,
        onProgress: (p) => broadcastDownloadProgress({ ...p, mode }),
      });
      location.finishBatch(target, result);
      if (result.phase === 'failed') {
        return { ok: false, result, error: `${result.failed} 个模型下载失败：${result.errorSummary}` };
      }
      return { ok: true, result, meta: location.meta() };
    } catch (err) {
      broadcastDownloadProgress({ ...downloadProgress, phase: 'failed', mode, errorSummary: err.message });
      return { ok: false, error: String(err.message || err) };
    }
  });

  ipcMain.handle('catalog:cancel-download', event => {
    if (fromSettings(event) && activeDownloadController) {
      activeDownloadController.abort(new Error('User cancelled download'));
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('catalog:search-groups', async (_e, query, tagFilter, currentId) => {
    await catalog.prepareModels();
    return catalog.searchGroups(query, Infinity, tagFilter, currentId);
  });
  ipcMain.handle('catalog:get-group', async (_e, id) => {
    await catalog.prepareModels();
    const group = catalog.getOperatorGroup(id);
    return group && { ...group, baseId: resolveOperatorBaseId(id, group.type),
      voiceLangs: Object.keys(voices.tracks(id, group.type)) };
  });
  ipcMain.handle('catalog:search', async (_e, query, tagFilter) => {
    await catalog.prepareModels();
    return catalog.search(query, 180, tagFilter);
  });
  ipcMain.handle('catalog:get', async (_e, id) => {
    const item = catalog.getOperatorAssets(id);
    if (!item) return null;
    const virtualSkelFile = resolveVirtualSkeletonFile(item.skelFile, item.skelPath);
    return {
      ...item,
      animationPatch: await readAnimationPatch(item.id, app.isPackaged ? getBuiltinResourcesDir(app) : undefined),
      skelUrl: catalog.modelUrl(item.id, virtualSkelFile),
      atlasUrl: catalog.modelUrl(item.id, item.atlasFile),
      pngUrl: catalog.modelUrl(item.id, item.pngFile),
    };
  });

  ipcMain.on('chat:toggle', e => {
    const pet = sender(e);
    if (pet) chatWith(pet.id);
    else if (e.sender === settingsWindow?.webContents) toggleChat();
  });
  ipcMain.on('chat:close', () => chatWindow.close());
  ipcMain.on('chat:redock', () => chatWindow.redock());
  ipcMain.on('chat:set-always-on-top', (_event, flag) => chatWindow.setAlwaysOnTop(flag));
  ipcMain.handle('chat:get-state', () => chatWindow.getState());

  ipcMain.on('walk:set-guide', (event, mode) => {
    if (event.sender === settingsWindow?.webContents && ['off', 'preview', 'edit'].includes(mode)) {
      manager.active.walkGuide.setMode(mode);
    }
  });

  ipcMain.on('walk:update-guide', (event, action, commit) => {
    if (event.sender !== settingsWindow?.webContents) return;
    manager.active.walkGuide.update(action, commit === true, false);
  });

  ipcMain.handle('walk:use-current-height', () => {
    const { area, y } = manager.active.coordinates();
    const groundOffsetPx = computeGroundOffsetFromWindowY(area, y, 420);
    manager.active.walkGuide.update({ type: 'height', groundOffsetPx }, true, false);
    return configStore.getAll();
  });
  ipcMain.handle('walk:snap-now', e => {
    (sender(e) || manager.active).walkController.snapToTrack(true);
    return true;
  });

  ipcMain.on('app:open-settings', (_e, page) => {
    if (sender(_e)) manager.setActivePet(sender(_e).id);
    const target = ['lore', 'memory', 'ai-setup'].includes(page) ? page : false;
    openSettingsWindow(target);
  });

  ipcMain.handle('tool:focus', (_e, toolId) => focusToolWindow(toolId));

  ipcMain.handle('monitor:approval-hook', async (e, tool, enable) => {
    if (e.sender !== settingsWindow?.webContents || !['codex', 'claude', 'mimo'].includes(tool)) return;
    const { label, hookHome } = monitorManager.monitors[tool];
    try {
      const current = approvalHook(tool, hookHome);
      if (typeof enable !== 'boolean' || current.enabled === enable) return current;
      const action = enable ? '安装' : '移除';
      const { response } = await dialog.showMessageBox(settingsWindow, {
        type: 'question', buttons: [action, '取消'], defaultId: 1, cancelId: 1,
        message: `${action} ${label} 的审批提醒 Hook？`,
        detail: `将更新 ${current.file}\n\n` + (enable
          ? '请求权限时将运行本地脚本，只记录匿名会话标记和时间。脚本不会批准或拒绝操作。'
          : '仅移除 ArkMates 的提醒配置，保留其他 Hook。重启对应工具后生效。'),
      });
      if (response !== 0) return current;
      return approvalHook(tool, hookHome, enable);
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('monitor:test-alert', (_e, toolId = 'codex', approval = false) => {
    if (!Object.hasOwn(monitorManager.monitors, toolId)) return false;
    const label = monitorManager.monitors[toolId].label;
    manager.monitorStatus({
      tool: toolId,
      label,
      state: approval ? 'approval' : 'completed',
      preview: true,
      detail: `${label} 对话已完成！（测试提醒）`,
      ...monitorManager.statusLists(),
      mutedByFocus: false,
      timestamp: Date.now(),
    });
    return true;
  });

  ipcMain.handle('reminder:start-pomodoro', () => startPomodoro());
  ipcMain.handle('reminder:stop-pomodoro', () => stopPomodoro());
  ipcMain.handle('reminder:pomodoro-state', () => getPomodoroState());

  ipcMain.handle('memory:get', getActiveMemory);
  ipcMain.handle('memory:add-fact', (_e, { text, category, doctor } = {}) => {
    memoryStore.addFact(doctor && configStore.getAll().ai.memoryScope === 'hybrid' ? 'doctor' : getActiveThreadKey(), text, category);
    broadcastMemoryUpdate();
  });
  ipcMain.handle('memory:delete-fact', (_e, factId, doctor) => {
    memoryStore.deleteFact(doctor && configStore.getAll().ai.memoryScope === 'hybrid' ? 'doctor' : getActiveThreadKey(), factId);
    broadcastMemoryUpdate();
  });
  ipcMain.handle('memory:clear', (_e, opts) => {
    conversations.cancelRequest(null, false);
    memoryStore.clearMessages(getActiveThreadKey(), { keepFacts: opts?.keepFacts !== false });
    broadcastMemoryUpdate();
  });
  ipcMain.handle('memory:consolidate-now', () => {
    const cfg = configStore.getAll();
    return runConsolidation(getActiveThreadKey(cfg), cfg, { force: true });
  });
  ipcMain.handle('memory:open-file', () => {
    const filePath = memoryStore.ensureFileExists();
    shell.showItemInFolder(filePath);
    return filePath;
  });
  ipcMain.handle('ai:test-connection', async (event, draft) => {
    if (event.sender !== settingsWindow?.webContents) return { ok: false, error: '请从设置页测试连接。' };
    try {
      const { apiBase, apiKey, model } = draft;
      return await testConnection({ apiBase, apiKey, model, localTimeoutSeconds: configStore.getAll().ai.localTimeoutSeconds });
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('lore:get-status', loreStatus);
  ipcMain.handle('lore:sync', async () => {
    try {
      await syncLore();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  ipcMain.handle('lore:set-custom-note', (_event, charId, note) => {
    if (charId !== loreStatus().currentOperator.charId) throw new Error('当前干员已变更。');
    getLoreStore().setCustomNote(charId, note);
    broadcastLore();
  });

  ipcMain.handle('chat:send', (_, payload) => conversations.sendMessage(payload));
  ipcMain.handle('chat:regenerate', (_, payload) => conversations.regenerateLast(payload));
  ipcMain.handle('chat:cancel', (_, requestId) => conversations.cancelRequest(requestId));
  for (const [channel, method] of Object.entries({
    'list-sessions': 'listConversations', 'new-session': 'createConversation',
    'switch-session': 'switchConversation', 'delete-session': 'deleteConversation',
  })) {
    ipcMain.handle('chat:' + channel, (_, id) => {
      const cfg = configStore.getAll();
      if (method === 'listConversations') return memoryStore.listConversations(cfg.ai.memoryScope, memoryId(cfg));
      conversations.cancelRequest(null, false);
      memoryStore[method](cfg.ai.memoryScope, memoryId(cfg), id);
      broadcastMemoryUpdate();
      return getActiveMemory();
    });
  }
}

const isSmokeTest = process.argv.includes('--smoke-test');
if (!isSmokeTest) {
  // The bootstrap acquired the single-instance lock before reserving a boot.
  app.on('second-instance', () => {
    manager?.showAll();
    openSettingsWindow();
  });
}

app.whenReady().then(async () => {
  // macOS: run as a menu-bar accessory so the pet app has no Dock icon and
  // does not appear in the Cmd+Tab app switcher.
  if (process.platform === 'darwin') app.setActivationPolicy('accessory');
  if (!isSmokeTest) require('./reporter').installReporter({ app, ipcMain, dialog, BrowserWindow, screen, icon: createAppIcon });
  const userDataDir = app.getPath('userData');
  voices = new VoiceCatalog(path.join(userDataDir, 'voice-index.json'));

  const cfgPath = path.join(userDataDir, 'config.json');
  const legacyCfgPath = path.join(app.getPath('appData'), 'ark-ai-pet', 'config.json');
  if (!fs.existsSync(cfgPath) && fs.existsSync(legacyCfgPath)) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.copyFileSync(legacyCfgPath, cfgPath);
  }
  configStore = new ConfigStore(cfgPath);
  const cfg = configStore.getAll();
  // Auto-hide and update reminders share the worker's active Space result.
  const foregroundFullscreen = () => isFullscreen({ activeSpace: fullscreenDisplayProbe?.activeSpace() });
  updates = createUpdateHost({
    isQuiet: foregroundFullscreen,
    settings: () => settingsWindow, icon: createAppIcon,
    refreshTray: () => tray?.setContextMenu(buildContextMenu()),
    upgrading: fs.existsSync(cfgPath), legacyIgnored: cfg.ignoredUpdateVersion,
    risks: () => [
      conversations?.active && 'AI 对话生成',
      pomodoroTimer && '番茄钟',
      activeDownloadController && '素材下载',
      consolidatingThreads.size && '整理记忆',
    ].filter(Boolean),
  });

  defaultCacheRoot = defaultAssetRoot({
    userData: userDataDir, packaged: app.isPackaged,
    appPath: app.getAppPath(), exe: process.execPath, platform: process.platform, appImage: process.env.APPIMAGE,
  });
  const library = loadAssetLibrary({ configured: cfg.arkPetsRoot, proposed: defaultCacheRoot, userData: userDataDir });
  catalog = library.catalog;
  if (library.remember) configStore.update({ arkPetsRoot: library.remember });
  memoryStore = new MemoryStore(path.join(userDataDir, 'companion-memory.json'), name =>
    catalog.getAllEntries().find(item => item.type === 'Operator' && item.name === name)?.id);
  conversations = new ConversationService({
    config: () => configStore.getAll(), memoryId, memory: memoryStore, entry: id => catalog.getEntry(id),
    prepare: (id, type) => getLoreStore().prepareLore(id, type, syncLore),
    describe: flags => context.describe(flags, getPomodoroState().active),
    emit: (channel, payload) => chatWindow?.send(channel, payload),
    updated: broadcastMemoryUpdate, consolidate: runConsolidation,
    react: () => manager.active.send('pet:react'),
  });
  monitorManager = new MonitorManager(cfg.monitors);
  powerPolicy = bindPowerPolicy({
    store: configStore, screen, monitors: monitorManager, power: powerMonitor,
    changed() {
      if (configStore.data.performance.onBattery && manager) {
        for (const [id, pet] of manager.instances) {
          pet.send('config:changed', petConfig(configStore, id), false);
        }
      }
      if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.webContents.send('power:changed', configStore.onBatteryPower);
      }
    },
  });

  monitorManager.on('status', async (evt) => {
    if (evt.state === 'completed') context.record('task', configStore.getAll().ai.context);
    let mutedByFocus = false;
    if (['completed', 'approval'].includes(evt.state) && configStore.getAll().dndWhenFocused) {
      // The foreground check gates sound and bubbles, not the live status list.
      manager.monitorStatus({ state: 'idle', ...monitorManager.statusLists() });
      mutedByFocus = await isToolFocused(evt.tool);
      if (!monitorManager.monitors[evt.tool]?.enabled) return;
      if (evt.state === 'approval' && !monitorManager.monitors[evt.tool].approvals.size) return;
    }
    manager.monitorStatus({ ...evt, mutedByFocus, ...monitorManager.statusLists() });
  });

  furnitureLibrary = new FurnitureLibrary(path.join(userDataDir, 'furniture'),
    bytes => nativeImage.createFromBuffer(bytes),
    (bytes, info) => validateWebP(settingsWindow, MessageChannelMain, bytes, info),
    path.join(getBuiltinAssetsDir(app), 'furniture'));
  manager = new PetManager({ BrowserWindow, screen, configStore, context,
    furnitureItems: () => furnitureLibrary.items(),
    settings: () => settingsWindow, changed: publishConfig });
  configurePetShortcut = createPetShortcut(globalShortcut, manager);
  if (!isSmokeTest && cfg.petShortcutEnabled && !configurePetShortcut(true, cfg.petShortcut)) {
    console.warn('桌宠显隐热键不可用', cfg.petShortcut);
    shortcutUnavailable = true;
  }
  registerAssetProtocol();
  daily=new Daily(path.join(path.dirname(cfgPath),'daily.json'),deliverDaily);
  const focusDriver = createFocusWindowDriver();
  focusGuard = new FocusGuard({
    file: path.join(path.dirname(cfgPath), 'focus-guard.json'),
    probe: isSmokeTest ? null : focusDriver.probe,
    probeVisible: isSmokeTest ? null : focusDriver.probeVisible,
    listApps: isSmokeTest ? null : focusDriver.listApps,
    dismiss: isSmokeTest ? null : focusDriver.dismiss,
    deliver: deliverFocus,
    onPassChange: () => {
      broadcastPomodoroState();
      broadcastFocusState();
    },
    getOperatorContext: () => {
      const cur = configStore.getAll();
      const entry = catalog?.getEntry(cur.operatorId);
      const lore = getLoreStore().getOperatorLore(cur.operatorId, entry?.type);
      return {
        operatorId: cur.operatorId,
        operatorName: entry?.name || cur.operatorId,
        type: entry?.type || 'Operator',
        nickname: cur.ai?.userNickname?.trim() || '博士',
        lore,
      };
    },
  });
  ipcMain.handle('focus:action', async (event, action, value) => {
    const isSettings = event.sender === settingsWindow?.webContents;
    const isPet = Boolean(manager.getByWebContents(event.sender));
    if (!isSettings && (!isPet || !['resist', 'allow', 'cancel-pass', 'cancel-break', 'toggle-todo', 'open', 'read'].includes(action))) return null;
    if (action === 'open') {
      openSettingsWindow('focus');
      return focusGuard.view();
    }
    const result = action === 'read' ? focusGuard.view() : await focusGuard.act(action, value);
    broadcastPomodoroState();
    broadcastFocusState();
    return result;
  });
  ipcMain.handle('daily:action',(event,action,value,start,id,preview)=>{
    const settings=event.sender===settingsWindow?.webContents;
    if (!settings && (!id || !manager.getByWebContents(event.sender,id) || !['done','skip','later','undo','open'].includes(action))) return;
    if (action==='open') return openSettingsWindow('daily');
    if (!settings && preview) return daily.preview(action,value,start);
    const result=action==='read' ? {} : daily.act(action,value,start,id);
    if (!settings) return result;
    return {...daily.view(),...result,pets:configStore.data.pets.map((p,i)=>({
      id:p.id,name:(i+1)+' · '+(p.name || catalog.getEntry(p.operatorId)?.name || p.operatorId)
    }))};
  });
  registerIpc();
  if (!isSmokeTest) {
    let macDisplays = [];
    if (process.platform === 'darwin') {
      fullscreenDisplayProbe = createFullscreenDisplayProbe();
      fullscreenDisplayWatch = createFullscreenDisplayWatch(
        displays => manager.setFullscreenDisplays(displays),
        async () => {
          try {
            const state = await fullscreenDisplayProbe.query(screen.getAllDisplays().map(display => display.id));
            macDisplays = state.displays;
            return state;
          } catch (error) {
            macDisplays = [];
            throw error;
          }
        },
      );
      await fullscreenDisplayWatch.enable(true);
    }
    fullscreenWatch = createFullscreenWatch((all, displays) => manager.setAutoHide(all, displays),
      createWindowCoverage({ screen, foregroundFullscreen, spaces: () => macDisplays }));
    if (cfg.hideOnFullscreen) await fullscreenWatch.enable(true, cfg);
  }
  manager.initFromConfig();
  powerMonitor.on('resume', () => {
    for (const instance of manager.instances.values()) {
      instance.send('audio:wake');
      instance.send('routine:resume');
    }
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('audio:wake');
  });
  if (!isSmokeTest) setInterval(() => manager.savePositions(), 30000).unref();
  chatWindow = createChatWindow(BrowserWindow, {
    configStore, getAnchor: () => manager.active.getChatAnchor(),
    setPaused: active => manager.active?.walkController.setPauseReason('chat', active),
  });
  const handleDisplayChange = () => manager.handleDisplayChange();
  screen.on('display-metrics-changed', handleDisplayChange);
  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  try {
    createTray();
  } catch (error) {
    if (process.platform === 'darwin') app.setActivationPolicy('regular');
    console.warn('Tray unavailable', error.message);
  }
  app.on('activate', () => {
    manager.showAll();
    openSettingsWindow();
  });
  setupWaterReminder();
  dailyTimer=setInterval(()=>{
    if (!daily.c.enabled) return;
    const previous=daily.s.start;
    try {
      daily.roll(Date.now());
      if (previous!==daily.s.start) deliverDaily('clear');
      daily.tick();
    } catch (err) { console.error('Daily reminder failed',err); }
  },3000);
  monitorManager.startAll();
  if (!isSmokeTest) {
    focusTimer = setInterval(() => {
      focusGuard?.tick().catch(err => console.error('FocusGuard tick failed', err));
    }, 1200);
    if (catalog.hasIndex && !getLoreStore().data.updatedAt) {
      syncLore().catch(() => {});
    }
  }

  const needsAssetSetup = !catalog.hasIndex || catalog.getCatalogMeta().downloadedCount === 0;
  if (!isSmokeTest && ((!manager.suspended && cfg.openSettingsOnStart !== false) || needsAssetSetup)) {
    openSettingsWindow();
  }

  syncChatShortcut(globalShortcut, chatShortcutEnabled(cfg.ai), toggleChat);

  if (getRuntimeContext()?.isOverlay) await waitForBootRenderers(manager, settingsWindow);
  if (quitting) return;
  markBootHealthy(userDataDir);
  if (!isSmokeTest) updates.start();

  if (process.argv.includes('--smoke-test')) {
    const { petWindow } = manager.active;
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
}).catch(error => {
  if (!quitting && !markBootFailed(error)) throw error;
});

app.on('before-quit', event => {
  // Waiting for a draft is a deferral. Only abandon the pending update if
  // the user chooses to keep editing or the save fails.
  if (noteWindows?.guardQuit(() => app.quit(), () => updates?.cancelPendingInstall())) {
    event.preventDefault();
    return;
  }
  if (updates?.guardQuit()) {
    updates?.cancelPendingInstall?.();
    event.preventDefault();
    return;
  }
  quitting = true;
  updates?.stop();
  clearInterval(dailyTimer);
  clearInterval(focusTimer);
  fullscreenWatch?.stop();
  fullscreenDisplayWatch?.stop();
  fullscreenDisplayProbe?.stop();
  conversations?.cancelRequest(null, false);
  chatWindow?.quit();
  manager?.active?.walkGuide.stop();
  manager?.savePositions();
});

app.on('will-quit', () => {
  updates?.commitOnQuit?.();
  globalShortcut.unregisterAll();
  manager?.destroyAll();
  powerPolicy?.dispose();
  if (monitorManager) monitorManager.stopAll();
  stopPomodoro();
  if (waterTimer) clearInterval(waterTimer);
});

// Stay resident while the tray or macOS Dock can reopen the app.
app.on('window-all-closed', () => {
  if (!tray && !manager?.suspended && process.platform !== 'darwin') app.quit();
});
