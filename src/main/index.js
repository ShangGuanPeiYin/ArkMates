const { app, BrowserWindow, Tray, Menu, ipcMain, protocol, net, globalShortcut, nativeImage, screen, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ConfigStore } = require('./configStore');
const { createUpdateChecker, isWindowsInstall } = require('./updates');
const { AudioCache, AUDIO_EXTENSIONS, audioRoot, cachePath, customAudioPath } = require('./audioCache');
const { chatShortcutEnabled, syncChatShortcut, chatMenuLabel } = require('./chatShortcut');
const {
  AssetCatalog,
  rewriteAtlasTextureUrls,
  resolveVirtualSkeletonFile,
  resolveAssetFilePath,
} = require('./assetCatalog');
const { downloadCatalogIndex, downloadOperatorAssets, downloadOperatorBatch } = require('./assetDownloader');
const { WalkController, computeTrackBounds, computeGroundOffsetFromWindowY } = require('./walkController');
const { MonitorManager } = require('./monitors/monitorManager');
const { isToolFocused, focusToolWindow } = require('./windowHelper');
const { createWalkGuide } = require('./walkGuide');
const { createPetMouse } = require('./petMouse');
const { createPetBandWindow, showPetWindow } = require('./petWindow');
const { createChatWindow } = require('./chatWindow');
const { ConversationService } = require('./conversationService');
const { CompanionContext } = require('./companionContext');
const { resolveOperatorBaseId } = require('./loreStore');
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

let petWindow = null;
let petMouse = null;
let settingsWindow = null;
let tray = null;
let checkUpdates;
let configStore = null;
const { LoreStore } = require('./loreStore');
let loreStore = null;
let memoryStore = null;
const consolidatingThreads = new Set();
let catalog = null;
let monitorManager = null;
let walkController = null;
let walkGuide = null;

let pomodoroTimer = null;
let pomodoroEndAt = 0;
let waterTimer = null;
let activeDownloadController = null;
let downloadProgress = null;

function getDefaultCacheRoot() {
  return path.join(app.getPath('userData'), 'ark-models');
}

function resolveInitialAssetsRoot(configuredRoot) {
  if (configuredRoot && fs.existsSync(path.join(configuredRoot, 'models_data.json'))) {
    return configuredRoot;
  }
  const cacheRoot = getDefaultCacheRoot();
  if (fs.existsSync(path.join(cacheRoot, 'models_data.json'))) {
    return cacheRoot;
  }
  if (configuredRoot) {
    return configuredRoot;
  }
  return '';
}

function broadcastDownloadProgress(payload) {
  downloadProgress = payload.phase === 'downloading' ? payload : null;
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('catalog:download-progress', payload);
  }
}

function getIconSearchDirs() {
  const dirs = [];
  if (app.isPackaged && process.resourcesPath) {
    dirs.push(path.join(process.resourcesPath, 'assets'));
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
function currentAudioCache() {
  const root = audioRoot(configStore.getAll().arkPetsRoot, app.getPath('userData'));
  if (audioCache?.root !== root) audioCache = new AudioCache(root, (url, opts) => net.fetch(url, opts));
  return audioCache;
}

function registerAssetProtocol() {
  protocol.handle('arkpet', (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname === 'audio') {
        let file;
        if (url.pathname.startsWith('/cache/')) {
          file = cachePath(currentAudioCache().root, decodeURIComponent(url.pathname.slice(7)));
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
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length < 2) {
        return new Response('Bad path', { status: 400 });
      }
      const operatorId = decodeURIComponent(parts[0]);
      const fileName = decodeURIComponent(parts.slice(1).join('/'));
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
        const safeAtlas = rewriteAtlasTextureUrls(rawAtlas);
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

const PET_WIN_W = 360;
const PET_WIN_H = 420;
let petBandWorkArea = null;
let petActorScreenX = 0;
let petBandY = 0;
let dragPosition = null;

function getPetBandWorkArea() {
  return petBandWorkArea || screen.getPrimaryDisplay().workArea;
}

function syncPetBandWindow(workArea, bandY) {
  if (!workArea) return;
  const nextY = Math.round(bandY);
  const nextArea = {
    x: Math.round(workArea.x),
    y: Math.round(workArea.y),
    width: Math.round(workArea.width),
    height: Math.round(workArea.height),
  };
  const changed =
    !petBandWorkArea ||
    petBandWorkArea.x !== nextArea.x ||
    petBandWorkArea.width !== nextArea.width ||
    petBandWorkArea.height !== nextArea.height ||
    petBandY !== nextY;
  petBandWorkArea = nextArea;
  petBandY = nextY;
  if (changed && petWindow && !petWindow.isDestroyed()) {
    petWindow.setBounds({
      x: nextArea.x,
      y: nextY,
      width: nextArea.width,
      height: PET_WIN_H,
    });
  }
}

function buildActorPosPayload({ x, vx = 0, minX, maxX, glideMinX, glideMaxX, moving = false, immediate = false } = {}) {
  const workArea = getPetBandWorkArea();
  const cfg = configStore ? configStore.getAll() : null;
  const track = (Number.isFinite(minX) && Number.isFinite(maxX))
    ? { minWinX: minX, maxWinX: maxX }
    : computeTrackBounds(workArea, cfg?.walk, PET_WIN_W, PET_WIN_H);
  const screenX = Number.isFinite(x) ? x : petActorScreenX;
  return {
    actorX: screenX - workArea.x,
    vx: Number.isFinite(vx) ? vx : 0,
    minActorX: track.minWinX - workArea.x,
    maxActorX: track.maxWinX - workArea.x,
    glideMinActorX: (Number.isFinite(glideMinX) ? glideMinX : Math.min(track.minWinX, screenX)) - workArea.x,
    glideMaxActorX: (Number.isFinite(glideMaxX) ? glideMaxX : Math.max(track.maxWinX, screenX)) - workArea.x,
    moving: Boolean(moving),
    immediate: Boolean(immediate),
  };
}

function sendPetActorPos(payload) {
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('pet:actor-pos', buildActorPosPayload(payload));
  }
}

function createPetWindow() {
  const cfg = configStore.getAll();
  const display = (typeof cfg.windowX === 'number' && typeof cfg.windowY === 'number')
    ? screen.getDisplayNearestPoint({
        x: Math.round(cfg.windowX + PET_WIN_W / 2),
        y: Math.round(cfg.windowY + PET_WIN_H / 2),
      }).workArea
    : screen.getPrimaryDisplay().workArea;
  const winW = PET_WIN_W;
  const winH = PET_WIN_H;
  const track = computeTrackBounds(display, cfg.walk, winW, winH);
  const defaultX = Math.round(Math.min(track.maxWinX, Math.max(track.minWinX, display.x + display.width - winW - 40)));
  const defaultY = track.groundWinY;

  const x = typeof cfg.windowX === 'number'
    ? Math.round(Math.min(track.maxWinX, Math.max(track.minWinX, cfg.windowX)))
    : defaultX;
  const y = cfg.walk?.snapToGround !== false
    ? track.groundWinY
    : (typeof cfg.windowY === 'number' ? cfg.windowY : defaultY);

  petBandWorkArea = {
    x: Math.round(display.x),
    y: Math.round(display.y),
    width: Math.round(display.width),
    height: Math.round(display.height),
  };
  petActorScreenX = x;
  petBandY = Math.round(y);

  petWindow = createPetBandWindow(BrowserWindow, {
    width: petBandWorkArea.width,
    height: winH,
    x: petBandWorkArea.x,
    y: petBandY,
  });
  petMouse = createPetMouse(petWindow, screen);
  petWindow.webContents.once('did-finish-load', () => {
    sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
  });
  petWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'));

  petWindow.webContents.on('render-process-gone', () => walkGuide?.stop());
  petWindow.webContents.on('did-start-loading', () => walkGuide?.stop());
  petWindow.on('closed', () => {
    walkGuide?.stop();
    petMouse = null;
    petWindow = null;
  });
}

function openSettingsWindow(target = false) {
  const page = target === true ? 'memory' : (['memory', 'lore', 'ai-setup'].includes(target) ? target : '');
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    if (page === 'lore') settingsWindow.webContents.send('settings:lore');
    else if (page === 'ai-setup') settingsWindow.webContents.send('settings:ai-setup');
    else if (page === 'memory') settingsWindow.webContents.send('settings:memory');
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 960,
    height: 690,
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

  settingsWindow.webContents.on('did-finish-load', () => walkGuide?.publish());
  settingsWindow.webContents.on('did-start-loading', () => walkGuide?.stop());
  settingsWindow.webContents.on('render-process-gone', () => walkGuide?.stop());
  settingsWindow.loadFile(path.join(__dirname, '..', 'renderer', 'settings.html'), page ? { hash: page } : {});
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    walkGuide?.stop();
  });
}

let chatWindow;
let petBody;

function getChatAnchor() {
  const workArea = getPetBandWorkArea();
  const center = petActorScreenX + PET_WIN_W / 2;
  const bottom = petBandY + PET_WIN_H - 24;
  const height = Math.round(260 * configStore.getAll().scale);
  const petRect = petBody ? {
    left: workArea.x + petBody[0], top: petBandY + petBody[1],
    right: workArea.x + petBody[2], bottom: petBandY + petBody[3],
  } : { left: center - height / 2, top: bottom - height, right: center + height / 2, bottom };
  return { workArea, petRect };
}

function toggleChat() {
  if (configStore.getAll().ai.chatEnabled) chatWindow?.toggle();
}

function buildContextMenu() {
  const cfg = configStore.getAll();
  return Menu.buildFromTemplate([
    {
      visible: cfg.ai.chatEnabled,
      label: chatMenuLabel(chatShortcutEnabled(cfg.ai)),
      click: toggleChat,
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
    {
      label: '检查更新',
      click: () => checkUpdates(true),
    },
    { type: 'separator' },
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
  tray.on('click', () => showPetWindow(petWindow));
}

function applyConfigPatch(patch) {
  const prev = configStore.getAll();
  const next = configStore.update(patch);
  if (prev.operatorId !== next.operatorId || prev.ai.memoryScope !== next.ai.memoryScope) {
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
  if (patch.arkPetsRoot && patch.arkPetsRoot !== prev.arkPetsRoot) {
    catalog.setRoot(next.arkPetsRoot);
  }
  if (patch.monitors) {
    monitorManager.applyConfig(next.monitors);
  }
  if (patch.reminders) {
    setupWaterReminder();
  }
  if (walkController && (patch.walk || patch.scale !== undefined || patch.lockPosition !== undefined || patch.randomWalk !== undefined)) {
    walkController.updateConfig({
      walk: next.walk,
      scale: next.scale,
      lockPosition: next.lockPosition,
      randomWalk: next.randomWalk,
    });
  }
  if (tray) {
    tray.setContextMenu(buildContextMenu());
  }
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send('config:changed', next, patch.operatorId !== undefined);
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('config:changed', next);
  }
  chatWindow?.send('config:changed', next);
  if (prev.operatorId !== next.operatorId || patch.arkPetsRoot) broadcastLore();
  if (prev.operatorId !== next.operatorId || prev.ai.memoryScope !== next.ai.memoryScope) {
    broadcastMemoryUpdate();
  }
  return next;
}

function getActiveThreadKey(cfg = configStore.getAll()) {
  return resolveThreadKey(cfg.ai.memoryScope, cfg.operatorId, catalog.getEntry(cfg.operatorId)?.type);
}

function loreStatus() {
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
  const status = loreStatus();
  chatWindow?.send('lore:updated', status);
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send('lore:updated', status);
}

function syncLore() {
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
  for (const win of [petWindow, settingsWindow]) {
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
    if (memoryStore.getThread(threadKey, 0).conversationId !== conversationId ||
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
  chatWindow?.send('reminder:pomodoro-state', st);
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
      context.record('finished', configStore.getAll().ai.context);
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
  for (const action of ['click', 'alert']) {
    ipcMain.handle('audio:resolve-' + action, (_event, options = {}) => {
      const cfg = configStore.getAll();
      const requested = options.operatorId || cfg.operatorId;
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
    if (activeDownloadController && Object.hasOwn(patch, 'arkPetsRoot') &&
        patch.arkPetsRoot !== configStore.getAll().arkPetsRoot) {
      throw new Error('素材任务进行中，请稍后切换目录');
    }
    return applyConfigPatch(patch);
  });

  // Lock before opening the folder dialog too, so no download can start while it is open.
  const fetchImpl = (url, opts) => net.fetch(url, opts);
  function catalogTask(channel, task) {
    ipcMain.handle(channel, async (_event, ...args) => {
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

  ipcMain.handle('catalog:meta', () => ({
    ...catalog.getCatalogMeta(),
    defaultCacheRoot: getDefaultCacheRoot(),
    isDownloading: Boolean(downloadProgress),
    downloadProgress,
  }));

  catalogTask('catalog:pick-folder', async (controller) => {
    const parentWin = settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : undefined;
    const res = await dialog.showOpenDialog(parentWin, {
      title: '选择 ArkPets / Ark-Models 素材根目录（需包含 models_data.json）',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    const chosen = res.filePaths[0];
    if (!fs.existsSync(path.join(chosen, 'models_data.json'))) {
      return {
        ok: false,
        error: '所选文件夹中未找到 models_data.json，请选择完整的 ArkPets 或 Ark-Models 根目录。',
      };
    }
    controller.signal.throwIfAborted();
    applyConfigPatch({ arkPetsRoot: chosen });
    return { ok: true, meta: catalog.getCatalogMeta() };
  });

  catalogTask('catalog:sync-index', async (controller, opts = {}) => {
    const cfg = configStore.getAll();
    const mirror = opts.mirror || cfg.assetSource?.mirror || 'jsdelivr';
    const customBaseUrl = opts.customBaseUrl ?? cfg.assetSource?.customBaseUrl ?? '';
    const targetRoot = cfg.arkPetsRoot || getDefaultCacheRoot();

    await downloadCatalogIndex(targetRoot, { mirror, customBaseUrl, fetchImpl, signal: controller.signal });
    const patch = { assetSource: { mirror, customBaseUrl } };
    if (!cfg.arkPetsRoot) patch.arkPetsRoot = targetRoot;
    else catalog.load();
    applyConfigPatch(patch);
    return { ok: true, meta: catalog.getCatalogMeta() };
  });

  catalogTask('catalog:download-operator', async (controller, id) => {
    const entry = catalog.getEntry(id);
    if (!entry) {
      return { ok: false, error: '干员不存在于当前目录索引中' };
    }
    const cfg = configStore.getAll();
    const targetRoot = catalog.arkPetsRoot || cfg.arkPetsRoot || getDefaultCacheRoot();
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
      if (catalog.getEntry(id) !== entry || !catalog.refreshEntryStatus(id)) {
        throw new Error('素材目录已变更或文件不完整，请重新选择服装。');
      }
      broadcastDownloadProgress({ ...progress, phase: 'done', completed: progress.total });
      return { ok: true, meta: catalog.getCatalogMeta() };
    } catch (err) {
      const cancelled = controller.signal.aborted;
      broadcastDownloadProgress({ ...progress, phase: cancelled ? 'cancelled' : 'failed', errorSummary: err.message });
      return { ok: false, error: cancelled ? '已停止下载' : String(err.message || err) };
    }
  });

  catalogTask('catalog:download-batch', async (controller, mode = 'starter') => {
    const cfg = configStore.getAll();
    const targetRoot = catalog.arkPetsRoot || cfg.arkPetsRoot || getDefaultCacheRoot();
    if (!catalog.hasIndex) {
      return { ok: false, error: '请先获取在线干员目录' };
    }

    let entries = [];
    if (mode === 'all') {
      entries = catalog.getAllEntries();
    } else {
      entries = STARTER_OPERATOR_IDS.map((id) => catalog.getEntry(id)).filter(Boolean);
      if (entries.length === 0) {
        entries = catalog.getAllEntries().slice(0, 5);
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
      catalog.load();
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send('config:changed', configStore.getAll(), true);
      }
      if (result.phase === 'failed') {
        return { ok: false, result, error: `${result.failed} 个模型下载失败：${result.errorSummary}` };
      }
      return { ok: true, result, meta: catalog.getCatalogMeta() };
    } catch (err) {
      broadcastDownloadProgress({ ...downloadProgress, phase: 'failed', mode, errorSummary: err.message });
      return { ok: false, error: String(err.message || err) };
    }
  });

  ipcMain.handle('catalog:cancel-download', () => {
    if (activeDownloadController) {
      activeDownloadController.abort(new Error('User cancelled download'));
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('catalog:search-groups', (_e, query, tagFilter) => catalog.searchGroups(query, Infinity, tagFilter));
  ipcMain.handle('catalog:get-group', (_e, id) => {
    const group = catalog.getOperatorGroup(id);
    return group && { ...group, baseId: resolveOperatorBaseId(id, group.type) };
  });
  ipcMain.handle('catalog:search', (_e, query, tagFilter) => catalog.search(query, 180, tagFilter));
  ipcMain.handle('catalog:get', (_e, id) => {
    const item = catalog.getOperatorAssets(id);
    if (!item) return null;
    const encodedId = encodeURIComponent(item.id);
    const virtualSkelFile = resolveVirtualSkeletonFile(item.skelFile, item.skelPath);
    return {
      ...item,
      skelUrl: `arkpet://model/${encodedId}/${encodeURIComponent(virtualSkelFile)}`,
      atlasUrl: `arkpet://model/${encodedId}/${encodeURIComponent(item.atlasFile)}`,
      pngUrl: `arkpet://model/${encodedId}/${encodeURIComponent(item.pngFile)}`,
    };
  });

  ipcMain.on('pet:hit-regions', (event, regions, handles, body) => {
    if (event.sender !== petWindow?.webContents) return;
    petBody = Array.isArray(body) && body.length === 4 && body.every(Number.isFinite) ? body : null;
    petMouse.update(regions, handles);
  });

  ipcMain.on('chat:toggle', toggleChat);
  ipcMain.on('chat:close', () => chatWindow.close());
  ipcMain.on('chat:redock', () => chatWindow.redock());
  ipcMain.on('chat:set-always-on-top', (_event, flag) => chatWindow.setAlwaysOnTop(flag));
  ipcMain.handle('chat:get-state', () => chatWindow.getState());

  ipcMain.handle('pet:get-actor-pos', () => buildActorPosPayload({ x: petActorScreenX, vx: 0, immediate: true }));

  ipcMain.on('pet:move-by', (_e, dx, dy) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    // Accumulate unclamped deltas so small movements can cross a monitor seam.
    dragPosition ??= { x: petActorScreenX, y: petBandY };
    dragPosition.x += dx;
    dragPosition.y += dy;
    // Use a point on the visible body, keeping it free to reach either side of a seam.
    const anchorX = PET_WIN_W / 2;
    const anchorY = Math.round(PET_WIN_H * 0.8);
    const area = screen.getDisplayNearestPoint({
      x: Math.round(dragPosition.x + anchorX),
      y: Math.round(dragPosition.y + anchorY),
    }).workArea;
    petActorScreenX = Math.max(area.x - anchorX, Math.min(area.x + area.width - anchorX, dragPosition.x));
    const minY = area.y - anchorY;
    const maxY = area.y + area.height - anchorY;
    syncPetBandWindow(area, Math.max(minY, Math.min(maxY, dragPosition.y)));
    sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
  });

  ipcMain.on('pet:save-pos', (event) => {
    if (event.sender !== petWindow?.webContents) return;
    petMouse.setDragging(false);
    dragPosition = null;
    context.record('landed', configStore.getAll().ai.context);
    // A drag can move the band onto a monitor with a different height limit.
    if (settingsWindow) walkGuide.publish();
    if (walkController) {
      walkController.releaseFromDrag(true);
      return;
    }
    configStore.update({ windowX: Math.round(petActorScreenX), windowY: Math.round(petBandY) });
  });

  ipcMain.on('pet:walk-pause', (event, reason, active) => {
    if (reason === 'interact' && active && event.sender === petWindow?.webContents) {
      context.record('touch', configStore.getAll().ai.context);
    }
    if (reason === 'drag') {
      if (event.sender !== petWindow?.webContents) return;
      if (active) walkGuide?.stop();
      petMouse.setDragging(Boolean(active));
      dragPosition = null;
    }
    if (walkController && reason) {
      walkController.setPauseReason(String(reason), Boolean(active));
    }
  });

  ipcMain.on('walk:set-guide', (event, mode) => {
    if (event.sender === settingsWindow?.webContents && ['off', 'preview', 'edit'].includes(mode)) {
      walkGuide.setMode(mode);
    } else if (event.sender === petWindow?.webContents && mode === 'off') {
      walkGuide.stop();
    }
  });

  ipcMain.on('walk:update-guide', (event, action, commit) => {
    const desktop = event.sender === petWindow?.webContents;
    if (!desktop && event.sender !== settingsWindow?.webContents) return;
    walkGuide.update(action, commit === true, desktop);
  });

  ipcMain.on('walk:guide-dragging', (event, active) => {
    if (event.sender === petWindow?.webContents) walkGuide.dragging(active === true);
  });

  ipcMain.handle('walk:use-current-height', () => {
    if (!petWindow || petWindow.isDestroyed()) return null;
    const workArea = getPetBandWorkArea();
    const groundOffsetPx = computeGroundOffsetFromWindowY(workArea, petBandY, PET_WIN_H);
    walkGuide.update({ type: 'height', groundOffsetPx }, true, false);
    return configStore.getAll();
  });

  ipcMain.handle('walk:snap-now', () => {
    if (walkController) {
      walkController.snapToTrack(true);
    }
    return true;
  });

  ipcMain.on('pet:context-menu', () => {
    if (petWindow && !petWindow.isDestroyed()) {
      buildContextMenu().popup({ window: petWindow });
    }
  });

  ipcMain.on('app:open-settings', (_e, page) => {
    const target = ['lore', 'memory', 'ai-setup'].includes(page) ? page : false;
    openSettingsWindow(target);
  });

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
      return await testConnection({ apiBase, apiKey, model });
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
    loreStore.setCustomNote(charId, note);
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
      if (method === 'listConversations') return memoryStore.listConversations(cfg.ai.memoryScope, cfg.operatorId);
      conversations.cancelRequest(null, false);
      memoryStore[method](cfg.ai.memoryScope, cfg.operatorId, id);
      broadcastMemoryUpdate();
      return getActiveMemory();
    });
  }
}

const isSmokeTest = process.argv.includes('--smoke-test');
if (!isSmokeTest) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      showPetWindow(petWindow);
      openSettingsWindow();
    });
  }
}

app.whenReady().then(() => {
  const userDataDir = app.getPath('userData');
  loreStore = new LoreStore(path.join(userDataDir, 'operator-lore.json'), (url, opts) => net.fetch(url, opts));

  const cfgPath = path.join(userDataDir, 'config.json');
  const legacyCfgPath = path.join(app.getPath('appData'), 'ark-ai-pet', 'config.json');
  if (!fs.existsSync(cfgPath) && fs.existsSync(legacyCfgPath)) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.copyFileSync(legacyCfgPath, cfgPath);
  }
  configStore = new ConfigStore(cfgPath);
  checkUpdates = createUpdateChecker({
    current: app.getVersion(), configStore,
    installed: isWindowsInstall(app.isPackaged, process.platform, process.execPath),
    fetchRelease: (url, options) => net.fetch(url, options),
    show: options => dialog.showMessageBox(options),
    open: url => shell.openExternal(url),
    getUpdater: () => require('electron-updater').autoUpdater,
    status: text => tray?.setToolTip(text),
  });
  const cfg = configStore.getAll();

  const effectiveRoot = resolveInitialAssetsRoot(cfg.arkPetsRoot);
  if (effectiveRoot && effectiveRoot !== cfg.arkPetsRoot) {
    configStore.update({ arkPetsRoot: effectiveRoot });
  }
  catalog = new AssetCatalog(effectiveRoot);
  memoryStore = new MemoryStore(path.join(userDataDir, 'companion-memory.json'), name =>
    catalog.getAllEntries().find(item => item.type === 'Operator' && item.name === name)?.id);
  conversations = new ConversationService({
    config: () => configStore.getAll(), memory: memoryStore, entry: id => catalog.getEntry(id),
    prepare: (id, type) => loreStore.prepareLore(id, type, syncLore),
    describe: flags => context.describe(flags, getPomodoroState().active),
    emit: (channel, payload) => chatWindow?.send(channel, payload),
    updated: broadcastMemoryUpdate, consolidate: runConsolidation,
    react: () => { if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('pet:react'); },
  });
  monitorManager = new MonitorManager(cfg.monitors);

  monitorManager.on('status', async (evt) => {
    if (evt.state === 'completed') context.record('task', configStore.getAll().ai.context);
    const activeTools = Array.isArray(evt.activeTools) ? evt.activeTools : [];
    if (walkController) {
      walkController.setWorking(activeTools.length > 0);
    }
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
  walkController = new WalkController({
    winW: PET_WIN_W,
    winH: PET_WIN_H,
    walkCfg: cfg.walk,
    scale: cfg.scale,
    lockPosition: cfg.lockPosition,
    getWorkArea: () => getPetBandWorkArea(),
    getWindowPos: () => {
      if (!petWindow || petWindow.isDestroyed()) return null;
      return { x: petActorScreenX, y: petBandY };
    },
    setWindowBounds: (x, y) => {
      // Horizontal motion is GPU-composited inside the full-width transparent band;
      // only invoke OS setBounds when vertical ground Y actually changes.
      petActorScreenX = x;
      if (Math.round(y) !== petBandY) {
        syncPetBandWindow(getPetBandWorkArea(), y);
      }
    },
    onPositionUpdate: (pos) => {
      petActorScreenX = pos.x;
      if (Math.round(pos.y) !== petBandY) {
        syncPetBandWindow(getPetBandWorkArea(), pos.y);
      }
      sendPetActorPos(pos);
    },
    onLanded: (info) => {
      if (info.impactSpeed >= 180) context.record('landed', configStore.getAll().ai.context);
      if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('pet:landed', info);
    },
    onVisualState: (state) => {
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send('walk:state', state);
      }
    },
    onPositionPersist: (windowX, windowY) => {
      configStore.update({ windowX, windowY });
    },
  });
  chatWindow = createChatWindow(BrowserWindow, {
    configStore, getAnchor: getChatAnchor,
    setPaused: active => walkController.setPauseReason('chat', active),
  });
  walkController.start();
  walkGuide = createWalkGuide({
    controller: walkController,
    mouse: petMouse,
    getArea: getPetBandWorkArea,
    getWalk: () => configStore.getAll().walk,
    persist: walk => applyConfigPatch({ walk }),
    send: state => {
      for (const win of [petWindow, settingsWindow]) {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('walk:guide-state', state);
        }
      }
    },
  });

  const handleDisplayChange = () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    walkGuide.stop();
    const nextWorkArea = screen.getDisplayNearestPoint({
      x: Math.round(petActorScreenX + PET_WIN_W / 2),
      y: Math.round(petBandY + PET_WIN_H / 2),
    }).workArea;
    syncPetBandWindow(nextWorkArea, petBandY);
    if (walkController) {
      walkController.snapToTrack(false);
      walkGuide.publish();
    }
  };
  screen.on('display-metrics-changed', handleDisplayChange);
  screen.on('display-added', handleDisplayChange);
  screen.on('display-removed', handleDisplayChange);
  try {
    createTray();
  } catch (error) {
    console.warn('Tray unavailable', error.message);
  }
  app.on('activate', () => {
    if (!petWindow) createPetWindow();
    showPetWindow(petWindow);
    openSettingsWindow();
  });
  setupWaterReminder();
  monitorManager.startAll();

  const needsAssetSetup = !catalog.hasIndex || catalog.getCatalogMeta().downloadedCount === 0;
  const needsOnboarding = cfg.onboarding?.completed === false;
  if (!isSmokeTest && (cfg.openSettingsOnStart !== false || needsAssetSetup || needsOnboarding)) {
    openSettingsWindow();
  }

  syncChatShortcut(globalShortcut, chatShortcutEnabled(cfg.ai), toggleChat);

  if (!isSmokeTest) void checkUpdates(false);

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

app.on('before-quit', () => {
  conversations?.cancelRequest(null, false);
  chatWindow?.quit();
  walkGuide?.stop();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (walkController) walkController.stop();
  if (monitorManager) monitorManager.stopAll();
  stopPomodoro();
  if (waterTimer) clearInterval(waterTimer);
});

// Stay resident while the tray or macOS Dock can reopen the app.
app.on('window-all-closed', () => {
  if (!tray && process.platform !== 'darwin') app.quit();
});
