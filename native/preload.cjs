const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('bench',{
  config:()=>ipcRenderer.invoke('configuration'),
  save:(id,data)=>ipcRenderer.invoke('save',id,data),
  next:()=>ipcRenderer.invoke('next'),
  sample:phase=>ipcRenderer.send('sample',phase),
  first:()=>ipcRenderer.send('first'),
  finish:r=>ipcRenderer.send('finish',r)
});
