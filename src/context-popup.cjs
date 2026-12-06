'use strict';

const { BrowserWindow, Menu, ipcMain, screen } = require('electron');
const path = require('node:path');
const url = 'aryel://chrome/context.html';
const active = new Map();

function payload({ heading, light, style, motion, items }) {
  return { heading, light, style, motion, items: items.map(({ label, enabled, type, icon, primary, image, initial, shortcut }) =>
    ({ label, enabled, type, icon, primary, image, initial, shortcut })) };
}

function close(menu, restoreFocus = false) {
  menu.restoreFocus = restoreFocus;
  if (!menu.window.isDestroyed()) menu.window.close();
}

ipcMain.handle('aryel:context', (event, message, index, newTab) => {
  const menu = active.get(event.sender.id);
  if (!menu || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== url) return null;
  if (message === 'items') return payload(menu);
  if (message === 'ready' && !menu.window.isVisible()) {
    clearTimeout(menu.startup);
    menu.window.show();
    return null;
  }
  if (message === 'close') close(menu, true);
  if (message === 'choose' && Number.isInteger(index)) {
    const item = menu.items[index];
    if (item?.enabled !== false && item?.branch) {
      Object.assign(menu, item.branch());
      menu.window.setBounds(menuBounds(menu.items, menu.anchor, true));
      return payload(menu);
    }
    if (item?.enabled !== false && item?.click) {
      close(menu);
      Promise.resolve().then(() => item.click(newTab === true)).catch(menu.error);
    }
  }
  return null;
});

function menuBounds(items, origin, anchored) {
  const work = screen.getDisplayNearestPoint({ x: origin.x, y: origin.y }).workArea;
  const width = Math.min(anchored ? 370 : 352, work.width - 20);
  const availableBelow = work.y + work.height - origin.y - 4;
  const availableAbove = (origin.top ?? origin.y) - work.y - 4;
  const estimatedHeight = (anchored ? 54 : 16) + items.reduce((total, item) =>
    total + (item.type === 'separator' ? 9 : item.primary ? (total === 0 ? 42 : 0) : 34), 0);
  const preferredHeight = Math.min(anchored ? 420 : work.height - 16, estimatedHeight);
  const opensAbove = anchored && preferredHeight > availableBelow && availableAbove > availableBelow;
  const height = Math.min(preferredHeight, anchored ? Math.max(80, opensAbove ? availableAbove : availableBelow) : work.height - 20);
  const startX = origin.alignRight ? origin.x - width : origin.x;
  const startY = opensAbove ? (origin.top ?? origin.y) - height - 4 : origin.y;
  const x = Math.min(work.x + work.width - width - 3, Math.max(work.x + 3, startX));
  const y = Math.min(work.y + work.height - height - 3, Math.max(work.y + 3, startY));
  return { x, y, width, height };
}

function openContext(parent, items, session, error, options = {}) {
  if (parent.isDestroyed()) return null;
  for (const menu of active.values()) close(menu);
  const anchor = options.anchor || options.position || screen.getCursorScreenPoint();
  const window = new BrowserWindow({
    parent, ...menuBounds(items, anchor, Boolean(options.anchor)),
    show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true,
    fullscreenable: false, maximizable: false, minimizable: false, hasShadow: false,
    webPreferences: { session, sandbox: true, nodeIntegration: false, contextIsolation: true, devTools: false,
      preload: path.join(__dirname, 'context-preload.cjs') }
  });
  if (process.platform !== 'darwin') window.setMenu(null);
  const id = window.webContents.id;
  const menu = {
    items, window, error, anchor, heading: options.heading, light: options.light, style: options.style,
    motion: options.motion, restoreFocus: false
  };
  const fail = () => {
    if (window.isDestroyed()) return;
    window.destroy();
    if (parent.isDestroyed()) return;
    if (options.anchor) options.onUnavailable?.();
    else Menu.buildFromTemplate(items.map(({ label, enabled, type, click }) =>
      ({ label, enabled, type, click: click && (() => Promise.resolve().then(() => click(false)).catch(error)) })))
      .popup({ window: parent, x: anchor.x - parent.getContentBounds().x, y: anchor.y - parent.getContentBounds().y });
  };
  active.set(id, menu);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-frame-navigate', event => event.preventDefault());
  let focused = false;
  window.on('focus', () => { focused = true; });
  window.on('blur', () => { if (focused) close(menu); });
  const host = parent.getContentBounds();
  const followParent = () => {
    if (window.isDestroyed()) return;
    const current = parent.getContentBounds();
    menu.anchor = { ...anchor, x: anchor.x + current.x - host.x, y: anchor.y + current.y - host.y,
      top: anchor.top + current.y - host.y };
    window.setBounds(menuBounds(menu.items, menu.anchor, true));
  };
  const closeOnResize = () => close(menu);
  const resizeEvents = ['resize', 'enter-full-screen', 'leave-full-screen'];
  if (options.anchor) {
    parent.on('move', followParent);
    for (const event of resizeEvents) parent.on(event, closeOnResize);
  }
  window.on('closed', () => {
    clearTimeout(menu.startup);
    active.delete(id);
    if (options.anchor) {
      parent.removeListener('move', followParent);
      for (const event of resizeEvents) parent.removeListener(event, closeOnResize);
    }
    options.onClosed?.(menu.restoreFocus);
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      close(menu, true);
    }
  });
  window.webContents.on('render-process-gone', fail);
  menu.startup = setTimeout(fail, 2400);
  window.loadURL(url).catch(fail);
  return window;
}

module.exports = { openContext };
