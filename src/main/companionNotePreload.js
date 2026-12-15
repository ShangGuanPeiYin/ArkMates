const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('companionNote', {
  load: () => ipcRenderer.invoke('note:load'),
  finish: (save, text) => ipcRenderer.send('note:finish', save, text),
  onClose: fn => { ipcRenderer.on('note:request-close', () => fn()); },
  onResume: fn => { ipcRenderer.on('note:resume', (_, error) => fn(error)); },
});
