const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aboutResource', action => ipcRenderer.invoke('about-resource', action));
