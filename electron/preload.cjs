const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bitacora', {
  version: process.argv.find((a) => a.startsWith('--bitacora-version='))?.split('=')[1] ?? '',
  theme: (dark) => ipcRenderer.send('theme', !!dark),
});
