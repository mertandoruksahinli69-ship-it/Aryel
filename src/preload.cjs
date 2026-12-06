'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const subscribe = (channel, listener) => {
  const wrapped = (_event, data) => listener(data);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

contextBridge.exposeInMainWorld('aryel', Object.freeze({
  command: (name, value) => ipcRenderer.invoke('aryel:command', name, value),
  onState: listener => subscribe('aryel:state', listener),
  onSignal: listener => subscribe('aryel:signal', listener)
}));
