'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const ask = selected => ipcRenderer.invoke('aryel:download-prompt', selected);
contextBridge.exposeInMainWorld('downloadPrompt', Object.freeze({
  details: () => ask('details'), ready: () => ask('ready'),
  allow: () => ask('allow'), deny: () => ask('deny')
}));
