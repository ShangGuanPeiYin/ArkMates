const { contextBridge, ipcRenderer } = require('electron');

// Decoding stays in the isolated preload. The page receives neither source
// paths nor image bytes from this check, only the eventual import report.
ipcRenderer.on('furniture:decode-webp', async ({ ports }, bytes) => {
  const port = ports[0];
  if (!port) return;
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
    port.postMessage({ width: bitmap.width, height: bitmap.height });
  } catch {
    port.postMessage(null);
  } finally {
    bitmap?.close();
    port.close();
  }
});

function subscribe(channel, cb) {
  const handler = (_event, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('arkPet', {
  onShowFurniture: cb => subscribe('settings:furniture', cb),
  onDailyOpen: cb => subscribe('daily:open', cb),
  daily: (...args) => ipcRenderer.invoke('daily:action', ...args),
  modelFailure: () => ipcRenderer.send('report:pet', 'model-load'),
  contextFailure: () => ipcRenderer.send('report:pet', 'webgl-lost'),
  addPet: patch => ipcRenderer.invoke('pets:add', patch),
  removePet: id => ipcRenderer.invoke('pets:remove', id),
  duplicatePet: id => ipcRenderer.invoke('pets:duplicate', id),
  selectPet: id => ipcRenderer.invoke('pets:select', id),
  updatePet: (id, patch) => ipcRenderer.invoke('pets:update', id, patch),
  togglePetVisible: id => ipcRenderer.invoke('pets:toggle-visible', id),
  getConfig: () => ipcRenderer.invoke('config:get'),
  furniture: (...args) => ipcRenderer.invoke('furniture:library', ...args),
  openCompanionNote: id => ipcRenderer.invoke('note:open', id),
  getUpdateState: () => ipcRenderer.invoke('updates:get'),
  updateAction: (name, value) => ipcRenderer.invoke('updates:action', name, value),
  onUpdateState: cb => subscribe('updates:state', cb),
  getLoginStartup: () => ipcRenderer.invoke('startup:get'),
  setLoginStartup: enabled => ipcRenderer.invoke('startup:set', enabled),
  resolveClickAudio: options => ipcRenderer.invoke('audio:resolve-click', options),
  onAudioWake: cb => subscribe('audio:wake', cb),
  resolveAlertAudio: options => ipcRenderer.invoke('audio:resolve-alert', options),
  pickAudioFile: () => ipcRenderer.invoke('audio:pick-file'),
  updateConfig: (patch) => ipcRenderer.invoke('config:update', patch),
  onConfigChanged: (cb) => {
    const handler = (_e, cfg, refreshOperator) => cb(cfg, refreshOperator);
    ipcRenderer.on('config:changed', handler);
    return () => ipcRenderer.removeListener('config:changed', handler);
  },

  searchGroups: (query, tagFilter, currentId) => ipcRenderer.invoke('catalog:search-groups', query, tagFilter, currentId),
  getOperatorGroup: id => ipcRenderer.invoke('catalog:get-group', id),
  searchOperators: (query, tagFilter) => ipcRenderer.invoke('catalog:search', query, tagFilter),
  getOperatorAssets: (id) => ipcRenderer.invoke('catalog:get', id),
  getCatalogMeta: () => ipcRenderer.invoke('catalog:meta'),
  pickAssetFolder: () => ipcRenderer.invoke('catalog:pick-folder'),
  retryAssetFolder: () => ipcRenderer.invoke('catalog:retry-folder'),
  syncCatalogIndex: (opts) => ipcRenderer.invoke('catalog:sync-index', opts),
  downloadOperator: (id) => ipcRenderer.invoke('catalog:download-operator', id),
  downloadBatch: (mode) => ipcRenderer.invoke('catalog:download-batch', mode),
  cancelDownload: () => ipcRenderer.invoke('catalog:cancel-download'),
  onDownloadProgress: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('catalog:download-progress', handler);
    return () => ipcRenderer.removeListener('catalog:download-progress', handler);
  },

  setGuide: mode => ipcRenderer.send('walk:set-guide', mode),
  updateGuide: (action, commit = false) => ipcRenderer.send('walk:update-guide', action, commit),
  onGuideState: cb => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('walk:guide-state', handler);
    return () => ipcRenderer.removeListener('walk:guide-state', handler);
  },
  useCurrentHeightAsGround: () => ipcRenderer.invoke('walk:use-current-height'),
  snapToWalkTrack: () => ipcRenderer.invoke('walk:snap-now'),
  openSettings: (page) => ipcRenderer.send('app:open-settings', page),
  onShowMemory: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('settings:memory', handler);
    return () => ipcRenderer.removeListener('settings:memory', handler);
  },
  getLoreStatus: () => ipcRenderer.invoke('lore:get-status'),
  syncLore: () => ipcRenderer.invoke('lore:sync'),
  setLoreNote: (charId, note) => ipcRenderer.invoke('lore:set-custom-note', charId, note),
  onLoreUpdated: cb => {
    const handler = (_event, status) => cb(status);
    ipcRenderer.on('lore:updated', handler);
    return () => ipcRenderer.removeListener('lore:updated', handler);
  },
  getMemory: () => ipcRenderer.invoke('memory:get'),
  addMemoryFact: (text, category, doctor) => ipcRenderer.invoke('memory:add-fact', { text, category, doctor }),
  deleteMemoryFact: (factId, doctor) => ipcRenderer.invoke('memory:delete-fact', factId, doctor),
  consolidateMemoryNow: () => ipcRenderer.invoke('memory:consolidate-now'),
  clearMemory: (opts) => ipcRenderer.invoke('memory:clear', opts),
  openMemoryFile: () => ipcRenderer.invoke('memory:open-file'),
  onMemoryUpdated: (cb) => {
    const handler = (_e, snapshot) => cb(snapshot);
    ipcRenderer.on('memory:updated', handler);
    return () => ipcRenderer.removeListener('memory:updated', handler);
  },
  focusTool: (toolId) => ipcRenderer.invoke('tool:focus', toolId),
  testAlert: (toolId, approval) => ipcRenderer.invoke('monitor:test-alert', toolId, approval),
  approvalHook: (toolId, enable) => ipcRenderer.invoke('monitor:approval-hook', toolId, enable),

  toggleChat: () => ipcRenderer.send('chat:toggle'),
  closeChat: () => ipcRenderer.send('chat:close'),
  redockChat: () => ipcRenderer.send('chat:redock'),
  setChatAlwaysOnTop: flag => ipcRenderer.send('chat:set-always-on-top', flag),
  getChatState: () => ipcRenderer.invoke('chat:get-state'),
  onChatState: cb => subscribe('chat:state', cb),
  onChatFocus: cb => subscribe('chat:focus-input', cb),


  startPomodoro: () => ipcRenderer.invoke('reminder:start-pomodoro'),
  stopPomodoro: () => ipcRenderer.invoke('reminder:stop-pomodoro'),
  getPomodoroState: () => ipcRenderer.invoke('reminder:pomodoro-state'),
  onPomodoroTick: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('reminder:pomodoro-state', handler);
    return () => ipcRenderer.removeListener('reminder:pomodoro-state', handler);
  },

  testAiConnection: (draft) => ipcRenderer.invoke('ai:test-connection', draft),
  testTtsConnection: draft => ipcRenderer.invoke('tts:test', draft),
  readMessage: payload => ipcRenderer.invoke('tts:read-message', payload),
  stopSpeech: () => ipcRenderer.invoke('tts:stop'),
  acknowledgeSpeech: payload => ipcRenderer.invoke('tts:acknowledge', payload),
  onSpeechState: cb => subscribe('tts:state', cb),
  onSpeechAudio: cb => subscribe('tts:audio', cb),
  onShowLore: cb => subscribe('settings:lore', cb),
  onShowAiSetup: cb => subscribe('settings:ai-setup', cb),
  sendMessage: payload => ipcRenderer.invoke('chat:send', payload),
  regenerateLast: payload => ipcRenderer.invoke('chat:regenerate', payload),
  cancelRequest: id => ipcRenderer.invoke('chat:cancel', id),
  listSessions: () => ipcRenderer.invoke('chat:list-sessions'),
  newSession: () => ipcRenderer.invoke('chat:new-session'),
  switchSession: id => ipcRenderer.invoke('chat:switch-session', id),
  deleteSession: id => ipcRenderer.invoke('chat:delete-session', id),
  onDelta: cb => subscribe('chat:stream-delta', cb),
  onEnd: cb => subscribe('chat:stream-end', cb),
  onStreamError: cb => subscribe('chat:stream-error', cb),
});

contextBridge.exposeInMainWorld('petSurface', {
  contextLost: lost => ipcRenderer.send('surface:context-lost', lost),
  boot: id => ipcRenderer.invoke('surface:boot', id),
  furniture: (id, payload) => ipcRenderer.invoke('furniture:request', id, payload),
  onLayout: cb => subscribe('surface:layout', cb),
  regions: rows => ipcRenderer.send('surface:regions', rows),
  onEvent: cb => { ipcRenderer.on('surface:event', (_event, id, channel, ...args) => cb(id, channel, ...args)); },
  command: (id, action, ...args) => ipcRenderer.send('surface:command', id, action, ...args),
  clickAudio: (id, options) => ipcRenderer.invoke('audio:resolve-click', options, id),
  alertAudio: (id, options) => ipcRenderer.invoke('audio:resolve-alert', options, id),
});
