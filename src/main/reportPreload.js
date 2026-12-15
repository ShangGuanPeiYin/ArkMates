const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arkReport', {
  init(preview, result) {
    ipcRenderer.once('report:preview', (_, summary) => preview(summary));
    ipcRenderer.once('report:result', (_, received) => result(received));
    ipcRenderer.send('report:action', 'ready');
  },
  display: () => ipcRenderer.send('report:action', 'display'),
  send: () => ipcRenderer.send('report:action', 'send'),
  close: () => ipcRenderer.send('report:action', 'close')
});
