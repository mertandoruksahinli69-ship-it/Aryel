'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('contextMenu', {
  items: () => ipcRenderer.invoke('aryel:context', 'items'),
  ready: () => ipcRenderer.invoke('aryel:context', 'ready'),
  choose: (index, newTab) => ipcRenderer.invoke('aryel:context', 'choose', index, newTab),
  close: () => ipcRenderer.invoke('aryel:context', 'close')
});
