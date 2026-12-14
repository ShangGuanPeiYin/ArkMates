const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const handler = (_event, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('arkPet', {
  addPet: patch => ipcRenderer.invoke('pets:add', patch),
  removePet: id => ipcRenderer.invoke('pets:remove', id),
  duplicatePet: id => ipcRenderer.invoke('pets:duplicate', id),
  selectPet: id => ipcRenderer.invoke('pets:select', id),
  updatePet: (id, patch) => ipcRenderer.invoke('pets:update', id, patch),
  togglePetVisible: id => ipcRenderer.invoke('pets:toggle-visible', id),
  getConfig: () => ipcRenderer.invoke('config:get'),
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

  searchGroups: (query, tagFilter) => ipcRenderer.invoke('catalog:search-groups', query, tagFilter),
  getOperatorGroup: id => ipcRenderer.invoke('catalog:get-group', id),
  searchOperators: (query, tagFilter) => ipcRenderer.invoke('catalog:search', query, tagFilter),
  getOperatorAssets: (id) => ipcRenderer.invoke('catalog:get', id),
  getCatalogMeta: () => ipcRenderer.invoke('catalog:meta'),
  pickAssetFolder: () => ipcRenderer.invoke('catalog:pick-folder'),
  syncCatalogIndex: (opts) => ipcRenderer.invoke('catalog:sync-index', opts),
  downloadOperator: (id) => ipcRenderer.invoke('catalog:download-operator', id),
  downloadBatch: (mode) => ipcRenderer.invoke('catalog:download-batch', mode),
  cancelDownload: () => ipcRenderer.invoke('catalog:cancel-download'),
  onDownloadProgress: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('catalog:download-progress', handler);
    return () => ipcRenderer.removeListener('catalog:download-progress', handler);
  },

  setHitRegions: (regions, handles, body) => ipcRenderer.send('pet:hit-regions', regions, handles, body),
  moveWindowBy: (dx, dy) => ipcRenderer.send('pet:move-by', dx, dy),
  saveWindowPos: () => ipcRenderer.send('pet:save-pos'),
  getActorPos: () => ipcRenderer.invoke('pet:get-actor-pos'),
  onPetLanded: (cb) => {
    const handler = (_e, info) => cb(info);
    ipcRenderer.on('pet:landed', handler);
    return () => ipcRenderer.removeListener('pet:landed', handler);
  },
  onActorPos: (cb) => {
    const handler = (_e, pos) => cb(pos);
    ipcRenderer.on('pet:actor-pos', handler);
    return () => ipcRenderer.removeListener('pet:actor-pos', handler);
  },
  setWalkPause: (reason, active) => ipcRenderer.send('pet:walk-pause', reason, active),
  setGuide: mode => ipcRenderer.send('walk:set-guide', mode),
  updateGuide: (action, commit = false) => ipcRenderer.send('walk:update-guide', action, commit),
  guideDragging: active => ipcRenderer.send('walk:guide-dragging', active),
  onGuideState: cb => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('walk:guide-state', handler);
    return () => ipcRenderer.removeListener('walk:guide-state', handler);
  },
  useCurrentHeightAsGround: () => ipcRenderer.invoke('walk:use-current-height'),
  snapToWalkTrack: () => ipcRenderer.invoke('walk:snap-now'),
  onWalkState: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('walk:state', handler);
    return () => ipcRenderer.removeListener('walk:state', handler);
  },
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
  showContextMenu: () => ipcRenderer.send('pet:context-menu'),
  focusTool: (toolId) => ipcRenderer.invoke('tool:focus', toolId),
  testAlert: (toolId) => ipcRenderer.invoke('monitor:test-alert', toolId),

  onMonitorStatus: (cb) => {
    const handler = (_e, evt) => cb(evt);
    ipcRenderer.on('monitor:status', handler);
    return () => ipcRenderer.removeListener('monitor:status', handler);
  },
  onReminder: (cb) => {
    const handler = (_e, evt) => cb(evt);
    ipcRenderer.on('reminder:trigger', handler);
    return () => ipcRenderer.removeListener('reminder:trigger', handler);
  },
  toggleChat: () => ipcRenderer.send('chat:toggle'),
  closeChat: () => ipcRenderer.send('chat:close'),
  redockChat: () => ipcRenderer.send('chat:redock'),
  setChatAlwaysOnTop: flag => ipcRenderer.send('chat:set-always-on-top', flag),
  getChatState: () => ipcRenderer.invoke('chat:get-state'),
  onChatState: cb => subscribe('chat:state', cb),
  onChatFocus: cb => subscribe('chat:focus-input', cb),
  onPetReact: cb => subscribe('pet:react', cb),

  startPomodoro: () => ipcRenderer.invoke('reminder:start-pomodoro'),
  stopPomodoro: () => ipcRenderer.invoke('reminder:stop-pomodoro'),
  getPomodoroState: () => ipcRenderer.invoke('reminder:pomodoro-state'),
  onPomodoroTick: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('reminder:pomodoro-state', handler);
    return () => ipcRenderer.removeListener('reminder:pomodoro-state', handler);
  },

  testAiConnection: (draft) => ipcRenderer.invoke('ai:test-connection', draft),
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
