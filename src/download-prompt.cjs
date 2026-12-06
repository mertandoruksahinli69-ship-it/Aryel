'use strict';

const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('node:path');
const URL = 'aryel://chrome/download-prompt.html';
const prompts = new Map();

ipcMain.handle('aryel:download-prompt', (event, action) => {
  const p = prompts.get(event.sender.id);
  if (!p || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== URL) return null;
  if (action === 'details') return p.details;
  if (action === 'ready') {
    if (!p.window.isDestroyed() && !p.parent.isDestroyed()) p.window.show();
    return null;
  }
  if (action === 'allow' && p.window.isVisible() && p.window.isFocused()) p.finish(true);
  if (action === 'deny') p.finish(false);
  return null;
});

function openDownloadPrompt(parent, session, details) {
  if (parent.isDestroyed()) return { result: Promise.resolve(false), cancel() {} };
  const bounds = parent.getContentBounds();
  const work = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(434, work.width - 24);
  const height = Math.min(250, work.height - 24);
  const box = () => {
    const p = parent.getContentBounds();
    return {
      x: Math.max(work.x + 4, Math.min(work.x + work.width - width - 4, p.x + Math.floor((p.width - width) / 2))),
      y: Math.max(work.y + 4, Math.min(work.y + work.height - height - 4, p.y + 85)),
      width, height
    };
  };
  const window = new BrowserWindow({
    parent, ...box(), show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    fullscreenable: false, maximizable: false, minimizable: false, hasShadow: false,
    webPreferences: { session, sandbox: true, nodeIntegration: false, contextIsolation: true, devTools: false,
      preload: path.join(__dirname, 'download-prompt-preload.cjs') }
  });
  if (process.platform !== 'darwin') window.setMenu(null);
  const id = window.webContents.id;
  let settle;
  const result = new Promise(resolve => { settle = resolve; });
  let done = false;
  let timer;
  const reposition = () => { if (!parent.isDestroyed() && !window.isDestroyed()) window.setBounds(box()); };
  const finish = allowed => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    prompts.delete(id);
    parent.removeListener('move', reposition);
    parent.removeListener('resize', reposition);
    parent.removeListener('closed', cancel);
    if (!window.isDestroyed()) window.destroy();
    settle(allowed);
  };
  const cancel = () => finish(false);
  prompts.set(id, { window, parent, details, finish });
  timer = setTimeout(cancel, 35000);
  timer.unref();
  parent.on('move', reposition);
  parent.on('resize', reposition);
  parent.once('closed', cancel);
  window.once('closed', cancel);
  let focused = false;
  window.on('focus', () => { focused = true; });
  window.on('blur', () => { if (focused) cancel(); });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-frame-navigate', 'will-attach-webview']) {
    window.webContents.on(event, e => e.preventDefault());
  }
  window.webContents.on('render-process-gone', cancel);
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); cancel(); }
  });
  window.loadURL(URL).catch(cancel);
  return { result, cancel };
}

module.exports = { openDownloadPrompt };
