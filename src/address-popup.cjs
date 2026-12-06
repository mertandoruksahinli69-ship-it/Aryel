'use strict';

const { BrowserWindow } = require('electron');
const { join } = require('node:path');
const { STYLES } = require('./core.cjs');

const PAGE = 'aryel://chrome/address-popup.html';

class AddressPopup {
  constructor(parent, session, signal) {
    this.parent = parent;
    this.session = session;
    this.signal = signal;
    parent.on('move', () => this.position());
    parent.on('blur', () => this.dismiss());
    parent.on('closed', () => this.window?.destroy());
    parent.webContents.on('did-start-loading', () => this.hide());
  }

  update(value) {
    const { x, y, width, height, items, request, selected, theme, style } = value;
    if (!Array.isArray(items) || !items.length || ![x, y, width, height, request, selected].every(Number.isSafeInteger)) {
      this.hide();
      return;
    }
    this.anchor = { x, y, width, height };
    this.rows = {
      request, selected, theme: theme === 'light' ? 'light' : 'dark',
      style: Object.hasOwn(STYLES, style) ? style : 'mono',
      items: items.slice(0, 6).map(({ kind, title, url }) => ({
        kind, title: String(title || '').slice(0, 2048), url: String(url || '').slice(0, 4096)
      }))
    };
    if (this.window) this.send();
    else this.open();
  }

  position() {
    if (!this.anchor || !this.window || this.parent.isDestroyed()) return false;
    const anchor = this.anchor;
    const parent = this.parent.getContentBounds();
    const x = Math.max(0, anchor.x);
    const y = Math.max(0, anchor.y);
    const width = Math.min(anchor.width, parent.width - x);
    const height = Math.min(anchor.height, parent.height - y);
    if (width <= 0 || height <= 0) {
      this.window.hide();
      return false;
    }
    this.window.setBounds({ x: parent.x + x, y: parent.y + y, width, height });
    return true;
  }

  send() {
    if (this.ready && this.rows && this.position()) {
      this.window.webContents.send('aryel:address-rows', this.rows);
    }
  }

  hide() {
    this.rows = null;
    this.anchor = null;
    if (this.window?.isVisible()) this.window.hide();
  }

  dismiss() {
    if (!this.rows) return;
    this.hide();
    this.signal('suggestions.dismiss');
  }

  open() {
    const window = new BrowserWindow({
      parent: this.parent, show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true,
      resizable: false, fullscreenable: false, hasShadow: false,
      webPreferences: { session: this.session, sandbox: true, nodeIntegration: false, contextIsolation: true,
        devTools: false, preload: join(__dirname, 'address-popup-preload.cjs') }
    });
    this.window = window;
    if (process.platform !== 'darwin') window.setMenu(null);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-frame-navigate', event => event.preventDefault());
    window.webContents.on('ipc-message', (event, channel, request, index) => {
      if (!this.rows || this.rows.request !== request ||
          event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== PAGE) return;
      if (channel === 'aryel:address-rendered' && !window.isVisible() && this.position()) window.showInactive();
      if (channel === 'aryel:address-choose' && Number.isInteger(index) && this.rows.items[index]) {
        this.hide();
        this.signal('suggestions.choose', { request, index });
      }
    });
    window.on('closed', () => {
      this.window = null;
      this.ready = false;
      this.dismiss();
    });
    window.webContents.on('render-process-gone', () => {
      if (!window.isDestroyed()) window.destroy();
    });
    window.loadURL(PAGE).then(() => {
      if (window.isDestroyed()) return;
      this.ready = true;
      this.send();
    }).catch(() => {
      if (!window.isDestroyed()) window.destroy();
    });
  }
}

module.exports = { AddressPopup };
