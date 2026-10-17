/* 渲染层桥接：window.badbad = { onState, onUI, action, getPanelData } */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('badbad', {
  platform: 'electron',
  onState: cb => ipcRenderer.on('badbad:state', (e, s) => cb(s)),
  onUI: cb => ipcRenderer.on('badbad:ui', (e, u) => cb(u)),
  action: (name, payload) => ipcRenderer.send('badbad:action', name, payload),
  getPanelData: () => ipcRenderer.invoke('badbad:panel-data')
});
