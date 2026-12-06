'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('addressPopup', {
  onRows: listener => { ipcRenderer.on('aryel:address-rows', (_event, rows) => listener(rows)); },
  rendered: request => ipcRenderer.send('aryel:address-rendered', request),
  choose: (request, index) => ipcRenderer.send('aryel:address-choose', request, index)
});
