'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { app, dialog, shell } = require('electron');
const {
  MAX_DOWNLOADS, PERMISSIONS, RISKY_FILE, text, webUrl, downloadName, availableDownloadPath
} = require('./core.cjs');
const { AryelExtensions } = require('./aryel-extensions.cjs');

function permissionKinds(permission, details) {
  if (permission === 'media') {
    const types = details.mediaTypes || (details.mediaType ? [details.mediaType] : []);
    if (!types.length || types.some(type => !['video', 'audio'].includes(type))) return [];
    return [...new Set(types.map(type => type === 'video' ? 'camera' : 'microphone'))];
  }
  const kind = permission === 'geolocation-approximate' ? 'geolocation' : permission;
  return Object.hasOwn(PERMISSIONS, kind) ? [kind] : [];
}

function trustedOrigin(contents, value, isMainFrame) {
  if (!contents || contents.isDestroyed() || !isMainFrame) return null;
  const origin = webUrl(value);
  const top = webUrl(contents.getURL());
  if (!top || origin?.origin !== top.origin) return null;
  if (origin.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) return origin.origin;
  return null;
}

class SiteSession {
  constructor(owner, session) {
    this.owner = owner;
    this.session = session;
    this.nativeExtensions = new AryelExtensions(owner);
    this.downloads = new Map();
    this.reservedPaths = new Set();
    this.pendingDownload = null;
    this.permissionDialogs = new Set();
    this.onDownload = this.onDownload.bind(this);
    session.on('will-download', this.onDownload);
    this.cookieTimer = null;
    this.onCookieChanged = (_event, cookie) => {
      const domain = cookie.domain?.replace(/^\./, '');
      if (cookie.session || !domain || !/(^|\.)google\.com(\.tr)?$/i.test(domain) || this.cookieTimer) return;
      this.cookieTimer = setTimeout(() => this.flushCookies(), 700);
      this.cookieTimer.unref();
    };
    if (!owner.isPrivate) session.cookies.on('changed', this.onCookieChanged);
    session.setDevicePermissionHandler(() => false);
    session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
      if (!owner.tabs.some(tab => tab.view?.webContents === contents)) return false;
      const origin = trustedOrigin(contents, requestingOrigin || details.requestingUrl, details.isMainFrame);
      if (!origin) return false;
      if (permission === 'clipboard-sanitized-write') return true;
      if (owner.state.settings.permissionMode === 'block') return false;
      if (permission === 'fullscreen') return owner.isForeground(contents);
      const kinds = permissionKinds(permission, details);
      const granted = kinds.length > 0 && kinds.every(kind => this.permission(origin, kind) === 'allow');
      if (granted && kinds.some(kind => kind === 'camera' || kind === 'microphone')) owner.protectCapture?.(contents);
      return granted;
    });
    session.setPermissionRequestHandler((contents, permission, callback, details) => {
      this.requestPermission(contents, permission, details).then(granted => {
        if (granted && permissionKinds(permission, details).some(kind => kind === 'camera' || kind === 'microphone')) {
          owner.protectCapture?.(contents);
        }
        callback(granted);
      }, () => callback(false));
    });
    this.setAdBlocking(owner.state.settings.adBlock);
  }

  setAdBlocking(enabled) {
    this.session.webRequest.onBeforeRequest(enabled ? (details, callback) => {
      let cancel = false;
      try { cancel = this.nativeExtensions.blocks(details); } catch { /* Keep unmatched requests available. */ }
      callback({ cancel });
    } : null);
  }

  permission(origin, kind) {
    return this.owner.state.permissions.find(rule => rule.origin === origin && rule.kind === kind)?.decision;
  }

  async requestPermission(contents, permission, details) {
    const { owner } = this;
    const origin = trustedOrigin(contents, details.securityOrigin || details.requestingUrl, details.isMainFrame);
    if (!origin || owner.win.isDestroyed() || !owner.isForeground(contents)) return false;
    if (permission === 'clipboard-sanitized-write') return true;
    if (owner.state.settings.permissionMode === 'block') return false;
    if (permission === 'fullscreen') return true;
    const kinds = permissionKinds(permission, details);
    if (!kinds.length || kinds.some(kind => this.permission(origin, kind) === 'block')) return false;
    if (kinds.every(kind => this.permission(origin, kind) === 'allow')) return true;
    const key = origin + ' ' + kinds.join('+');
    if (this.permissionDialogs.has(key) || this.permissionDialogs.size) return false;
    this.permissionDialogs.add(key);
    try {
      const buttons = owner.isPrivate
        ? ['Reddet', 'Bir kez izin ver']
        : ['Reddet', 'Bir kez izin ver', 'Her zaman izin ver', 'Her zaman engelle'];
      const result = await dialog.showMessageBox(owner.tabWindow(owner.tabs.find(tab => tab.view?.webContents === contents)), {
        type: 'question', title: 'Site izni', message: kinds.map(kind => PERMISSIONS[kind]).join(' ve ') + ' izni',
        detail: origin + ' bu izni istiyor.', buttons, defaultId: 0, cancelId: 0, noLink: true
      });
      if (owner.win.isDestroyed() || !owner.isForeground(contents)
          || trustedOrigin(contents, details.securityOrigin || details.requestingUrl, details.isMainFrame) !== origin
          || owner.state.settings.permissionMode === 'block') return false;
      if (result.response === 2 || result.response === 3) {
        owner.state.permissions = owner.state.permissions.filter(rule => rule.origin !== origin || !kinds.includes(rule.kind));
        owner.state.permissions.unshift(...kinds.map(kind => ({
          origin, kind, decision: result.response === 2 ? 'allow' : 'block'
        })));
        owner.state.permissions = owner.state.permissions.slice(0, 800);
        owner.changed('permissions', true);
      }
      return result.response === 1 || result.response === 2;
    } finally {
      this.permissionDialogs.delete(key);
    }
  }

  pathKey(value) {
    return process.platform === 'win32' ? value.toLowerCase() : value;
  }

  batchDownload(lines) {
    if (typeof lines !== 'string' || lines.length > 24000 || this.owner.closed) return 0;
    const urls = [...new Set(lines.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      .map(line => webUrl(line)?.href))];
    if (!urls.length || urls.includes(undefined) || urls.length > 10) return 0;
    // An unmounted, blank view owns manual downloads even on the new tab page.
    // No page script runs in it and it uses this profile's session only.
    if (!this.batchView || this.batchView.webContents.isDestroyed()) {
      const { WebContentsView } = require('electron');
      this.batchView = new WebContentsView({ webPreferences: {
        session: this.session, sandbox: true, nodeIntegration: false, contextIsolation: true
      } });
    }
    for (const url of urls) this.batchView.webContents.downloadURL(url);
    return urls.length;
  }

  onDownload(event, item, contents) {
    const { owner } = this;
    const tab = owner.tabs.find(entry => entry.view?.webContents === contents);
    const manual = Boolean(contents && contents === this.batchView?.webContents);
    this.waiting ??= new Set();
    if (owner.closed || owner.win.isDestroyed() || (!manual && (!tab || !owner.isForeground(contents))) ||
        this.waiting.size >= 10 || (this.pendingDownload && !manual && this.pendingDownload.contents !== contents)) {
      event.preventDefault();
      return;
    }

    const name = downloadName(item.getFilename());
    const askDownload = owner.state.settings.askDownload;
    let staging;
    try {
      // Keep the original DownloadItem (including authenticated, POST and blob downloads).
      // Stage incomplete bytes privately. Only an explicit Save As preference pauses transfer.
      staging = fs.mkdtempSync(path.join(app.getPath('temp'), 'aryel-download-'));
      item.setSavePath(path.join(staging, 'payload'));
      if (askDownload) item.pause();
    } catch {
      event.preventDefault();
      if (staging) { try { fs.rmSync(staging, { recursive: true, force: true }); } catch {} }
      owner.notify('İndirme beklemeye alınamadı.');
      return;
    }

    const gate = {
      manual, item, tab, contents, name, staging, askDownload, page: contents.getURL(), url: webUrl(item.getURL())?.href || '', received: 0,
      total: Math.max(0, item.getTotalBytes()), done: null, record: null, target: '', rejected: false, finishing: false
    };
    this.waiting.add(gate);
    const rejectForPage = () => this.rejectDownload(gate);
    const navigation = event => {
      if (event.isMainFrame && (!event.isSameDocument || event.url !== gate.page)) rejectForPage();
    };
    contents.on('did-start-navigation', navigation);
    contents.once('destroyed', rejectForPage);
    gate.releaseContents = () => {
      contents.removeListener('did-start-navigation', navigation);
      contents.removeListener('destroyed', rejectForPage);
    };
    item.on('updated', (_event, state) => {
      if (!gate.record || owner.win.isDestroyed()) return;
      const { record } = gate;
      record.received = Math.max(0, item.getReceivedBytes());
      record.total = Math.max(0, item.getTotalBytes());
      record.status = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progress';
      owner.changed('downloads');
    });
    item.once('done', (_event, state) => {
      gate.done = state;
      gate.received = Math.max(0, item.getReceivedBytes());
      gate.total = Math.max(0, item.getTotalBytes());
      if (gate.record) void this.finishDownload(gate);
      else if (state !== 'completed' || gate.rejected) this.rejectDownload(gate);
    });
    this.nextDownload();
  }

  nextDownload() {
    if (this.pendingDownload || !this.waiting.size) return;
    const gate = this.waiting.values().next().value;
    this.waiting.delete(gate);
    this.pendingDownload = gate;
    const { owner } = this;
    void this.prepareDownload(gate).catch(() => {
      this.rejectDownload(gate);
      if (!owner.win.isDestroyed()) owner.notify('İndirme hazırlanamadı.');
    }).finally(() => this.nextDownload());
  }

  rejectDownload(gate) {
    if (gate.rejected) return;
    gate.rejected = true;
    this.waiting.delete(gate);
    if (this.pendingDownload === gate) this.pendingDownload = null;
    gate.releaseContents?.();
    try { if (gate.done === null) gate.item.cancel(); } catch { /* Item already gone. */ }
    void this.discardStaged(gate);
  }

  discardStaged(gate) {
    return fsp.rm(gate.staging, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 }).catch(() => {});
  }

  async prepareDownload(gate) {
    const { owner } = this;
    const { tab, contents, item, name } = gate;
    const settings = owner.state.settings;
    const host = gate.manual ? owner.win : owner.tabWindow(tab);
    const valid = () => !gate.rejected && this.pendingDownload === gate && !owner.closed && !owner.win.isDestroyed()
      && !host.isDestroyed() && !contents.isDestroyed()
      && (gate.manual ? contents === this.batchView?.webContents : owner.tabWindow(tab) === host && owner.isForeground(contents))
      && contents.getURL() === gate.page;
    if (!valid()) return this.rejectDownload(gate);

    const directory = settings.downloadPath || app.getPath('downloads');
    if (!path.isAbsolute(directory)) throw new Error('Invalid download folder');
    let target;
    if (gate.askDownload) {
      if (!host.isFocused()) return this.rejectDownload(gate);
      const result = await dialog.showSaveDialog(host, {
        title: 'Dosyayı kaydet', defaultPath: path.join(directory, name),
        buttonLabel: 'Kaydet', properties: ['showOverwriteConfirmation', 'createDirectory']
      });
      if (result.canceled || !path.isAbsolute(result.filePath || '') || !valid()) return this.rejectDownload(gate);
      target = result.filePath;
      if (this.reservedPaths.has(this.pathKey(target))) throw new Error('Reserved download target');
      gate.overwrite = true;
    } else {
      fs.mkdirSync(directory, { recursive: true });
      target = availableDownloadPath(directory, name, value => (
        this.reservedPaths.has(this.pathKey(value)) || fs.existsSync(value)
      ));
    }
    if (!valid()) return this.rejectDownload(gate);
    const record = {
      id: randomUUID(), name, path: '', url: gate.url,
      at: Date.now(), received: gate.received, total: gate.total, status: 'progress'
    };
    this.reservedPaths.add(this.pathKey(target));
    this.pendingDownload = null;
    gate.releaseContents();
    gate.target = target;
    gate.record = record;
    this.downloads.set(record.id, gate);
    owner.state.downloads.unshift(record);
    if (owner.state.downloads.length > MAX_DOWNLOADS) {
      const older = owner.state.downloads.findLastIndex(entry => entry.status !== 'progress' && entry.status !== 'paused');
      if (older !== -1) owner.state.downloads.splice(older, 1);
    }
    owner.changed('downloads', true);
    owner.notify('İndirme yöneticisine eklendi.');
    if (gate.done !== null) void this.finishDownload(gate);
    else if (gate.askDownload) {
      try { item.resume(); }
      catch { gate.done = 'interrupted'; void this.finishDownload(gate); }
    }
  }

  async finishDownload(gate) {
    if (gate.finishing) return;
    gate.finishing = true;
    const { owner } = this;
    const { record, target } = gate;
    let state = gate.done;
    record.received = gate.received;
    record.total = gate.total;
    try {
      if (state === 'completed' && !owner.closed) {
        const from = path.join(gate.staging, 'payload');
        const directory = path.dirname(target);
        const copyDir = await fsp.mkdtemp(path.join(directory, '.aryel-save-'));
        const prepared = path.join(copyDir, 'payload');
        const markInternet = async value => {
          if (process.platform === 'win32') {
            await fsp.writeFile(value + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n', { flag: 'wx' }).catch(() => {});
          }
        };
        try {
          await fsp.copyFile(from, prepared, fs.constants.COPYFILE_EXCL);
          await markInternet(prepared);
          if (gate.overwrite) {
            // A native Save As choice can replace the selected path, never truncate it in-place.
            await fsp.rename(prepared, target);
            record.path = target;
          } else {
            record.path = await this.publishDownload(prepared, target, gate.name, markInternet);
          }
          record.name = path.basename(record.path);
        } finally {
          await fsp.rm(copyDir, { force: true, recursive: true, maxRetries: 5, retryDelay: 80 }).catch(() => {});
        }
      } else if (state === 'completed') state = 'cancelled';
    } catch {
      state = 'interrupted';
    } finally {
      await this.discardStaged(gate);
      this.downloads.delete(record.id);
      this.reservedPaths.delete(this.pathKey(target));
    }
    record.status = ['completed', 'cancelled'].includes(state) ? state : 'interrupted';
    if (owner.win.isDestroyed()) return;
    owner.changed('downloads', true);
    if (state === 'completed') owner.notify(record.name + ' indirildi.');
    if (state === 'interrupted') owner.notify('İndirme tamamlanamadı.');
  }

  async publishDownload(prepared, original, name, markInternet) {
    const directory = path.dirname(original);
    let target = original;
    let canLink = true;
    // On supported filesystems linking publishes full bytes atomically and refuses
    // external collisions (including symlinks). On FAT-like targets, preserve
    // no-overwrite semantics with the exclusive-copy fallback.
    for (let retry = 0; retry < 16; retry++) {
      try {
        if (canLink) {
          try {
            await fsp.link(prepared, target);
            return target;
          } catch (error) {
            if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(error.code)) throw error;
            canLink = false;
          }
        }
        await fsp.copyFile(prepared, target, fs.constants.COPYFILE_EXCL);
        await markInternet(target);
        return target;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        target = availableDownloadPath(directory, name, value =>
          this.reservedPaths.has(this.pathKey(value)) || fs.existsSync(value));
      }
    }
    throw new Error('Download filename became unavailable');
  }

  async downloadAction(id, action) {
    const { owner } = this;
    const ongoing = this.downloads.get(id);
    if (action === 'cancel' && ongoing) { ongoing.item.cancel(); return; }
    if (action === 'pause' && ongoing && !ongoing.item.isPaused()) {
      ongoing.item.pause();
      ongoing.record.status = 'paused';
      owner.changed('downloads');
      return;
    }
    if (action === 'resume' && ongoing && ongoing.item.canResume()) {
      ongoing.item.resume();
      ongoing.record.status = 'progress';
      owner.changed('downloads');
      return;
    }
    const record = owner.state.downloads.find(entry => entry.id === id);
    if (!record || ongoing) return;
    if (action === 'remove') {
      owner.state.downloads = owner.state.downloads.filter(entry => entry.id !== id);
      owner.changed('downloads', true, true);
      return;
    }
    if (record.status !== 'completed' || !path.isAbsolute(record.path)) return;
    const info = await fsp.stat(record.path).catch(() => null);
    if (!info?.isFile()) {
      owner.notify('Dosya bulunduğu konumdan taşınmış veya silinmiş.');
      return;
    }
    if (action === 'folder') { shell.showItemInFolder(record.path); return; }
    if (action !== 'open') return;
    if (RISKY_FILE.test(path.basename(record.path))) {
      const confirmation = await dialog.showMessageBox(owner.win, {
        type: 'warning', title: 'Dosyayı aç', message: 'Bu dosya bilgisayarında kod çalıştırabilir.',
        detail: record.name, buttons: ['Vazgeç', 'Dosyayı aç'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (confirmation.response !== 1) return;
    }
    if (await shell.openPath(record.path)) owner.notify('Dosya Windows tarafından açılamadı.');
  }

  cleanup() {
    this.session.removeListener('will-download', this.onDownload);
    if (!this.owner.isPrivate) this.session.cookies.removeListener('changed', this.onCookieChanged);
    clearTimeout(this.cookieTimer);
    for (const gate of this.waiting || []) this.rejectDownload(gate);
    if (this.pendingDownload) this.rejectDownload(this.pendingDownload);
    for (const { item, done } of this.downloads.values()) {
      try { if (done === null) item.cancel(); } catch { /* Item already gone. */ }
    }
    this.downloads.clear();
    if (this.batchView && !this.batchView.webContents.isDestroyed()) this.batchView.webContents.close();
    this.session.setPermissionRequestHandler(null);
    this.session.setPermissionCheckHandler(null);
    this.setAdBlocking(false);
  }

  async clearPrivate() {
    await Promise.allSettled([this.session.closeAllConnections(), this.session.clearData(),
      this.session.clearAuthCache(), this.session.clearCodeCaches({})]);
  }

  async flushCookies() {
    clearTimeout(this.cookieTimer);
    this.cookieTimer = null;
    await this.session.cookies.flushStore().catch(() => {
      if (!this.owner.closed) this.owner.notify('Çerezler diske kaydedilemedi.');
    });
  }
}

module.exports = { SiteSession };
