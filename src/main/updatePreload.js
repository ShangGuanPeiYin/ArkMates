const { contextBridge, ipcRenderer } = require('electron');

// The update dialog does not need access to chat, pet controls or settings.
contextBridge.exposeInMainWorld('arkPet', {
  getUpdateState: () => ipcRenderer.invoke('updates:get'),
  updateAction: (name, value) => ipcRenderer.invoke('updates:action', name, value),
  onUpdateState(cb) {
    const handler = (_event, data) => cb(data);
    ipcRenderer.on('updates:state', handler);
    return () => ipcRenderer.removeListener('updates:state', handler);
  },
});
