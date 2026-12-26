'use strict';

const { app, net, session, ipcMain, protocol, dialog, clipboard, shell, Menu, safeStorage } = require('electron');
const { mkdirSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fileURLToPath } = require('node:url');
const {
  HOME, SEARCH, PERMISSIONS, MAX_BOOKMARKS, QUICK_LINKS, text, webUrl, addressIntent, bookmarkUrl,
  titleOf, stateOf, newState, settingsOf, profileIndexOf, dateRange, matcher, STYLES, WALLPAPERS, siteShortcut,
  MAX_BOOKMARK_FOLDERS, MAX_HISTORY, NATURE_PHOTOS, PROGRAMS, bookmarkChildren, bookmarkOrder, RESOURCE_MODES
} = require('./core.cjs');
const { JsonStore, writeAtomic } = require('./store.cjs');
const { BrowserSurface, CHROME } = require('./surface.cjs');
const { openContext } = require('./context-popup.cjs');
const { ProfileExtensions } = require('./extensions.cjs');
const { PasswordVault, credentialOrigin, canFillCredential, generatePassword, fillCredential } = require('./vault.cjs');
const native = require('./windows.cjs');
const { FIXES, SITE } = require('./fixes.cjs');
const { scheme: localScheme, choosePreview, launchPreview } = require('./local-preview.cjs');
const { checkRelease, checkDesktopRelease, stageInstaller, startInstaller } = require('./updates.cjs');
const migration = () => require('./migration.cjs');
const { findSuggestions } = require('./suggestions.cjs');

const STORES = {
  chrome: 'https://chromewebstore.google.com/category/extensions?hl=tr',
  firefox: 'https://addons.mozilla.org/tr/firefox/extensions/'
};
const WALLPAPER_LIMIT = 8 * 1024 * 1024;

const PRODUCT = 'Aryel';
const isMac = process.platform === 'darwin';
const isDevTest = !app.isPackaged && process.env.ARYEL_DEV_TEST === '1';
const customData = isDevTest ? process.env.ARYEL_DEV_DATA_ROOT : '';
const localAppData = process.platform === 'win32' && process.env.LOCALAPPDATA;
const dataHome = localAppData && path.isAbsolute(localAppData) ? localAppData : app.getPath('appData');
const root = customData && path.isAbsolute(customData) ? customData : path.join(dataHome, PRODUCT);
const cities = { Adana: [37,35.32], Ankara: [39.93,32.86], İstanbul: [41.01,28.98],
  İzmir: [38.42,27.14], Bursa: [40.19,29.06], Antalya: [36.89,30.71], Berlin: [52.52,13.41], Londra: [51.51,-0.13] };
const settingsFile = path.join(root, 'profiles.json');
const contentTypes = {
  '/index.html': 'text/html; charset=utf-8',
  '/context.html': 'text/html; charset=utf-8',
  '/context.css': 'text/css; charset=utf-8',
  '/context.js': 'text/javascript; charset=utf-8',
  '/download-prompt.html': 'text/html; charset=utf-8',
  '/download-prompt.js': 'text/javascript; charset=utf-8',
  '/download-prompt.css': 'text/css; charset=utf-8',
  '/address-popup.html': 'text/html; charset=utf-8',
  '/address-popup.js': 'text/javascript; charset=utf-8',
  '/address-suggestions.js': 'text/javascript; charset=utf-8',
  '/chrome.css': 'text/css; charset=utf-8',
  '/dashboard.css': 'text/css; charset=utf-8',
  '/chrome.js': 'text/javascript; charset=utf-8',
  '/dashboard.js': 'text/javascript; charset=utf-8',
  '/motion-built.js': 'text/javascript; charset=utf-8',
  '/icons.js': 'text/javascript; charset=utf-8',
  '/icon.png': 'image/png',
  ...Object.fromEntries(['wiki','youtube','reddit','duckduckgo','google'].map(name => ['/' + name + '.png', 'image/png'])),
  '/lake.webp': 'image/webp',
  ...Object.fromEntries(NATURE_PHOTOS.map(({ file }) => ['/' + file, 'image/webp']))
};
const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'",
  "img-src 'self' data:", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"
].join('; ');

app.setName(PRODUCT);
app.enableSandbox();
mkdirSync(root, { recursive: true, mode: 0o700 });
app.setPath('userData', root);
if (process.platform === 'win32') app.setAppUserModelId(native.APP_ID);
protocol.registerSchemesAsPrivileged([{
  scheme: 'aryel', privileges: { standard: true, secure: true, codeCache: true }
}, { scheme: localScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

app.on('certificate-error', (event, _contents, _url, _error, _certificate, callback) => {
  event.preventDefault();
  callback(false);
});
app.on('login', (event, _contents, _details, _auth, callback) => {
  // Do not submit ambient operating-system or stored browser credentials to a page.
  event.preventDefault();
  callback();
});

class BrowserManager {
  constructor() {
    this.windows = new Map();
    this.pendingWindows = new Map();
    this.index = null;
    this.indexStore = new JsonStore(settingsFile, profileIndexOf, message => this.first()?.notify(message));
    this.chromeSession = null;
    this.searchEngines = Object.entries(SEARCH).map(([key, [label]]) => [key, label]);
    this.versions = { aryel: app.getVersion(), chromium: process.versions.chrome, electron: process.versions.electron,
      platform: process.platform, arch: process.arch };
    this.downloadDirectory = app.getPath('downloads');
    this.passwordDirectory = path.join(isDevTest ? path.join(root, 'test-documents') : app.getPath('documents'), '.aryel');
    this.clipboardTimer = null;
    this.starting = true;
    this.quitting = false;
    this.openRequests = [];
    this.updateCheck = null;
    this.updateDownload = null;
  }

  first() {
    return [...this.windows.values()].find(surface => !surface.isPrivate && !surface.closed)
      || [...this.windows.values()].find(surface => !surface.closed);
  }

  profilePath(id) {
    return path.join(root, 'profiles', id);
  }

  vaultPath(id) {
    return path.join(this.passwordDirectory, id === 'default' ? 'passwords.aryel' : 'passwords-' + id + '.aryel');
  }

  wallpaperPath(id) {
    return path.join(this.profilePath(id), 'wallpaper.image');
  }

  async start(launch) {
    this.index = await this.indexStore.read();
    await this.purgeRetired();
    await this.setupChrome();
    ipcMain.handle('aryel:command', (event, command, value) => {
      const surface = this.windows.get(event.sender.id);
      if (!surface || surface.win.isDestroyed() || event.senderFrame !== event.sender.mainFrame ||
          event.senderFrame?.url !== CHROME || typeof command !== 'string') return { ok: false };
      return this.dispatch(surface, command, value);
    });
    ipcMain.on('aryel:password-submitted', (event, value) => {
      this.offerPasswordSave(event, value).catch(() => {});
    });
    ipcMain.handle('aryel:password-autofill', (event, value) => this.autofillPassword(event, value));
    const surface = await this.openNormal(this.index.active, launch.urls);
    this.starting = false;
    for (const url of launch.sites || []) this.openPinnedWindow(surface, url);
    if (this.index.erased?.length) surface?.notify('Kilitli Aryel verileri bir sonraki açılışta tekrar temizlenecek.');
    await Promise.all(launch.files.map(file => this.openFile(file, surface)));
    for (const request of this.openRequests.splice(0)) await this.openExternalRequest(request);
  }

  async openFile(file, surface) {
    const result = await launchPreview(file, surface?.win).catch(() => false);
    if (!result) surface?.notify('Yerel dosya açılamadı.');
  }

  async openExternalRequest(launch) {
    if (this.starting) { this.openRequests.push(launch); return; }
    if (this.resetting || this.quitting) return;
    const surface = await this.openNormal(this.index.active, launch.urls);
    for (const url of launch.sites || []) this.openPinnedWindow(surface, url);
    await Promise.all(launch.files.map(file => this.openFile(file, surface)));
  }

  async setupChrome() {
    this.chromeSession = session.fromPartition('aryel-internal-ui', { cache: false });
    this.chromeSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    this.chromeSession.setPermissionCheckHandler(() => false);
    const files = new Map(Object.entries(contentTypes).map(([name, mime]) => {
      const area = ['image/png', 'image/webp'].includes(mime) ? ['..', 'assets'] : ['ui'];
      const filename = path.join(__dirname, ...area, name.slice(1));
      return [name, { mime, filename, bytes: null }];
    }));
    this.chromeSession.protocol.handle('aryel', async request => {
      const url = new URL(request.url);
      const resource = url.host === 'chrome' && !url.search && files.get(url.pathname);
      if (request.method !== 'GET' || !resource) return new Response(null, { status: 404 });
      resource.bytes ??= fs.readFile(resource.filename).catch(() => { resource.bytes = null; return null; });
      const bytes = await resource.bytes;
      if (!bytes) return new Response(null, { status: 404 });
      return new Response(bytes, { headers: {
        'Content-Type': resource.mime,
        'Content-Security-Policy': csp,
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      } });
    });
  }

  async openNormal(id, urls = []) {
    const profile = this.index.profiles.find(item => item.id === id);
    if (!profile) return null;
    const existing = [...this.windows.values()].find(surface => !surface.isPrivate && surface.profile.id === id && !surface.closed);
    if (existing) {
      if (existing.win.isMinimized()) existing.win.restore();
      existing.win.focus();
      for (const url of urls) existing.addTab(url);
      this.setActiveProfile(profile);
      this.syncTaskbar(existing);
      return existing;
    }
    if (!this.pendingWindows.has(id)) {
      this.pendingWindows.set(id, this.makeNormal(profile).finally(() => this.pendingWindows.delete(id)));
    }
    const surface = await this.pendingWindows.get(id);
    for (const url of urls) surface.addTab(url);
    this.setActiveProfile(profile);
    this.syncTaskbar(surface);
    return surface;
  }

  async makeNormal(profile) {
    const directory = this.profilePath(profile.id);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    let problem;
    let surface;
    const store = new JsonStore(path.join(directory, 'browser.json'), stateOf, message => {
      if (surface) surface.notify(message);
      else problem = message;
    });
    const state = await store.read();
    const webSession = session.fromPath(path.join(directory, 'engine'), { cache: true });
    surface = new BrowserSurface(this, profile, store, state, webSession, false);
    if (!this.first()) surface.syncSiteTheme();
    surface.extensions = new ProfileExtensions(surface, path.join(directory, 'extensions'));
    surface.vault = new PasswordVault(this.vaultPath(profile.id), safeStorage);
    this.windows.set(surface.win.webContents.id, surface);
    if (problem) surface.notify(problem);
    await surface.extensions.restore();
    await surface.start();
    return surface;
  }

  async openPrivate(parent) {
    const settings = { ...parent.state.settings };
    const isolated = session.fromPartition('aryel-private-' + randomUUID(), { cache: false });
    const surface = new BrowserSurface(this, parent.profile, null, { ...newState(), settings }, isolated, true);
    this.windows.set(surface.win.webContents.id, surface);
    await surface.start();
  }

  closed(surface) {
    for (const [id, item] of this.windows) if (item === surface) this.windows.delete(id);
    if (!isMac && !this.windows.size && !this.starting && !this.resetting && !this.pendingWindows.size) this.quit();
  }

  setActiveProfile(profile) {
    if (this.index.active === profile.id) return;
    this.index.active = profile.id;
    this.indexStore.schedule(this.index);
    for (const surface of this.windows.values()) surface.changed();
  }

  async quit() {
    if (this.quitting) return;
    this.quitting = true;
    let readyToQuit = false;
    try {
      if (isMac) {
        for (const surface of [...this.windows.values()]) {
          if (!surface.closed && !await surface.requestClose()) return;
        }
      }
      clearTimeout(this.clipboardTimer);
      this.clearCopiedPassword?.();
      await this.indexStore.flush();
      readyToQuit = true;
      app.quit();
    } finally {
      if (!readyToQuit) this.quitting = false;
    }
  }

  async openSystemBrowser(value) {
    const url = bookmarkUrl(value);
    if (!url) return false;
    const windows = process.platform === 'win32';
    if (!windows && app.isDefaultProtocolClient(new URL(url).protocol.slice(0, -1))) {
      this.first()?.notify('Bu bağlantı türü için sistemin varsayılan tarayıcısı Aryel.');
      return false;
    }
    const target = windows && native.defaultStatus().selected ? 'microsoft-edge:' + url : url;
    await shell.openExternal(target);
    return true;
  }

  async updateStatus() {
    if (!app.isPackaged) return { status: 'unsupported' };
    if (!this.updateCheck) {
      const discover = process.platform === "win32" ? checkRelease(app.getVersion())
        : checkDesktopRelease(app.getVersion(), process.platform, process.arch);
      this.updateCheck = discover.catch(error => {
        this.updateCheck = null;
        throw error;
      });
      const expiry = setTimeout(() => { this.updateCheck = null; }, 60000);
      expiry.unref();
    }
    try {
      const release = await this.updateCheck;
      return release ? { status: 'available', version: release.version,
        ...(process.platform === 'win32' ? {} : { downloadURL: release.url, sha256: release.sha256 }) }
        : { status: 'current' };
    } catch (error) {
      return { status: error?.code === 'ARYEL_RELEASE_UNVERIFIED' ? 'unverified' : 'error' };
    }
  }

  updateProgress(surface) {
    const job = this.updateDownload;
    return job?.surface === surface && job.phase !== 'confirming'
      ? { phase: job.phase, received: job.received, total: job.total, version: job.version }
      : null;
  }

  cancelUpdate(surface) {
    const job = this.updateDownload;
    if (job?.surface !== surface || job.phase !== 'downloading') return false;
    job.phase = 'cancelling';
    job.controller.abort();
    return true;
  }

  async installUpdate(surface) {
    if (process.platform !== 'win32' || surface.isPrivate || this.updateDownload || (await this.updateStatus()).status !== 'available' ||
        this.updateDownload || this.quitting || surface.win.isDestroyed()) return false;
    const release = await this.updateCheck;
    if (!release || this.updateDownload || this.quitting || surface.win.isDestroyed()) return false;
    const job = { surface, controller: new AbortController(), phase: 'confirming', received: 0, total: release.size, version: release.version };
    this.updateDownload = job;
    const windowClosed = () => {
      if (job.phase !== 'installing') job.controller.abort();
    };
    surface.win.once('closed', windowClosed);
    let installer;
    try {
      const answer = await dialog.showMessageBox(surface.win, {
        type: 'question', title: 'Aryel güncellemesi', message: 'Aryel ' + release.version + ' kurulsun mu?',
        detail: 'Kurulum dosyası indirilip doğrulanacak. İndirme sırasında Ayarlar → Hakkında bölümünden vazgeçebilirsin.',
        buttons: ['Vazgeç', 'İndir ve kur'], defaultId: 1, cancelId: 0
      });
      if (answer.response !== 1) return false;
      job.controller.signal.throwIfAborted();
      job.phase = 'downloading';
      installer = await stageInstaller(release, app.getPath('temp'), undefined, {
        signal: job.controller.signal,
        onProgress: received => { job.received = received; }
      });
      job.controller.signal.throwIfAborted();
      if (this.quitting) throw new Error('Aryel is closing');
      job.phase = 'installing';
      await startInstaller(installer.target);
      await this.quit();
      return true;
    } catch {
      if (installer) await fs.rm(installer.dir, { recursive: true, force: true }).catch(() => {});
      if (!surface.win.isDestroyed()) {
        surface.notify(job.controller.signal.aborted ? 'Güncelleme indirmesi iptal edildi.' : 'Güncelleme indirilemedi veya doğrulanamadı.');
      }
      return false;
    } finally {
      surface.win.removeListener('closed', windowClosed);
      if (this.updateDownload === job) this.updateDownload = null;
    }
  }

  async purgeRetired() {
    const remaining = [];
    for (const id of this.index.retired) {
      let failed = false;
      for (const target of [this.profilePath(id), this.vaultPath(id)]) {
        try {
          await fs.lstat(target);
          await shell.trashItem(target);
        } catch (error) {
          if (error.code !== 'ENOENT') failed = true;
        }
      }
      if (failed) remaining.push(id);
    }
    if (remaining.length !== this.index.retired.length) {
      this.index.retired = remaining;
      this.indexStore.schedule(this.index, true);
    }
    if (this.index.erased?.length) {
      const retry = [];
      for (const id of this.index.erased) {
        const removed = await Promise.allSettled([
          fs.rm(this.profilePath(id), { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }),
          fs.rm(this.vaultPath(id), { force: true, maxRetries: 4, retryDelay: 120 })
        ]);
        if (removed.some(entry => entry.status === 'rejected')) retry.push(id);
      }
      this.index.erased = retry;
      this.indexStore.schedule(this.index, true);
      await this.indexStore.flush();
    }
  }

  async dispatch(surface, command, payload) {
    if (this.resetting && command !== 'snapshot') return { ok: false };
    try {
      return { ok: true, value: await this.execute(surface, command, payload || {}) };
    } catch (error) {
      if (!app.isPackaged && !command.startsWith('passwords.')) console.error('[Aryel]', command, error);
      if (!surface.win.isDestroyed()) surface.notify('İşlem tamamlanamadı. Tekrar dene.');
      return { ok: false };
    }
  }

  async execute(surface, command, value) {
    const win = surface.win;
    const active = surface.active;
    const getTab = id => surface.tabs.find(tab => tab.id === id);
    switch (command) {
      case 'snapshot': return surface.snapshot();
      case 'layout': return surface.setLayout(value);
      case 'suggestions.popup': {
        if (!surface.isPrivate && !surface.fullscreenPage) surface.addressPopup.update(value);
        else surface.addressPopup.hide();
        return;
      }
      case 'window.minimize': return win.minimize();
      case 'window.maximize': return win.isMaximized() ? win.unmaximize() : win.maximize();
      case 'window.close': return win.close();
      case 'window.fullscreen': return surface.toggleFullscreen();
      case 'window.private': return this.openPrivate(surface);
      case 'tab.new': return Boolean(surface.addTab(HOME));
      case 'tab.select': return surface.activate(getTab(value.id));
      case 'tab.close': return surface.closeTab(getTab(value.id));
      case 'tab.duplicate': return Boolean(surface.duplicate(getTab(value.id)));
      case 'tab.pin': return surface.pin(getTab(value.id));
      case 'tab.move': return surface.move(getTab(value.id), getTab(value.target), value.after === true);
      case 'split.set': return surface.setSplit(value.mode);
      case 'split.open': return surface.addSplitPage(value.index, value.query);
      case 'tab.detach': return surface.detachTab(value.id ? getTab(value.id) : active);
      case 'tab.context': return surface.tabMenu(getTab(value.id));
      case 'tab.reopen': return surface.reopen(typeof value.id === 'string' ? value.id : undefined);
      case 'navigate': return surface.navigate(value.value, value.searchOnly === true);
      case 'navigate.url': {
        const url = bookmarkUrl(value.url);
        if (!url) return false;
        if (value.newTab) return Boolean(surface.addTab(url));
        surface.navigateTab(active, url);
        return true;
      }
      case 'navigate.back': return surface.back(-1);
      case 'navigate.forward': return surface.back(1);
      case 'navigate.reload': return surface.reload(active, value.bypassCache === true);
      case 'navigate.stop': return surface.stop();
      case 'navigate.retry': return surface.reload();
      case 'navigate.home': return surface.navigateTab(active, surface.state.settings.homepage || HOME);
      case 'navigate.focus-page':
        if (surface.layout?.visible && !active?.error && surface.activeView()) surface.activeView().focus();
        return;
      case 'page.zoom': return surface.zoom(value.delta === 10 || value.delta === -10 ? value.delta : 0);
      case 'page.find': return surface.findPage(value.query, value.next === true, value.forward !== false);
      case 'page.find-close': return surface.stopFind();
      case 'local.open': return choosePreview(win);
      case 'page.upload': return surface.pickPageFile();
      case 'page.system-browser': return this.openSystemBrowser(active?.url);
      case 'settings.gpu': return app.getGPUFeatureStatus();
      case 'settings.resource-metrics': {
        if (surface.isPrivate || !surface.resourceSnapshot) return null;
        return { ...surface.resourceSnapshot(), gpu: app.getGPUFeatureStatus() };
      }
      case 'page.copy-url':
        if (webUrl(active?.url)) { clipboard.writeText(active.url); surface.notify('Adres kopyalandı.'); }
        return;
      case 'suggest': return this.suggestions(surface, value.query);
      case 'library.list': return this.library(surface, value);
      case 'bookmarks.current': return this.bookmarkCurrent(surface);
      case 'bookmarks.branch': return this.bookmarkBranch(surface, value);
      case 'bookmarks.open-menu': return this.openBookmarkMenu(surface, value);
      case 'bookmarks.close-menu':
        if (surface.bookmarkMenu?.id === value.id && !surface.bookmarkMenu.window.isDestroyed()) surface.bookmarkMenu.window.close();
        return;
      case 'bookmarks.save': return this.saveBookmark(surface, value);
      case 'bookmarks.delete': return this.deleteBookmark(surface, value.id);
      case 'bookmarks.folder': return this.saveFolder(surface, value);
      case 'bookmarks.folder-delete': return this.removeFolder(surface, value.id);
      case 'bookmarks.import': return this.importFile(surface);
      case 'bookmarks.export': return this.exportFile(surface);
      case 'history.delete': return this.deleteHistory(surface, value.id);
      case 'history.clear': return this.clearHistory(surface, value.range);
      case 'download.batch': return surface.site.batchDownload(value.lines);
      case 'download.action': return surface.site.downloadAction(text(value.id, 60), value.action);
      case 'extensions.list': return [...surface.site.nativeExtensions.list(), ...(surface.extensions?.list() || [])];
      case 'extensions.install': return surface.extensions?.run(() => surface.extensions.install());
      case 'extensions.archive': return surface.extensions?.run(() => surface.extensions.install(true));
      case 'extensions.center': return Boolean(surface.addTab(SITE + '/eklentiler/'));
      case 'extensions.store': return typeof value.browser === 'string' && Object.hasOwn(STORES, value.browser)
        ? Boolean(surface.addTab(STORES[value.browser])) : false;
      case 'extensions.pause-tab': {
        if (!active || active.id !== value.id || active.pending || active.error ||
            webUrl(active.url)?.origin !== value.origin) return false;
        const contents = surface.activeView();
        if (!surface.site.nativeExtensions.pauseForTab(contents, value.origin, value.pause)) return false;
        surface.changed('extensions');
        return true;
      }
      case 'extensions.toggle': {
        const key = surface.site.nativeExtensions.settingFor(value.id);
        if (key) return typeof value.enabled === 'boolean' && this.updateSetting(surface, { key, value: value.enabled });
        return surface.extensions?.run(() => surface.extensions.toggle(value.id, value.enabled));
      }
      case 'extensions.remove': return surface.extensions?.run(() => surface.extensions.remove(value.id));
      case 'extensions.open': return surface.extensions?.open(value.id, value.kind);
      case 'fixes.list': return Object.entries(FIXES).map(([id, fix]) => ({ id, ...fix }));
      case 'fixes.center': return Boolean(surface.addTab(SITE + '/fixler/'));
      case 'fixes.apply': return surface.applyFix(value.id);
      case 'passwords.list': return this.vaultAction(surface, async vault => {
        const result = await vault.list();
        if (value.site === true && result.status === 'ok') {
          const origin = credentialOrigin(surface.activeView()?.getURL());
          return { ...result, entries: result.entries.filter(entry => entry.origin === origin) };
        }
        return result;
      });
      case 'passwords.save': return this.mutateVault(surface, vault => vault.save(value));
      case 'passwords.delete': return this.deletePassword(surface, value.id);
      case 'passwords.reveal': return this.vaultAction(surface, vault => vault.access(value.id, entry => ({
        status: 'ok', password: entry.password
      })));
      case 'passwords.copy': return this.copyPassword(surface, value.id);
      case 'passwords.fill': return this.fillPassword(surface, value.id);
      case 'passwords.generate': return surface.vault ? generatePassword() : null;
      case 'permission.remove': return this.removePermission(surface, value);
      case 'settings.update': return this.updateSetting(surface, value);
      case 'update.check': return surface.isPrivate ? { status: 'unsupported' } : this.updateStatus();
      case 'update.install': return this.installUpdate(surface);
      case 'update.progress': return this.updateProgress(surface);
      case 'update.cancel': return this.cancelUpdate(surface);
      case 'settings.default-status': return this.defaultBrowserStatus();
      case 'settings.default-open': return this.setDefaultBrowser(surface);
      case 'settings.erase-data': return this.eraseAryelData(surface, value.all === true);
      case 'migration.discover': {
        if (surface.isPrivate || !['firefox', 'opera'].includes(value.browser)) return [];
        return (value.browser === 'opera' ? migration().discoverOpera() : migration().discoverFirefox())
          .then(profiles => profiles.map(({ id, name, primary }) => ({ id, name, primary })));
      }
      case 'migration.profile': return this.migrateProfile(surface, value);
      case 'migration.passwords': return this.migratePasswords(surface, value.folder === true);
      case 'onboarding.complete':
        if (!surface.isPrivate) {
          surface.state.welcomed = true;
          surface.changed(undefined, true);
        }
        return;
      case 'home.wallpaper-pick': return this.pickWallpaper(surface);
      case 'home.wallpaper-read': return this.readWallpaper(surface);
      case 'home.task': return this.editTask(surface, value);
      case 'home.program-favorite': {
        if (surface.isPrivate || !PROGRAMS.some(program => program.id === value.id)) return false;
        const favorites = new Set(surface.state.settings.programFavorites);
        if (!favorites.delete(value.id)) favorites.add(value.id);
        return this.updateSetting(surface, { key: 'programFavorites', value: [...favorites] });
      }
      case 'pin.current': return this.pinSite(surface, siteShortcut(active?.url), active?.title, active?.favicon);
      case 'pin.remove': return this.removePin(surface, value.url);
      case 'pin.shortcut': return this.pinShortcut(surface, value.url, value.icon);
      case 'settings.download-dir': return this.selectDownloads(surface);
      case 'settings.clear-site-data': return this.clearSiteData(surface, value.cacheOnly === true);
      case 'weather.read': {
        if (surface.isPrivate || !Object.hasOwn(cities, value.city)) return null;
        const [latitude, longitude] = cities[value.city];
        const response = await net.fetch('https://api.open-meteo.com/v1/forecast?latitude=' + latitude +
          '&longitude=' + longitude + '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1',
          { credentials: 'omit', signal: AbortSignal.timeout(6500), redirect: 'error' }).catch(() => null);
        if (!response?.ok) return null;
        const {current, daily} = await response.json();
        const values = [current.temperature_2m, daily.temperature_2m_max[0], daily.temperature_2m_min[0], current.weather_code];
        return values.every(Number.isFinite) ? values.map(Math.round) : null;
      }
      case 'weather.cities': return Object.keys(cities);
      case 'profile.menu': {
        const items = surface.isPrivate ? [] : this.index.profiles.map(profile => ({
          label: profile.name.replaceAll('&', '&&'), type: 'radio', checked: profile.id === surface.profile.id,
          click: () => this.openNormal(profile.id).catch(() => surface.notify('Profil açılamadı.'))
        }));
        if (items.length) items.push({ type: 'separator' });
        items.push({ label: 'Profilleri yönet', click: () => surface.signal('profiles') });
        Menu.buildFromTemplate(items).popup({ window: win });
        return true;
      }
      case 'profile.open': return this.openNormal(value.id).then(Boolean);
      case 'profile.create': return this.createProfile(surface, value.name);
      case 'profile.rename': return this.renameProfile(surface, value.id, value.name);
      case 'profile.remove': return this.removeProfile(surface, value.id);
      case 'menu.address': return this.addressMenu(surface);
      default: return null;
    }
  }

  defaultBrowserStatus() {
    if (process.platform === 'win32') return native.defaultFileStatus();
    return { supported: app.isPackaged,
      selected: app.isPackaged && ['http', 'https'].every(protocol => app.isDefaultProtocolClient(protocol)) };
  }

  async setDefaultBrowser(surface) {
    if (!app.isPackaged) return false;
    const opened = process.platform === 'win32' ? await native.openDefaultSettings() :
      ['http', 'https'].map(protocol => app.setAsDefaultProtocolClient(protocol)).every(Boolean);
    if (!opened) surface.notify('Varsayılan tarayıcıyı sistem ayarlarından Aryel olarak seçebilirsin.');
    return opened;
  }

  syncTaskbar(surface) {
    if (!surface.isPrivate) {
      const signature = JSON.stringify(surface.state.pins.map(({ url, title }) => [url, title]));
      if (signature === this.taskbarSignature) return this.taskbarReady;
      try {
        this.taskbarReady = native.refreshTaskbar(surface.state.pins);
        this.taskbarSignature = signature;
        return this.taskbarReady;
      } catch {}
    }
    return false;
  }

  pinSite(surface, url, title, icon) {
    if (!url || surface.isPrivate) return false;
    const { pins } = surface.state;
    if (pins.some(item => item.url === url)) {
      surface.notify('Bu site daha önce eklendi.');
      return true;
    }
    if (pins.length >= 16) { surface.notify('En fazla 16 site ekleyebilirsin.'); return false; }
    const backup = surface.state.bookmarkIcons.find(item => item.origin === new URL(url).origin)?.icon;
    pins.unshift({ url, title: text(title, 62) || titleOf(url), icon: icon || backup || '' });
    surface.changed('pins', true);
    this.syncTaskbar(surface);
    surface.notify('Site Aryel’e kaydedildi.');
    return true;
  }

  removePin(surface, url) {
    if (surface.isPrivate) return false;
    surface.state.pins = surface.state.pins.filter(item => item.url !== url);
    surface.changed('pins', true, true);
    this.syncTaskbar(surface);
    return true;
  }

  openPinnedWindow(surface, url, identity) {
    if (!surface || surface.isPrivate || surface.closed || surface.closing) return false;
    const item = surface.state.pins.find(pin => pin.url === url) || { url, title: titleOf(url) };
    const details = identity || native.siteDetails(item);
    if (!details) return false;
    const existing = surface.tabs.find(tab => tab.siteLauncher === details.appId && tab.detached && !tab.detached.isDestroyed());
    if (existing) {
      if (existing.detached.isMinimized()) existing.detached.restore();
      existing.detached.focus();
      return true;
    }
    const tab = surface.addTab(url, { title: item.title, activate: false });
    if (!tab) return false;
    tab.siteLauncher = details.appId;
    return surface.detachTab(tab, false, details);
  }

  async pinShortcut(surface, url, icon) {
    const item = surface.state.pins.find(item => item.url === url);
    if (!item || surface.isPrivate) return false;
    const details = await native.createSiteLauncher(item, icon);
    if (!details) { surface.notify('Windows kısayolu oluşturulamadı.'); return false; }
    const opened = this.openPinnedWindow(surface, url, details);
    surface.notify(opened ? 'Site penceresi açıldı. Görev çubuğundaki site simgesine sağ tıklayıp sabitle.' :
      'Başlat menüsündeki Aryel klasöründe site kısayolu oluşturuldu.');
    return true;
  }

  editTask(surface, value) {
    if (surface.isPrivate) return false;
    const { tasks } = surface.state;
    if (value.action === 'add') {
      const label = text(value.label, 100);
      if (!label || tasks.length >= 35) return false;
      tasks.unshift({ id: randomUUID(), label, done: false });
    } else {
      const index = tasks.findIndex(item => item.id === value.id);
      if (index < 0) return false;
      if (value.action === 'delete') tasks.splice(index, 1);
      else if (value.action === 'toggle') tasks[index].done = !tasks[index].done;
      else return false;
    }
    surface.changed('tasks', true, value.action === 'delete');
    return true;
  }

  wallpaperType(bytes) {
    if (bytes.length < 12) return '';
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return '';
  }

  async pickWallpaper(surface) {
    if (surface.isPrivate) return false;
    const picked = await dialog.showOpenDialog(surface.win, {
      title: 'Arka plan görseli seç', properties: ['openFile'],
      filters: [{ name: 'Görseller', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    });
    if (picked.canceled || !picked.filePaths[0]) return false;
    const file = picked.filePaths[0];
    const info = await fs.stat(file);
    if (!info.isFile() || info.size > WALLPAPER_LIMIT) { surface.notify('En fazla 8 MB boyutunda bir görsel seç.'); return false; }
    const bytes = await fs.readFile(file);
    if (!this.wallpaperType(bytes)) { surface.notify('PNG, JPEG veya WebP görseli seç.'); return false; }
    await writeAtomic(this.wallpaperPath(surface.profile.id), bytes);
    surface.state.settings.wallpaper = 'custom';
    surface.changed('wallpaper', true);
    return true;
  }

  async readWallpaper(surface) {
    if (surface.isPrivate || surface.state.settings.wallpaper !== 'custom') return '';
    const file = this.wallpaperPath(surface.profile.id);
    const info = await fs.lstat(file).catch(() => null);
    if (!info?.isFile() || info.size > WALLPAPER_LIMIT) return '';
    const bytes = await fs.readFile(file);
    const mime = this.wallpaperType(bytes);
    return mime ? 'data:' + mime + ';base64,' + bytes.toString('base64') : '';
  }

  async migrateProfile(surface, value) {
    const { SOURCES, readBrowserProfile, mergeBrowserData, discoverFirefox, discoverOpera } = migration();
    if (surface.isPrivate || typeof value.browser !== 'string' || !Object.hasOwn(SOURCES, value.browser)) return null;
    const selection = Object.fromEntries(['bookmarks', 'history', 'settings', 'tabs']
      .map(key => [key, value[key] === true && (key !== 'tabs' || value.browser === 'firefox')]));
    if (!Object.values(selection).some(Boolean)) return null;
    const discover = value.browser === 'firefox' ? discoverFirefox : value.browser === 'opera' ? discoverOpera : null;
    let profiles;
    if (discover && value.profile) {
      const found = await discover();
      profiles = value.profile === 'all' ? found : found.filter(item => item.id === value.profile);
    } else {
      const selected = await dialog.showOpenDialog(surface.win, {
        title: SOURCES[value.browser] + ' profil klasörünü seç', properties: ['openDirectory']
      });
      if (selected.canceled) return null;
      const [directory] = selected.filePaths;
      if (!directory) return null;
      profiles = discover ? await discover([directory]) : [];
      if (!profiles.length) profiles = [{ directory, name: path.basename(directory) }];
    }
    const summaries = [];
    for (const [index, profile] of profiles.entries()) {
      const data = await readBrowserProfile(profile.directory, value.browser, {
        ...selection, settings: selection.settings && index === 0
      });
      if (surface.closed || surface.closing) return null;
      if (!data.found && value.browser === 'chrome') continue;
      const summary = mergeBrowserData(surface.state, data, value.browser, index ? profile.name : undefined);
      summaries.push({ ...summary, profile: profile.name, found: data.found > 0 });
    }
    if (summaries.some(item => item.bookmarks || item.folders || item.icons || item.reorganized || item.tabs)) surface.changed('bookmarks');
    if (summaries.some(item => item.history)) surface.changed('history');
    if (summaries.some(item => item.settings)) surface.syncSiteTheme();
    surface.changed(undefined, true);
    const count = key => summaries.reduce((total, entry) => total + (entry[key] || 0), 0);
    const updated = count('reorganized');
    surface.notify(summaries.some(item => item.found) ?
      count('bookmarks') + ' yeni yer imi, ' + count('history') + ' geçmiş kaydı' +
        (updated ? ', ' + updated + ' yer imi yeniden düzenlendi.' : ' aktarıldı.') :
      'Seçilen aktarım verileri okunamadı. ' + SOURCES[value.browser] + ' profil klasörünü kontrol et.');
    return summaries;
  }

  async migratePasswords(surface, folder) {
    if (!surface.vault || surface.closing) return { status: 'unavailable' };
    const selected = await dialog.showOpenDialog(surface.win, {
      title: folder ? 'Dışa aktarılan şifre CSV klasörünü seç' : 'Dışa aktarılan şifre CSV dosyalarını seç',
      properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
      ...(!folder && { filters: [{ name: 'CSV', extensions: ['csv'] }] })
    });
    if (selected.canceled || !selected.filePaths[0]) return { status: 'cancelled' };
    try {
      const directory = selected.filePaths[0];
      const candidates = folder ?
        (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile() && /\.csv$/i.test(entry.name))
          .map(entry => path.join(directory, entry.name)).sort() :
        [...new Set(selected.filePaths)].filter(file => /\.csv$/i.test(file));
      if (candidates.length > 16) return { status: 'limit' };
      const values = [];
      let files = 0;
      let bytesRead = 0;
      for (const file of candidates) {
        try {
          const info = await fs.stat(file);
          if (!info.isFile() || info.size > 8 * 1024 * 1024) continue;
          if (bytesRead + info.size > 32 * 1024 * 1024) return { status: 'limit' };
          const raw = await fs.readFile(file);
          bytesRead += raw.length;
          if (bytesRead > 32 * 1024 * 1024) return { status: 'limit' };
          if (raw.length > 8 * 1024 * 1024) continue;
          values.push(...migration().csvCredentials(raw.toString('utf8')));
          files++;
        } catch {}
      }
      if (!files) return { status: 'invalid' };
      if (this.resetting || this.quitting || surface.closed || surface.closing) return { status: 'unavailable' };
      const result = await this.mutateVault(surface, vault => vault.importMany(values));
      if (result.status === 'ok') surface.notify(result.added + ' şifre kasaya aktarıldı.' +
        (result.skipped ? ' ' + result.skipped + ' kayıt atlandı.' : ''));
      return { ...result, files, skippedFiles: candidates.length - files };
    } catch {
      return { status: 'invalid' };
    }
  }

  async vaultAction(surface, action) {
    if (!surface.vault || surface.closing) return { status: 'unavailable' };
    try {
      return await action(surface.vault);
    } catch {
      return { status: 'error' };
    }
  }

  async mutateVault(surface, action) {
    const result = await this.vaultAction(surface, action);
    if (result.status === 'ok') {
      surface.changed('passwords');
      surface.sendPasswordPreferences();
    }
    return result;
  }

  passwordPage(event) {
    const contents = event.sender;
    const frame = event.senderFrame;
    if (this.resetting || this.quitting || !frame || contents.isDestroyed() || frame !== contents.mainFrame || frame.detached) return null;
    const url = frame.url;
    const origin = credentialOrigin(url);
    if (!origin || contents.getURL() !== url) return null;
    const surface = [...this.windows.values()].find(item => item.vault && !item.isPrivate && !item.closed &&
      !item.closing && item.pageSession === contents.session && item.isForeground(contents));
    if (!surface || surface.win.isDestroyed()) return null;
    const tab = surface.tabs.find(item => item.view?.webContents === contents);
    const owner = surface.tabWindow(tab);
    if (!tab || tab.error || tab.extensionId || !tab.view.getVisible() || owner.isDestroyed() || !owner.isFocused()) return null;
    return { surface, tab, owner, frame, origin, url };
  }

  async autofillPassword(event, value) {
    if (!value || typeof value.username !== 'string' || value.username.length > 400 || typeof value.hasUsername !== 'boolean') return null;
    const page = this.passwordPage(event);
    if (!page?.surface.state.settings.autofillPasswords) return null;
    const { surface, origin } = page;
    const login = await this.vaultAction(surface, vault => vault.autofill(origin, value.username, value.hasUsername));
    const current = this.passwordPage(event);
    if (!current || current.surface !== surface || current.frame !== page.frame || current.url !== page.url ||
        !surface.state.settings.autofillPasswords) return null;
    return login;
  }

  async offerPasswordSave(event, value) {
    const page = this.passwordPage(event);
    if (!page || !value || value.origin !== page.origin ||
      typeof value.username !== 'string' || value.username.length > 400 ||
      typeof value.password !== 'string' || !value.password || value.password.length > 2048) return;
    const { surface, tab, owner, origin } = page;
    if (surface.passwordOffer || !surface.state.settings.offerSavePasswords) return;
    surface.passwordOffer = true;
    try {
      const candidate = { origin, username: value.username, password: value.password };
      const check = await this.vaultAction(surface, vault => vault.checkSubmitted(candidate));
      if (check.status !== 'ok' || check.same || surface.closing || owner.isDestroyed() ||
          !surface.tabs.includes(tab) || !surface.state.settings.offerSavePasswords || this.resetting) return;
      const answer = await dialog.showMessageBox(owner, {
        type: 'question', title: check.id ? 'Şifreyi güncelle' : 'Şifreyi kaydet',
        message: check.id ? 'Kayıtlı şifre güncellensin mi?' : 'Bu şifre kaydedilsin mi?',
        detail: origin + (candidate.username ? '\n' + candidate.username.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 120) : ''),
        buttons: ['Şimdi değil', check.id ? 'Güncelle' : 'Kaydet'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (answer.response !== 1 || surface.closing || this.resetting || !surface.state.settings.offerSavePasswords) return;
      const result = await this.mutateVault(surface, vault => vault.save({ ...candidate, id: check.id }, check));
      surface.notify(result.status === 'ok' ? check.id ? 'Şifre güncellendi.' : 'Şifre kasaya kaydedildi.' :
        'Şifre kaydedilemedi. Şifre yöneticisini kontrol et.');
    } finally {
      surface.passwordOffer = false;
    }
  }

  async deletePassword(surface, id) {
    if (!surface.vault || surface.closing) return { status: 'unavailable' };
    const result = await dialog.showMessageBox(surface.win, {
      type: 'warning', title: 'Şifreyi sil', message: 'Kayıtlı şifre silinsin mi?',
      buttons: ['Vazgeç', 'Sil'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (result.response !== 1) return { status: 'cancelled' };
    return this.mutateVault(surface, vault => vault.remove(id));
  }

  copyPassword(surface, id) {
    return this.vaultAction(surface, vault => vault.access(id, entry => {
      const password = entry.password;
      clipboard.writeText(password);
      clearTimeout(this.clipboardTimer);
      this.clearCopiedPassword = () => {
        if (clipboard.readText() === password) clipboard.clear();
        this.clearCopiedPassword = null;
      };
      this.clipboardTimer = setTimeout(() => this.clearCopiedPassword?.(), 30000);
      this.clipboardTimer.unref();
      return { status: 'ok' };
    }));
  }

  fillPassword(surface, id) {
    const tab = surface.active;
    const contents = surface.activeView();
    if (!contents || tab.error || tab.loading || contents.isDestroyed()) return { status: 'wrong-site' };
    return this.vaultAction(surface, vault => vault.access(id, async entry => {
      if (surface.active !== tab || contents.isDestroyed() || tab.loading || tab.error || !canFillCredential(entry) ||
          credentialOrigin(contents.getURL()) !== entry.origin) return { status: 'wrong-site' };
      const values = JSON.stringify({ origin: entry.origin, username: entry.username, password: entry.password });
      const filled = await contents.executeJavaScriptInIsolatedWorld(901, [{
        code: '(' + fillCredential.toString() + ')(' + values + ')'
      }]).catch(() => false);
      return { status: filled ? 'ok' : 'no-form' };
    }));
  }

  suggestions(surface, raw) {
    surface.suggestionGeneration = (surface.suggestionGeneration || 0) + 1;
    const generation = surface.suggestionGeneration;
    const query = text(raw, 2200);
    if (!query || surface.isPrivate || surface.closed) return [];
    const state = surface.state;
    return findSuggestions(query, [
      ['tab', surface.tabs.filter(tab => tab !== surface.active && webUrl(tab.url))],
      ['bookmark', state.bookmarks], ['history', state.history]
    ], { active: () => !surface.closed && surface.suggestionGeneration === generation });
  }

  library(surface, options) {
    const { state } = surface;
    const query = text(options.query, 240);
    const matches = matcher(query);
    const offset = Math.max(0, Math.min(Math.max(MAX_BOOKMARKS, MAX_HISTORY), Math.trunc(Number(options.offset)) || 0));
    const perPage = 125;
    if (options.section === 'permissions') {
      return { entries: state.permissions.filter(item => !options.origin || options.origin === item.origin) };
    }
    if (options.section === 'bookmarks') {
      const folders = new Map(state.folders.map(folder => [folder.id, folder.name]));
      const entries = state.bookmarks.filter(item => (options.folder === undefined || options.folder === item.folder)
        && matches(item.title, item.url, folders.get(item.folder)));
      if (options.folder !== undefined) entries.sort(bookmarkOrder);
      return { entries: entries.slice(offset, offset + perPage).map(item => surface.bookmarkWithIcon(item)), total: entries.length, folders: state.folders };
    }
    if (options.section === 'history') {
      const start = dateRange(options.range);
      const entries = state.history.filter(item => item.at >= start && matches(item.title, item.url));
      return { entries: entries.slice(offset, offset + perPage), total: entries.length };
    }
    if (options.section === 'downloads') {
      const entries = state.downloads.filter(item => matches(item.name, item.url));
      return {
        entries: entries.slice(offset, offset + perPage).map(({ path: _path, ...item }) => ({
          ...item, ongoing: surface.site.downloads.has(item.id),
          resumable: surface.site.downloads.get(item.id)?.item.canResume() ?? false
        })),
        total: entries.length
      };
    }
    if (options.section === 'quick') return { entries: QUICK_LINKS };
    return { entries: [], total: 0 };
  }

  bookmarkBranch(surface, value) {
    if (surface.isPrivate) return null;
    const requested = text(value.parent, 60);
    const folder = surface.state.folders.find(item => item.id === requested);
    const entries = bookmarkChildren(surface.state, folder?.id || '');
    const offset = Math.max(0, Math.min(entries.length, Math.floor(Number(value.offset)) || 0));
    return {
      folder, total: entries.length, size: 75,
      entries: entries.slice(offset, offset + 75).map(item => item.kind === 'link' ? surface.bookmarkWithIcon(item) : item)
    };
  }

  openBookmarkMenu(surface, value) {
    if (surface.isPrivate || surface.closing || surface.fullscreenPage || !Number.isSafeInteger(value.id)) return false;
    const { anchor } = value;
    if (!anchor || ![anchor.x, anchor.top, anchor.bottom].every(Number.isFinite)) return false;
    const host = surface.win.getContentBounds();
    const within = (n, max) => Math.round(Math.max(0, Math.min(max, n)));
    const point = {
      x: host.x + within(anchor.x, host.width),
      top: host.y + within(anchor.top, host.height),
      y: host.y + within(anchor.bottom, host.height) + 4,
      alignRight: anchor.alignRight === true
    };
    const initial = { parent: text(value.parent, 60), offset: Math.max(0, Math.trunc(Number(value.offset)) || 0) };
    if (initial.parent && !surface.state.folders.some(folder => folder.id === initial.parent)) return false;
    const page = (current, trail = []) => {
      const result = this.bookmarkBranch(surface, current);
      const items = [];
      if (trail.length) {
        items.push({ label: 'Üst klasör', icon: 'left', type: 'parent', branch: () => page(trail.at(-1), trail.slice(0, -1)) },
          { type: 'separator' });
      }
      for (const entry of result.entries) {
        if (entry.kind === 'folder') {
          items.push({ label: entry.title, icon: 'folder', type: 'folder',
            branch: () => page({ parent: entry.id, offset: 0 }, [...trail, current]) });
        } else {
          items.push({ label: entry.title, image: entry.icon, initial: entry.title.trim().slice(0, 1).toLocaleUpperCase('tr'),
            click: newTab => newTab ? surface.addTab(entry.url) : surface.navigateTab(surface.active, entry.url) });
        }
      }
      if (!result.entries.length) items.push({ label: 'Bu klasör boş.', enabled: false });
      const start = current.parent ? 0 : initial.offset;
      if (current.offset > start) items.unshift({ label: 'Önceki', icon: 'up',
        branch: () => page({ ...current, offset: Math.max(start, current.offset - result.size) }, trail) });
      if (current.offset + result.size < result.total) items.push({ label: 'Sonraki', icon: 'down',
        branch: () => page({ ...current, offset: current.offset + result.size }, trail) });
      return { heading: result.folder?.name || 'Diğer yer imleri', items };
    };
    const { heading, items } = page(initial);
    const id = value.id;
    const window = openContext(surface.win, items, this.chromeSession, () => surface.notify('Yer imi menüsü açılamadı.'), {
      heading, anchor: point, light: value.light === true, style: surface.state.settings.style, motion: surface.state.settings.motion,
      onUnavailable: () => surface.signal('panel', 'bookmarks'),
      onClosed: restoreFocus => {
        if (surface.bookmarkMenu?.id === id) surface.bookmarkMenu = null;
        surface.signal('bookmark-menu-closed', { id, restoreFocus });
      }
    });
    if (!window) return false;
    surface.bookmarkMenu = { id, window };
    return true;
  }

  bookmarkCurrent(surface) {
    const url = bookmarkUrl(surface.active?.url);
    if (!url) return null;
    const existing = surface.state.bookmarks.find(item => item.url === url);
    if (existing) { surface.notify('Bu sayfa zaten yer imlerinde.'); return existing; }
    const entry = this.saveBookmark(surface, { url, title: surface.active.title });
    if (entry) surface.notify('Yer imi eklendi.');
    return entry;
  }

  saveBookmark(surface, value) {
    const url = bookmarkUrl(value.url);
    if (!url) { surface.notify('Yer imi için geçerli bir web adresi gir.'); return null; }
    const state = surface.state;
    const folder = state.folders.some(entry => entry.id === value.folder) ? value.folder : '';
    const title = text(value.title) || titleOf(url);
    let bookmark = state.bookmarks.find(item => item.id === value.id);
    if (bookmark) {
      if (bookmark.folder !== folder) delete bookmark.order;
      Object.assign(bookmark, { title, url, folder });
    }
    else {
      bookmark = state.bookmarks.find(item => item.url === url && item.folder === folder);
      if (bookmark) return bookmark;
      if (state.bookmarks.length >= MAX_BOOKMARKS) { surface.notify('Yer imi sınırına ulaşıldı.'); return null; }
      bookmark = { id: randomUUID(), url, title, folder, addedAt: Date.now() };
      state.bookmarks.unshift(bookmark);
    }
    if (webUrl(surface.active?.url)?.origin === webUrl(url)?.origin) surface.rememberBookmarkIcon(surface.active);
    surface.changed('bookmarks', true);
    return bookmark;
  }

  deleteBookmark(surface, id) {
    const state = surface.state;
    const index = state.bookmarks.findIndex(item => item.id === id);
    if (index < 0) return false;
    const [removed] = state.bookmarks.splice(index, 1);
    const origin = webUrl(removed.url)?.origin;
    if (!state.bookmarks.some(item => webUrl(item.url)?.origin === origin)) {
      state.bookmarkIcons = state.bookmarkIcons.filter(item => item.origin !== origin);
    }
    surface.changed('bookmarks', true, true);
    return true;
  }

  saveFolder(surface, value) {
    const name = text(value.name, 100);
    if (!name) return false;
    const folders = new Map(surface.state.folders.map(folder => [folder.id, folder]));
    const existing = folders.get(value.id);
    const parent = typeof value.parent === 'string' && folders.has(value.parent) ? value.parent : '';
    const seen = new Set();
    for (let current = parent; current; current = folders.get(current)?.parent) {
      if (current === existing?.id || seen.has(current)) { surface.notify('Bu konum seçilemiyor.'); return false; }
      seen.add(current);
    }
    if (existing) {
      existing.name = name;
      if (parent !== (existing.parent || '')) {
        if (parent) existing.parent = parent;
        else delete existing.parent;
        delete existing.order;
      }
    }
    else if (surface.state.folders.length < MAX_BOOKMARK_FOLDERS) surface.state.folders.push({ id: randomUUID(), name, ...(parent && { parent }) });
    else { surface.notify('Klasör sınırına ulaşıldı.'); return false; }
    surface.changed('bookmarks', true);
    return true;
  }

  async removeFolder(surface, id) {
    const folder = surface.state.folders.find(item => item.id === id);
    if (!folder) return false;
    const result = await dialog.showMessageBox(surface.win, {
      type: 'question', title: 'Klasörü kaldır', message: folder.name + ' klasörü kaldırılsın mı?',
      detail: 'İçindeki yer imleri ve alt klasörler bir üst düzeye taşınır.', buttons: ['Vazgeç', 'Klasörü kaldır'],
      defaultId: 0, cancelId: 0, noLink: true
    });
    if (result.response !== 1) return false;
    surface.state.folders = surface.state.folders.filter(item => item.id !== id);
    for (const child of surface.state.folders) {
      if (child.parent !== id) continue;
      if (folder.parent) child.parent = folder.parent;
      else delete child.parent;
    }
    for (const bookmark of surface.state.bookmarks) if (bookmark.folder === id) bookmark.folder = folder.parent || '';
    surface.changed('bookmarks', true, true);
    return true;
  }

  async importFile(surface) {
    const result = await dialog.showOpenDialog(surface.win, {
      title: 'Yer imlerini içe aktar', filters: [{ name: 'Tarayıcı yer imleri', extensions: ['html', 'htm'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths[0]) return;
    const file = result.filePaths[0];
    const info = await fs.stat(file);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) { surface.notify('Yer imi dosyası 32 MB sınırını aşıyor.'); return; }
    const { importBookmarks } = require('./bookmarks.cjs');
    const added = importBookmarks(await fs.readFile(file, 'utf8'), surface.state);
    surface.changed('bookmarks', true);
    surface.notify(added ? added + ' yer imi eklendi.' : 'İçe aktarılacak yeni yer imi bulunamadı.');
  }

  async exportFile(surface) {
    const result = await dialog.showSaveDialog(surface.win, {
      title: 'Yer imlerini dışa aktar', defaultPath: 'Aryel-yer-imleri.html',
      filters: [{ name: 'HTML', extensions: ['html'] }], properties: ['showOverwriteConfirmation']
    });
    if (result.canceled || !result.filePath) return;
    const { exportBookmarks } = require('./bookmarks.cjs');
    await fs.writeFile(result.filePath, exportBookmarks(surface.state), { encoding: 'utf8', mode: 0o600 });
    surface.notify('Yer imleri dışa aktarıldı.');
  }

  deleteHistory(surface, id) {
    const state = surface.state;
    const index = state.history.findIndex(item => item.id === id);
    if (index < 0) return false;
    state.history.splice(index, 1);
    surface.changed('history', true, true);
    return true;
  }

  async clearHistory(surface, range) {
    const labels = { hour: 'Son bir saat', today: 'Bugün', week: 'Son 7 gün', month: 'Son 30 gün', all: 'Tüm zamanlar' };
    const label = labels[range];
    if (!label) return false;
    const answer = await dialog.showMessageBox(surface.win, {
      type: 'warning', title: 'Geçmişi temizle', message: label + ' için gezinme geçmişi silinsin mi?',
      buttons: ['Vazgeç', 'Geçmişi temizle'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (answer.response !== 1) return false;
    const since = dateRange(range);
    surface.state.history = surface.state.history.filter(item => item.at < since);
    for (const other of new Set([surface, ...this.windows.values()])) {
      if (other.profile.id !== surface.profile.id) continue;
      other.clearRecentTabs();
      if (other !== surface) other.changed();
    }
    surface.changed('history', true, true);
    surface.notify('Geçmiş temizlendi.');
    return true;
  }

  removePermission(surface, { kind, origin }) {
    if (!Object.hasOwn(PERMISSIONS, kind) || !webUrl(origin)) return false;
    surface.state.permissions = surface.state.permissions.filter(item => item.kind !== kind || item.origin !== origin);
    surface.changed('permissions', true, true);
    return true;
  }

  updateSetting(surface, value) {
    const { key } = value;
    const settings = surface.state.settings;
    if (!Object.hasOwn(settings, key) || key === 'downloadPath') return false;
    let input = value.value;
    if (key === 'search' && (typeof input !== 'string' || !Object.hasOwn(SEARCH, input))) return false;
    if (key === 'style' && (typeof input !== 'string' || !Object.hasOwn(STYLES, input))) return false;
    if (key === 'wallpaper' && (typeof input !== 'string' || input === 'custom' || !Object.hasOwn(WALLPAPERS, input))) return false;
    if (key === 'resourceMode' && input !== '' && !RESOURCE_MODES.includes(input)) return false;
    if (key === 'homepage') {
      input = text(input, 2200);
      if (input && !bookmarkUrl(input)) { surface.notify('Ana sayfa adresi http:// veya https:// ile başlamalı.'); return false; }
    }
    const candidate = settingsOf({ ...settings, [key]: input });
    surface.state.settings = candidate;
    if (key === 'style') surface.applyWindowAppearance();
    if (key === 'theme') surface.syncSiteTheme();
    if (key === 'adBlock') {
      surface.site.setAdBlocking(candidate.adBlock);
      surface.site.nativeExtensions.refresh();
    }
    if (key === 'memorySaver' || key === 'resourceMode') surface.updateMemoryTimer();
    if (key === 'autofillPasswords' || key === 'offerSavePasswords') surface.sendPasswordPreferences();
    surface.changed(key === 'adBlock' ? 'extensions' : undefined, true);
    return true;
  }

  async selectDownloads(surface) {
    const result = await dialog.showOpenDialog(surface.win, {
      title: 'İndirme klasörü', defaultPath: surface.state.settings.downloadPath || this.downloadDirectory,
      properties: ['openDirectory', 'createDirectory']
    });
    const directory = result.filePaths[0];
    if (!result.canceled && directory && path.isAbsolute(directory)) {
      surface.state.settings.downloadPath = directory;
      surface.changed(undefined, true);
    }
  }

  async clearSiteData(surface, cacheOnly) {
    const result = await dialog.showMessageBox(surface.win, {
      type: 'warning', title: cacheOnly ? 'Önbelleği temizle' : 'Site verilerini temizle',
      message: cacheOnly ? 'Profilin önbelleği temizlensin mi?' : 'Bu profilin çerezleri, depolama alanı ve site izinleri temizlensin mi?',
      detail: cacheOnly ? undefined : 'Sitelerdeki oturumların kapanabilir.',
      buttons: ['Vazgeç', 'Temizle'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (result.response !== 1) return false;
    if (cacheOnly) await surface.pageSession.clearCache();
    else {
      await surface.pageSession.clearData();
      await surface.pageSession.clearAuthCache();
      if (!surface.isPrivate) await surface.site.flushCookies();
      surface.state.permissions = [];
      surface.changed('permissions', true, true);
    }
    surface.notify(cacheOnly ? 'Önbellek temizlendi.' : 'Site verileri temizlendi.');
    return true;
  }

  async eraseAryelData(surface, all) {
    if (surface.isPrivate || this.resetting || this.quitting) return false;
    const answer = await dialog.showMessageBox(surface.win, {
      type: 'warning', title: 'Aryel Verilerini Sil',
      message: all ? 'Tüm Aryel profillerinin verileri kalıcı olarak silinsin mi?' :
        '“' + surface.profile.name + '” profilinin verileri kalıcı olarak silinsin mi?',
      detail: 'Yer imleri, geçmiş, açık sekmeler, site verileri, kayıtlı şifreler, eklentiler ve ayarlar silinir. ' +
        'Aryel yeniden başlar ve devam eden indirmeler durur.',
      buttons: ['Vazgeç', 'Sil ve yeniden başlat'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (answer.response !== 1 || this.resetting || this.quitting || surface.closed) return false;
    this.resetting = true;
    const previous = this.index;
    const replacement = { id: randomUUID(), name: all ? 'Kişisel' : surface.profile.name };
    const erased = all ? previous.profiles.map(item => item.id) : [surface.profile.id];
    this.index = {
      active: replacement.id,
      profiles: all ? [replacement] : previous.profiles.map(item => item.id === surface.profile.id ? replacement : item),
      retired: previous.retired,
      erased: [...new Set([...(previous.erased || []), ...erased])]
    };
    this.indexStore.schedule(this.index, true);
    await this.indexStore.flush();
    if (this.indexStore.pending) {
      this.index = previous;
      this.indexStore.schedule(previous, true);
      this.resetting = false;
      return false;
    }
    await Promise.allSettled(this.pendingWindows.values());
    await Promise.all([...this.windows.values()].map(view => view.requestClose(true)));
    app.relaunch({ args: app.isPackaged ? [] : [app.getAppPath()] });
    await this.quit();
    return true;
  }

  async createProfile(surface, input) {
    const name = text(input, 45);
    if (!name || this.index.profiles.length >= 30) return false;
    if (this.index.profiles.some(item => item.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
      surface.notify('Bu adla bir profil var.');
      return false;
    }
    const item = { id: randomUUID(), name };
    this.index.profiles.push(item);
    this.indexStore.schedule(this.index);
    for (const view of this.windows.values()) view.changed();
    await this.openNormal(item.id);
    return true;
  }

  renameProfile(surface, id, input) {
    const name = text(input, 45);
    const item = this.index.profiles.find(profile => profile.id === id);
    if (!name || !item) return false;
    if (this.index.profiles.some(profile => profile.id !== id && profile.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
      surface.notify('Bu adla bir profil var.');
      return false;
    }
    item.name = name;
    this.indexStore.schedule(this.index);
    for (const view of this.windows.values()) view.changed();
    return true;
  }

  async removeProfile(surface, id) {
    const item = this.index.profiles.find(profile => profile.id === id);
    if (!item || this.index.profiles.length <= 1 || this.pendingWindows.has(id)) return false;
    if ([...this.windows.values()].some(view => view.profile.id === id && !view.closed)) {
      surface.notify('Önce bu profile ait pencereleri kapat.');
      return false;
    }
    const result = await dialog.showMessageBox(surface.win, {
      type: 'warning', title: 'Profili kaldır', message: item.name + ' profili kaldırılsın mı?',
      detail: 'Profil klasörü ve bu profile ait şifre kasası Aryel yeniden başlatıldığında geri dönüşüm kutusuna taşınır.',
      buttons: ['Vazgeç', 'Profili kaldır'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (result.response !== 1) return false;
    if (this.pendingWindows.has(id) || [...this.windows.values()].some(view => view.profile.id === id && !view.closed)) return false;
    this.index.profiles = this.index.profiles.filter(profile => profile.id !== id);
    this.index.retired.push(id);
    if (this.index.active === id) this.index.active = surface.profile.id;
    this.indexStore.schedule(this.index, true);
    for (const view of this.windows.values()) view.changed();
    return true;
  }

  addressMenu(surface) {
    Menu.buildFromTemplate([
      { role: 'cut', label: 'Kes' },
      { role: 'copy', label: 'Kopyala' },
      { role: 'paste', label: 'Yapıştır' },
      { type: 'separator' },
      { role: 'selectAll', label: 'Tümünü seç' },
      { label: 'Sayfa adresini kopyala', enabled: Boolean(bookmarkUrl(surface.active?.url)),
        click: () => clipboard.writeText(surface.active.url) }
    ]).popup({ window: surface.win });
  }
}

const manager = new BrowserManager();
function launchFile(value) {
  if (typeof value !== 'string') return null;
  let file = value;
  if (/^file:\/\//i.test(file)) {
    try { file = fileURLToPath(file); } catch { return null; }
  }
  return path.isAbsolute(file) && /\.(?:avif|html?|pdf)$/i.test(file) ? file : null;
}

function launchArguments(commandLine) {
  const launch = { urls: [], files: [], sites: [] };
  for (let index = 0; index < commandLine.length; index++) {
    const argument = commandLine[index];
    if (argument === '--site-window') {
      const url = siteShortcut(commandLine[++index]);
      if (url && process.platform === 'win32' && launch.sites.length < 15) launch.sites.push(url);
    } else if (argument === '--open-file') {
      const file = launchFile(commandLine[++index]);
      if (file && launch.files.length < 15) launch.files.push(file);
    } else {
      const url = bookmarkUrl(argument);
      if (url && launch.urls.length < 15) launch.urls.push(url);
      else if (process.platform === 'linux' && app.isPackaged && launch.files.length < 15) {
        const file = launchFile(argument);
        if (file) launch.files.push(file);
      }
    }
  }
  return launch;
}

const startupArguments = process.argv.slice(1);
if (!app.requestSingleInstanceLock({ arguments: startupArguments })) app.quit();
else {
  if (isMac) {
    app.on('window-all-closed', () => {});
    app.on('before-quit', event => {
      if (![...manager.windows.values()].some(surface => !surface.closed)) return;
      event.preventDefault();
      manager.quit().catch(error => console.error('[Aryel] macOS quit failed', error));
    });
    app.on('activate', () => {
      if (!manager.starting && !manager.first()) manager.openExternalRequest({ urls: [], files: [] }).catch(() => {});
    });
    app.on('open-url', (event, value) => {
      event.preventDefault();
      const url = bookmarkUrl(value);
      if (url) manager.openExternalRequest({ urls: [url], files: [] }).catch(() => {});
    });
    app.on('open-file', (event, value) => {
      event.preventDefault();
      const file = launchFile(value);
      if (file) manager.openExternalRequest({ urls: [], files: [file] }).catch(() => {});
    });
  }
  app.on('second-instance', (_event, commandLine, _directory, data) => {
    const args = Array.isArray(data?.arguments) ? data.arguments : commandLine;
    manager.openExternalRequest(launchArguments(args)).catch(() => {});
  });
  app.whenReady().then(() => {
    if (isMac) Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu', label: 'Düzen' },
      { role: 'windowMenu', label: 'Pencere' }
    ]));
    return manager.start(launchArguments(startupArguments));
  }).catch(error => {
    if (!app.isPackaged) console.error(error);
    dialog.showErrorBox('Aryel başlatılamadı', 'Tarayıcı arayüzü veya profil klasörü yüklenemedi. Aryel’i yeniden başlatmayı dene.');
    app.exit(1);
  });
}
