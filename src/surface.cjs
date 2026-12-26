'use strict';

const { app, BrowserWindow, WebContentsView, Menu, clipboard, dialog, shell, nativeTheme, powerMonitor } = require('electron');
const { randomUUID } = require('node:crypto');
const { writeFile } = require('node:fs/promises');
const { release: osRelease, availableParallelism } = require('node:os');
const { join } = require('node:path');
const {
  HOME, MAX_TABS, MAX_HISTORY, text, webUrl, addressIntent, externalUrl, tabUrl, titleOf,
  frequentSites, siteShortcut, STYLES, WALLPAPERS, NATURE_PHOTOS, PROGRAMS, MAX_BOOKMARK_ICONS
} = require('./core.cjs');
const { openContext } = require('./context-popup.cjs');
const { AddressPopup } = require('./address-popup.cjs');
const { SiteSession } = require('./session.cjs');
const { RecentTabs } = require('./recent-tabs.cjs');
const { extensionUrl } = require('./extensions.cjs');
const { fixLink } = require('./fixes.cjs');
const { CHATGPT, HOME_NAVIGATION } = require('./site-navigation.cjs');
const { resolvePolicy, protection, selectDiscards, tabStatus, createSampler, createCoordinator } = require('./resource-engine.cjs');

const CHROME = 'aryel://chrome/index.html';
const WINDOW_BACKGROUND = '#11162A';
const HAS_DESKTOP_BACKDROP = process.platform === 'win32' && Number(osRelease().split('.')[2]) >= 22621;
const SPLITS = Object.freeze({ equal: 2, 'wide-left': 2, 'wide-right': 2, three: 3, grid: 4 });
const PAGE_PREFERENCES = Object.freeze({
  sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false, webviewTag: false, webSecurity: true, allowRunningInsecureContent: false,
  navigateOnDragDrop: false, backgroundThrottling: true, devTools: false, safeDialogs: true,
  disableHtmlFullscreenWindowResize: true
});
const PASSWORD_PRELOAD = join(__dirname, 'page-password-preload.cjs');
const ZOOM_PRELOAD = join(__dirname, 'page-zoom-preload.cjs');
const zoomSessions = new WeakSet();
const MAX_FAVICON_BYTES = 48 * 1024;

// Only inspected when an already-idle, unprotected tab is due for discard. Neither
// form values nor page text leave the isolated world. Cross-origin frame access
// is not attempted, and their presence prevents automatic discard conservatively.
const RESOURCE_WORLD = 1304;
const DISCARD_CHECK = `(() => {
  if (window.frames.length || document.querySelector('textarea, [contenteditable]:not([contenteditable="false"])')) return null;
  const controls = document.querySelectorAll('input:not([type="hidden"])');
  if (controls.length > 80) return null;
  for (const input of controls) {
    if (input.type === 'password' || input.type === 'file') return null;
    if ((input.type === 'checkbox' || input.type === 'radio') ? input.checked !== input.defaultChecked :
      input.value !== input.defaultValue) return null;
  }
  for (const select of document.querySelectorAll('select')) {
    if (select.options.length > 80 || Array.from(select.options).some(option => option.selected !== option.defaultSelected)) return null;
  }
  return { x: window.scrollX, y: window.scrollY };
})()`;
const sampleResources = createSampler({ read() {
  const memory = process.getSystemMemoryInfo();
  let onBattery = null;
  try { onBattery = powerMonitor.isOnBatteryPower(); } catch {}
  return { cores: availableParallelism(), metrics: app.getAppMetrics(), totalMemoryBytes: memory.total * 1024,
    freeMemoryBytes: (process.platform === 'linux' && memory.available >= 0 ? memory.available : memory.free) * 1024,
    onBattery };
} });

function processShares(surfaces) {
  const counts = new Map();
  const ids = new Map();
  for (const surface of surfaces) {
    if (surface.closed) continue;
    for (const tab of surface.tabs) {
      const pid = tabContents(tab)?.getOSProcessId();
      if (!(pid > 0)) continue;
      counts.set(pid, (counts.get(pid) || 0) + 1);
      ids.set(tab, pid);
    }
  }
  return { counts, ids };
}
let windowRotation = 0;
const resourceCoordinator = createCoordinator({ async run(surfaces) {
  const sample = sampleResources();
  const all = new Set();
  for (const surface of surfaces) {
    for (const item of surface.manager.windows.values()) all.add(item);
    all.add(surface);
  }
  const shares = processShares(all);
  let quota = 3;
  const offset = windowRotation++ % surfaces.length;
  for (let position = 0; position < surfaces.length && quota > 0; position++) {
    const surface = surfaces[(position + offset) % surfaces.length];
    const policy = resolvePolicy(surface.state.settings, sample);
    if (!policy.enabled || surface.closed || surface.closing) continue;
    for (const entry of selectDiscards(surface.resourceFacts(sample, shares), policy, sample.sampledAt)) {
      if (quota-- <= 0) break;
      await surface.discardForResources(entry.tab);
    }
  }
} });


function faviconMime(bytes) {
  if (bytes.length < 12 || bytes.length > MAX_FAVICON_BYTES) return null;
  if (bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a) {
    if (bytes.length < 24 || bytes.readUInt32BE(16) > 512 || bytes.readUInt32BE(20) > 512) return null;
    return 'image/png';
  }
  if (bytes.readUInt32BE(0) === 0x00000100) return 'image/x-icon';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function failure(code, description) {
  if (/CERT|SSL|TLS/.test(description) || (code <= -200 && code >= -299)) {
    return { title: 'Güvenli bağlantı kurulamadı', message: 'Site sertifikası doğrulanamadı veya site güvenli bağlantıyı tamamlayamadı.' };
  }
  if (code === -105 || code === -137 || /DNS|NAME_NOT_RESOLVED/.test(description)) {
    return { title: 'Site bulunamadı', message: 'Site adresi çözümlenemedi. Adresi kontrol et ve tekrar dene.' };
  }
  if (code === -106) return { title: 'İnternet bağlantısı kesildi', message: 'Ağ bağlantını kontrol ettikten sonra tekrar dene.' };
  if (code === -118 || code === -7) return { title: 'Site zamanında yanıt vermedi', message: 'Bağlantıyı kontrol et veya bir süre sonra tekrar dene.' };
  if (code === -310) return { title: 'Site çok fazla yönlendirme yaptı', message: 'Site bir yönlendirme döngüsüne girdi.' };
  if (code === -20) return { title: 'Gezinme engellendi', message: 'Bu bağlantı güvenlik ayarları tarafından engellendi.' };
  return { title: 'Sayfa açılamadı', message: 'Siteye şu anda ulaşılamıyor. Bağlantıyı kontrol edip tekrar dene.' };
}

function makeTab(url, options = {}) {
  return {
    id: randomUUID(), url, title: text(options.title) || titleOf(url), favicon: '', pinned: Boolean(options.pinned),
    view: null, pending: '', loading: false, error: null, suspended: false, restoring: false, activeAt: Date.now(),
    interacted: false, gestureAt: 0, lastHistory: '', faviconJob: null, shellDialog: false, popup: !!options.popup,
    extensionId: options.extensionId || '', returnTo: options.extensionId || options.popup ? options.after : null
  };
}

function tabContents(tab) {
  const contents = tab?.view?.webContents;
  return contents && !contents.isDestroyed() ? contents : undefined;
}

class BrowserSurface {
  constructor(manager, profile, store, model, pageSession, privateWindow) {
    this.manager = manager;
    this.profile = profile;
    this.store = store;
    this.state = model;
    this.isPrivate = privateWindow;
    this.pageSession = pageSession;
    if (!zoomSessions.has(pageSession)) {
      pageSession.registerPreloadScript({
        type: 'frame', filePath: ZOOM_PRELOAD, matches: ['http://*/*', 'https://*/*']
      });
      zoomSessions.add(pageSession);
    }
    this.tabs = [];
    this.recentTabs = new RecentTabs({ enabled: !privateWindow });
    this.recentTimer = null;
    this.state.recent = []; // Discard the previous release’s persisted recent-tab links.
    this.active = null;
    this.split = null;
    this.site = null;
    this.ready = false;
    this.closing = false;
    this.closed = false;
    this.publishing = null;
    this.layout = null;
    this.find = null;
    this.browserFullscreen = false;
    this.fullscreenPage = null;
    this.fullscreenWanted = false;
    this.fullscreenTimer = null;
    this.desktopBackdrop = false;
    this.sentFavicons = new Map();
    this.revision = { history: 0, bookmarks: 0, downloads: 0, permissions: 0, extensions: 0, passwords: 0,
      pins: 0, tasks: 0, wallpaper: 0 };
    this.homeCache = null;
    this.win = new BrowserWindow({
      show: false, width: 1370, height: 880, minWidth: 555, minHeight: 420,
      frame: false, roundedCorners: true, backgroundColor: WINDOW_BACKGROUND,
      icon: join(__dirname, '..', 'assets', 'icon.png'),
      title: this.isPrivate ? 'Aryel • Gizli pencere' : 'Aryel',
      autoHideMenuBar: true, webPreferences: {
        ...PAGE_PREFERENCES,
        session: manager.chromeSession,
        preload: join(__dirname, 'preload.cjs'),
        spellcheck: false
      }
    });
    this.applyWindowAppearance();
    this.addressPopup = new AddressPopup(this.win, manager.chromeSession, (kind, value) => this.signal(kind, value));
    this.site = new SiteSession(this, pageSession);
    this.wireWindow();
  }

  applyWindowAppearance() {
    const enabled = HAS_DESKTOP_BACKDROP && this.state.settings.style === 'transparent';
    if (enabled === this.desktopBackdrop) return;
    this.win.setBackgroundMaterial(enabled ? 'acrylic' : 'none');
    if (!enabled) this.win.setBackgroundColor(WINDOW_BACKGROUND);
    this.desktopBackdrop = enabled;
  }

  syncSiteTheme() {
    const focused = BrowserWindow.getFocusedWindow();
    if (!focused || focused === this.win || this.tabs.some(tab => tab.detached === focused)) {
      nativeTheme.themeSource = this.state.settings.theme;
    }
  }

  wireWindow() {
    const { win } = this;
    if (process.platform !== 'darwin') win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('will-frame-navigate', event => event.preventDefault());
    win.webContents.on('will-attach-webview', event => event.preventDefault());
    win.webContents.on('before-input-event', (event, input) => this.keyboard(event, input));
    win.webContents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit' || this.closing || win.isDestroyed()) return;
      // Keep the browsing views alive while the trusted chrome is reloaded.
      this.ready = false;
      this.notifyLater = 'Aryel arayüzü kurtarıldı.';
      win.webContents.reload();
    });
    win.webContents.on('did-finish-load', () => {
      this.ready = true;
      this.sentFavicons.clear();
      this.publishNow();
      if (this.notifyLater) {
        this.notify(this.notifyLater);
        this.notifyLater = '';
      }
    });
    win.once('ready-to-show', () => {
      win.show();
      if (this.active?.url === HOME) this.signal('home.focus');
    });
    for (const name of ['resize', 'maximize', 'unmaximize', 'enter-full-screen']) {
      win.on(name, () => { this.positionView(); this.changed(); });
    }
    win.on('leave-full-screen', () => {
      if (win.isFullScreen()) return;
      this.browserFullscreen = false;
      this.fullscreenWanted = false;
      if (this.fullscreenPage) this.exitPageFullscreen();
      else this.publishNow();
      this.positionView();
    });
    win.on('focus', () => {
      this.syncSiteTheme();
      this.signal('native.focus');
      if (this.ready && !this.isPrivate) this.manager.syncTaskbar(this);
    });
    win.on('session-end', () => this.persist(true));
    win.on('close', event => {
      if (this.closed) return;
      event.preventDefault();
      this.requestClose();
    });
    win.on('closed', () => {
      clearTimeout(this.fullscreenTimer);
      this.closed = true;
      clearTimeout(this.publishing);
      this.clearRecentTabs();
      resourceCoordinator.set(this, false);
      this.site.cleanup();
      this.extensions?.dispose();
      for (const tab of this.tabs) this.destroyView(tab, false);
      if (this.isPrivate) this.site.clearPrivate().catch(() => {});
      this.manager.closed(this);
    });
  }

  async start(urls = []) {
    const { settings } = this.state;
    if (!this.isPrivate && !urls.length && settings.startup === 'restore' && this.state.tabs.length) {
      for (const saved of this.state.tabs) this.tabs.push(makeTab(saved.url, saved));
      this.active = this.tabs[this.state.selected] || this.tabs[0];
    } else {
      const launch = urls.length ? urls : [
        this.isPrivate || settings.startup === 'restore' ? HOME :
          settings.startup === 'blank' ? 'about:blank' : settings.homepage || HOME
      ];
      for (const url of launch.slice(0, MAX_TABS)) this.tabs.push(makeTab(url));
      this.active = this.tabs[0];
    }
    if (!this.isPrivate && !this.state.welcomed && !urls.length && this.active?.url !== HOME) {
      const home = this.tabs.find(tab => tab.url === HOME);
      if (home) this.active = home;
      else if (this.tabs.length < MAX_TABS) {
        this.active = makeTab(HOME);
        this.tabs.push(this.active);
      }
    }
    this.updateMemoryTimer();
    await this.win.loadURL(CHROME);
    if (this.closed) return;
    this.openView(this.active);
    this.changed(undefined, true);
  }

  activeView() {
    return tabContents(this.active);
  }

  sendPasswordPreferences(tab) {
    if (this.isPrivate) return;
    const { autofillPasswords, offerSavePasswords } = this.state.settings;
    for (const entry of tab ? [tab] : this.tabs) {
      if (!entry.extensionId) tabContents(entry)?.send('aryel:password-preferences', {
        autofill: autofillPasswords, save: offerSavePasswords
      });
    }
  }

  signal(kind, value) {
    if (this.ready && !this.win.isDestroyed()) this.win.webContents.send('aryel:signal', { kind, value });
  }

  notify(message) {
    if (this.ready) this.signal('toast', message);
    else this.notifyLater = message;
  }

  snapshot() {
    const active = this.active;
    const contents = this.activeView();
    const url = active?.pending || active?.url || HOME;
    const parsed = webUrl(url);
    return {
      tabs: this.tabs.filter(tab => !tab.detached).map(tab => ({
        id: tab.id, title: tab.error?.title || tab.title, favicon: tab.favicon, pinned: tab.pinned,
        loading: tab.loading, active: active === tab, sleeping: tab.suspended,
        audible: tabContents(tab)?.isCurrentlyAudible() ?? false
      })),
      active: active ? {
        id: active.id, title: active.title, url, home: url === HOME, error: active.error, loading: active.loading,
        back: contents?.navigationHistory.canGoBack() ?? false,
        forward: contents?.navigationHistory.canGoForward() ?? false,
        zoom: Math.round((contents?.getZoomFactor() || 1) * 100),
        protectionPaused: this.site.nativeExtensions.isPaused(contents),
        protocol: parsed?.protocol ?? (active.extensionId ? 'chrome-extension:' : ''),
        encrypted: parsed?.protocol === 'https:' && !active.error && !active.pending &&
          webUrl(contents?.getURL())?.protocol === 'https:',
        bookmark: this.state.bookmarks.find(item => item.url === active.url)?.id || null,
        pinnedSite: this.state.pins.some(item => item.url === siteShortcut(active.url))
      } : null,
      settings: this.state.settings, engines: this.manager.searchEngines, revision: this.revision, recent: this.recentTabs.list(),
      desktopBackdrop: this.desktopBackdrop, desktopBackdropSupported: HAS_DESKTOP_BACKDROP,
      styles: STYLES, wallpapers: WALLPAPERS, naturePhotos: NATURE_PHOTOS, welcomed: this.state.welcomed, windows: process.platform === 'win32',
      programs: !this.isPrivate && url === HOME ? PROGRAMS : [],
      pins: this.state.pins, home: !this.isPrivate && url === HOME ? this.homeDashboard() : null,
      downloads: this.site.downloads.size, bookmarksCount: this.state.bookmarks.length,
      profile: this.profile, profiles: this.manager.index.profiles, private: this.isPrivate,
      maximized: this.win.isMaximized(), fullscreen: this.fullscreenWanted,
      pageFullscreen: Boolean(this.fullscreenPage),
      split: this.split ? { mode: this.split.mode, slots: this.split.slots.map(tab =>
        tab ? { id: tab.id, title: tab.title, error: tab.error?.title || '', active: tab === this.active } : null) } : null,
      find: this.find, versions: this.manager.versions, downloadDirectory: this.manager.downloadDirectory
    };
  }

  bookmarkWithIcon(item) {
    const origin = webUrl(item.url)?.origin;
    return { ...item, icon: this.state.bookmarkIcons.find(entry => entry.origin === origin)?.icon || '' };
  }

  rememberBookmarkIcon(tab) {
    const origin = webUrl(tab?.url)?.origin;
    if (this.isPrivate || !origin || !tab.favicon || !this.state.bookmarks.some(item => webUrl(item.url)?.origin === origin)) return false;
    const icons = this.state.bookmarkIcons;
    const index = icons.findIndex(item => item.origin === origin);
    if (index >= 0 && icons[index].icon === tab.favicon) return false;
    if (index >= 0) icons.splice(index, 1);
    icons.unshift({ origin, icon: tab.favicon });
    if (icons.length > MAX_BOOKMARK_ICONS) icons.pop();
    return true;
  }

  homeDashboard() {
    const { history, bookmarks, tasks } = this.revision;
    const key = [history, bookmarks, tasks].join('/');
    if (this.homeCache?.key !== key) {
      this.homeCache = {
        key, frequent: frequentSites(this.state.history),
        bookmarks: this.state.bookmarks.slice(0, 9).map(item => this.bookmarkWithIcon(item)),
        historyCount: this.state.history.length, tasks: this.state.tasks
      };
    }
    return this.homeCache;
  }

  changed(section, save = false, forget = false) {
    if (section && Object.hasOwn(this.revision, section)) this.revision[section]++;
    if (save) this.persist(false, forget);
    if (this.publishing || this.win.isDestroyed()) return;
    this.publishing = setTimeout(() => this.publishNow(), section === 'downloads' ? 100 : 24);
  }

  publishNow() {
    clearTimeout(this.publishing);
    this.publishing = null;
    if (!this.ready || this.win.isDestroyed()) return;
    const snapshot = this.snapshot();
    for (const tab of snapshot.tabs) {
      if (this.sentFavicons.get(tab.id) === tab.favicon) delete tab.favicon;
      else this.sentFavicons.set(tab.id, tab.favicon);
    }
    this.win.webContents.send('aryel:state', snapshot);
  }

  persist(flush = false, forget = false) {
    if (!this.store) return Promise.resolve();
    const tabs = this.tabs.filter(tab => !tab.extensionId);
    this.state.tabs = tabs.map(({ url, title, pinned }) => ({ url, title, pinned }));
    this.state.selected = Math.max(0, tabs.indexOf(this.active));
    this.store.schedule(this.state, forget);
    return flush ? this.store.flush() : Promise.resolve();
  }

  setLayout(raw) {
    const rect = value => value && [value.x, value.y, value.width, value.height].every(Number.isFinite);
    if (!rect(raw) || typeof raw.visible !== 'boolean') return;
    // Keeping the last windowed geometry gives the toolbar its input area back immediately on exit.
    if (raw.pageFullscreen === true) return;
    const { x, y, width, height, visible, radius, panes } = raw;
    const group = new Map();
    if (Array.isArray(panes)) {
      for (const pane of panes.slice(0, 4)) {
        if (typeof pane?.id === 'string' && rect(pane)) group.set(pane.id, pane);
      }
    }
    this.layout = { x, y, width, height, visible, panes: group,
      radius: Number.isFinite(radius) ? Math.max(0, Math.min(24, radius)) : 0 };
    this.positionView();
  }

  positionView() {
    if (this.win.isDestroyed() || (!this.layout && !this.fullscreenPage)) return;
    const layout = this.layout;
    const [winWidth, winHeight] = this.win.getContentSize();
    for (const tab of this.tabs) {
      const { view, url, pending, error } = tab;
      if (!view || tab.detached) continue;
      const pageFullscreen = this.fullscreenPage === view.webContents;
      const isSplit = this.split && !this.fullscreenPage;
      const pane = this.fullscreenPage ? pageFullscreen && { x: 0, y: 0, width: winWidth, height: winHeight } :
        isSplit ? this.split.slots.includes(tab) && layout.panes.get(tab.id) : tab === this.active && layout;
      const show = Boolean(pane && (pageFullscreen || isSplit || layout?.visible) && !error && (url !== HOME || pending));
      if (show) {
        const x = Math.max(0, Math.min(winWidth, Math.floor(pane.x)));
        const y = Math.max(0, Math.min(winHeight, Math.floor(pane.y)));
        const width = Math.max(0, Math.min(winWidth - x, Math.floor(pane.width)));
        const height = Math.max(0, Math.min(winHeight - y, Math.floor(pane.height)));
        const previous = view.getBounds();
        if (previous.x !== x || previous.y !== y || previous.width !== width || previous.height !== height) {
          view.setBounds({ x, y, width, height });
        }
        const radius = pageFullscreen ? 0 : isSplit ? 9 : layout.radius;
        if (tab.appliedRadius !== radius) {
          view.setBorderRadius(radius);
          tab.appliedRadius = radius;
        }
      }
      const visible = show && pane.width > 0 && pane.height > 0;
      if (view.getVisible() !== visible) view.setVisible(visible);
    }
  }

  tabWindow(tab) {
    return tab?.detached || this.win;
  }

  isForeground(contents) {
    return this.active?.view?.webContents === contents ||
      this.tabs.some(tab => tab.detached && tab.view?.webContents === contents);
  }

  setSplit(mode, first = this.active) {
    if (mode === 'off') {
      if (!this.split) return false;
      this.split = null;
      this.positionView();
      this.changed();
      return true;
    }
    if (!Object.hasOwn(SPLITS, mode)) return false;
    const eligible = tab => tab && !tab.detached && webUrl(tab.pending || tab.url);
    if (!eligible(first)) {
      this.notify('Bölünmüş görünümü başlatmak için bir web sayfası aç.');
      return false;
    }
    const previous = this.split?.slots || [];
    const slots = [...new Set([first, ...previous, ...this.tabs].filter(eligible))].slice(0, SPLITS[mode]);
    while (slots.length < SPLITS[mode]) slots.push(null);
    this.split = { mode, slots };
    this.activate(first, false);
    for (const tab of slots) this.openView(tab);
    this.positionView();
    this.changed();
    return true;
  }

  addSplitPage(index, value) {
    if (!this.split || !Number.isInteger(index) || index < 0 || index >= this.split.slots.length || this.split.slots[index]) return false;
    const intent = addressIntent(value, this.state.settings.search);
    if (!webUrl(intent.url)) return false;
    const tab = this.addTab(intent.url, { activate: false, after: this.active });
    if (!tab) return false;
    this.split.slots[index] = tab;
    this.activate(tab);
    return true;
  }

  removeSplitTab(tab) {
    if (!this.split) return;
    const index = this.split.slots.indexOf(tab);
    if (index >= 0) this.split.slots[index] = null;
    if (!this.split.slots.some(Boolean)) this.split = null;
  }

  detachTab(tab, compact = false, identity = null) {
    if (!tab || tab.detached || tab.error || !webUrl(tab.url) || this.closed) return false;
    this.openView(tab);
    const contents = tabContents(tab);
    if (!contents) return false;
    if (this.fullscreenPage === contents) this.exitPageFullscreen();
    const window = new BrowserWindow({
      show: false, width: compact ? 720 : 1040, height: compact ? 560 : 760, minWidth: 350, minHeight: 260, title: tab.title + ' — Aryel',
      icon: identity && identity.appIconPath === identity.iconFile ? identity.iconFile :
        join(__dirname, '..', 'assets', 'icon.png'), backgroundColor: '#ffffff',
      webPreferences: PAGE_PREFERENCES
    });
    if (identity && process.platform === 'win32') {
      const { appId, appIconPath, relaunchCommand, relaunchDisplayName } = identity;
      window.setAppDetails({ appId, appIconPath, relaunchCommand, relaunchDisplayName });
    }
    const view = tab.view;
    this.removeSplitTab(tab);
    this.win.contentView.removeChildView(view);
    tab.detached = window;
    window.contentView.addChildView(view);
    view.setBorderRadius(0);
    tab.appliedRadius = 0;
    const resize = () => {
      const [width, height] = window.getContentSize();
      if (tab.view === view) view.setBounds({ x: 0, y: 0, width, height });
    };
    window.on('resize', resize);
    window.on('focus', () => this.syncSiteTheme());
    window.on('closed', () => {
      if (tab.detached !== window) return;
      tab.detached = null;
      if (this.tabs.includes(tab)) this.closeTab(tab);
    });
    if (process.platform !== 'darwin') window.setMenu(Menu.buildFromTemplate([{ label: 'Aryel', submenu: [
      { label: 'Geri', accelerator: 'Alt+Left', click: () => {
        if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
      } },
      { label: 'İleri', accelerator: 'Alt+Right', click: () => {
        if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
      } },
      { label: 'Yenile', accelerator: 'Ctrl+R', click: () => contents.reload() },
      { label: 'Tam ekran', accelerator: 'F11', click: () => window.setFullScreen(!window.isFullScreen()) },
      { type: 'separator' },
      { label: 'Sekme çubuğuna geri al', click: () => {
        if (tab.view !== view || this.closed) return;
        window.contentView.removeChildView(view);
        tab.detached = null;
        this.win.contentView.addChildView(view);
        window.close();
        this.activate(tab);
        this.win.focus();
      } },
      { label: 'Pencereyi kapat', role: 'close' }
    ] }]));
    if (this.active === tab) {
      const next = this.split?.slots.find(Boolean) || this.tabs.find(item => !item.detached);
      if (next) this.activate(next, false);
      else this.addTab(HOME, { focus: false });
    }
    resize();
    view.setVisible(true);
    window.show();
    contents.focus();
    this.changed(undefined, true);
    return true;
  }

  targetFor(url, extensionId) {
    return tabUrl(url) || (this.extensions?.live(extensionId) ? extensionUrl(url, extensionId) : null);
  }

  addTab(url = HOME, options = {}) {
    const valid = this.targetFor(url, options.extensionId);
    if (!valid) return null;
    if (this.tabs.length >= MAX_TABS) {
      this.notify('Bu pencerede en fazla ' + MAX_TABS + ' sekme açılabilir.');
      return null;
    }
    const tab = makeTab(valid, options);
    const pinnedCount = this.tabs.filter(entry => entry.pinned).length;
    const after = options.after ? this.tabs.indexOf(options.after) + 1 : this.tabs.length;
    this.tabs.splice(tab.pinned ? pinnedCount : Math.max(pinnedCount, after), 0, tab);
    if (options.activate !== false) this.activate(tab, options.focus !== false, !options.deferView);
    else this.changed(undefined, true);
    return tab;
  }

  activate(tab, focus = true, open = true) {
    if (!tab || !this.tabs.includes(tab) || this.closed) return;
    if (tab.detached && !tab.detached.isDestroyed()) { tab.detached.focus(); return; }
    if (this.split && !this.split.slots.includes(tab)) this.split = null;
    const switched = this.active !== tab;
    if (switched) {
      this.dismissPagePopups();
      if (this.fullscreenPage) this.exitPageFullscreen();
      if (this.active?.view && !this.active.detached && !this.split?.slots.includes(this.active)) this.active.view.setVisible(false);
      if (this.active) this.active.activeAt = Date.now();
      this.stopFind();
      this.active = tab;
    }
    tab.activeAt = Date.now();
    if (open) this.openView(tab);
    this.positionView();
    if (focus) {
      const contents = tabContents(tab);
      if (contents && !tab.error && tab.url !== HOME && this.layout?.visible) contents.focus();
      else this.win.webContents.focus();
      if (tab.url === HOME) this.signal('home.focus');
    }
    this.changed(undefined, true);
    if (switched && this.ready) this.publishNow();
  }

  closeTab(tab, remember = true) {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    if (remember && !tab.extensionId && this.recentTabs.remember({
      url: tab.pending || tab.url, title: tab.title, pinned: tab.pinned
    })) this.scheduleRecentExpiry();
    if (this.active === tab) this.stopFind();
    this.removeSplitTab(tab);
    this.destroyView(tab);
    this.sentFavicons.delete(tab.id);
    this.tabs.splice(index, 1);
    const visible = this.tabs.filter(item => !item.detached);
    if (!visible.length) this.addTab(HOME);
    else if (this.active === tab) {
      const next = visible.includes(tab.returnTo) ? tab.returnTo :
        this.split?.slots.find(Boolean) || visible[Math.min(index, visible.length - 1)];
      this.activate(next);
    }
    this.changed(undefined, true);
  }

  duplicate(tab) {
    if (!tab) return null;
    return this.addTab(tab.pending || tab.url, { after: tab, title: tab.title, extensionId: tab.extensionId });
  }

  closeExtensionTabs(id) {
    const tabs = this.tabs.filter(tab => tab.extensionId === id);
    for (const tab of tabs.filter(tab => tab !== this.active)) this.closeTab(tab, false);
    if (tabs.includes(this.active)) this.closeTab(this.active, false);
  }

  pin(tab) {
    const source = this.tabs.indexOf(tab);
    if (source < 0) return;
    this.tabs.splice(source, 1);
    tab.pinned = !tab.pinned;
    const boundary = this.tabs.filter(item => item.pinned).length;
    this.tabs.splice(boundary, 0, tab);
    this.changed(undefined, true);
  }

  move(tab, over, after = false) {
    if (!tab || !over || tab === over || tab.pinned !== over.pinned) return;
    const from = this.tabs.indexOf(tab);
    if (from < 0) return;
    this.tabs.splice(from, 1);
    this.tabs.splice(this.tabs.indexOf(over) + (after ? 1 : 0), 0, tab);
    this.changed(undefined, true);
  }

  scheduleRecentExpiry() {
    clearTimeout(this.recentTimer);
    this.recentTimer = null;
    const next = this.recentTabs.nextExpiry();
    if (next === null || this.closed) return;
    this.recentTimer = setTimeout(() => {
      this.recentTabs.prune();
      this.scheduleRecentExpiry();
      this.changed();
    }, Math.max(1, next - Date.now()));
    this.recentTimer.unref?.();
  }

  clearRecentTabs() {
    clearTimeout(this.recentTimer);
    this.recentTimer = null;
    this.recentTabs.clear();
  }

  reopen(id) {
    const opened = this.recentTabs.reopen(id, (url, options) => this.addTab(url, options));
    this.scheduleRecentExpiry();
    this.changed();
    return opened;
  }

  openView(tab) {
    if (!tab || tab.view || tab.url === HOME || tab.error) return;
    tab.restoring = tab.suspended;
    tab.suspended = false;
    const view = this.createView(tab);
    this.load(tab, tab.url, view);
  }

  createView(tab, contents) {
    const view = new WebContentsView({
      ...(contents ? { webContents: contents } : {}),
      webPreferences: {
        ...PAGE_PREFERENCES, session: this.pageSession, devTools: !tab.extensionId,
        ...(!this.isPrivate && !tab.extensionId && { preload: PASSWORD_PRELOAD })
      }
    });
    tab.view = view;
    tab.appliedRadius = 0;
    view.setBackgroundColor('#FFFFFF');
    view.setVisible(false);
    this.win.contentView.addChildView(view);
    this.wireView(tab, view);
    this.positionView();
    return view;
  }

  destroyView(tab, remove = true, contents = tab.view?.webContents) {
    const view = tab.view;
    if (!view) return;
    tab.view = null;
    tab.restoring = false;
    if (contents && this.fullscreenPage === contents) this.exitPageFullscreen();
    tab.faviconJob?.abort();
    tab.faviconJob = null;
    const owner = this.tabWindow(tab);
    if (!owner.isDestroyed() && (remove || tab.detached)) owner.contentView.removeChildView(view);
    if (tab.detached && !tab.detached.isDestroyed()) {
      tab.detached = null;
      owner.destroy();
    }
    if (contents && !contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
  }

  load(tab, value, view = tab.view) {
    const contents = tabContents(tab);
    if (!contents || !this.targetFor(value, tab.extensionId) || value === HOME) return;
    tab.pending = value;
    tab.error = null;
    tab.loading = true;
    this.positionView();
    this.changed();
    contents.loadURL(value).catch(error => {
      if (this.closed || tab.view !== view || !tab.loading || tab.pending !== value) return;
      if (error.code === 'ERR_ABORTED') { tab.pending = ''; tab.loading = false; this.changed(); return; }
      this.showError(tab, value, error.errno, error.code);
    });
  }

  navigate(value, searchOnly = false) {
    const intent = addressIntent(value, this.state.settings.search, searchOnly);
    if (['web', 'blank'].includes(intent.kind)) this.navigateTab(this.active, intent.url);
    else if (intent.kind === 'blocked') {
      const external = externalUrl(value);
      if (external) this.launchExternal(this.active, external);
      else this.notify('Bu bağlantı türü engellendi.');
    } else if (intent.kind === 'invalid') this.notify('Geçerli bir web adresi gir.');
    return intent.kind;
  }

  navigateTab(tab, url) {
    if (!tab || !this.targetFor(url, tab.extensionId)) return;
    if (tab === this.active && !tab.detached) this.dismissPagePopups();
    if (url === HOME) {
      this.stopFind();
      this.destroyView(tab);
      Object.assign(tab, { url: HOME, pending: '', error: null, favicon: '', loading: false, title: titleOf(HOME),
        extensionId: '', returnTo: null });
      this.win.webContents.focus();
      this.signal('home.focus');
      this.changed(undefined, true);
      return;
    }
    const view = tab.view || this.createView(tab);
    this.load(tab, url, view);
    if (tab === this.active && this.layout?.visible) tabContents(tab)?.focus();
  }

  showError(tab, url, errorCode, description = '') {
    const value = this.targetFor(url, tab.extensionId) || tab.url;
    tab.error = {
      ...failure(errorCode, description),
      code: typeof description === 'string' && /^ERR_[A-Z0-9_]+$/.test(description) ? description : 'ERR_LOAD_FAILED'
    };
    Object.assign(tab, { url: value, pending: '', favicon: '', loading: false });
    this.positionView();
    this.changed(undefined, true);
  }

  reload(tab = this.active, bypassCache = false) {
    if (!tab || tab.url === HOME && !tab.pending) return;
    if (tab.error) {
      const url = tab.url;
      tab.error = null;
      this.navigateTab(tab, url);
      return;
    }
    const contents = tabContents(tab);
    if (!contents) this.openView(tab);
    else if (bypassCache) contents.reloadIgnoringCache();
    else contents.reload();
  }

  back(direction) {
    const history = this.activeView()?.navigationHistory;
    if (!history) return;
    if (direction < 0 && history.canGoBack()) history.goBack();
    if (direction > 0 && history.canGoForward()) history.goForward();
  }

  stop() {
    if (!this.active) return;
    this.activeView()?.stop();
    this.active.pending = '';
    this.active.loading = false;
    this.positionView();
    this.changed();
  }

  async launchExternal(tab, url) {
    if (!tab || !tab.view || !this.isForeground(tab.view.webContents) || tab.shellDialog || !externalUrl(url) || this.win.isDestroyed()) return;
    tab.shellDialog = true;
    try {
      const result = await dialog.showMessageBox(this.tabWindow(tab), {
        type: 'question', title: 'Dış uygulama', message: 'Bu bağlantıyı Windows uygulamasında aç?',
        detail: url.slice(0, 330), buttons: ['Vazgeç', 'Uygulamayı aç'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (result.response === 1 && !this.win.isDestroyed()) {
        await shell.openExternal(url).catch(() => this.notify('Bu bağlantıyı açabilecek uygulama bulunamadı.'));
      }
    } finally {
      tab.shellDialog = false;
    }
  }

  wireView(tab, view) {
    const contents = view.webContents;
    const stillHere = () => tab.view === view && !this.closed && !contents.isDestroyed();
    const guard = event => {
      if (webUrl(event.url) || event.url === 'about:blank') return;
      if (tab.extensionId && this.targetFor(event.url, tab.extensionId) && extensionUrl(contents.getURL(), tab.extensionId)) return;
      if (event.isMainFrame === false && /^(?:about:srcdoc$|blob:|data:)/i.test(event.url)) return;
      event.preventDefault();
      if (event.isMainFrame === false) return;
      const external = externalUrl(event.url);
      if (external && Date.now() - tab.gestureAt < 1600) this.launchExternal(tab, external);
      else this.notify('Dış bağlantı engellendi.');
    };
    contents.on('will-frame-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.setWindowOpenHandler(details => {
      if (!stillHere() || !this.isForeground(contents) || this.tabs.length >= MAX_TABS) return { action: 'deny' };
      const safe = details.url === 'about:blank' || Boolean(webUrl(details.url));
      const recentGesture = Date.now() - tab.gestureAt < 2200;
      const ordinary = ['foreground-tab', 'background-tab'].includes(details.disposition);
      if (!safe || (!ordinary && !recentGesture)) {
        const external = externalUrl(details.url);
        if (recentGesture && external) this.launchExternal(tab, external);
        return { action: 'deny' };
      }
      tab.gestureAt = 0;
      return {
        action: 'allow', outlivesOpener: true,
        overrideBrowserWindowOptions: {
          webPreferences: {
            ...PAGE_PREFERENCES, session: this.pageSession, devTools: true,
            ...(!this.isPrivate && { preload: PASSWORD_PRELOAD })
          }
        },
        createWindow: options => {
          const child = this.addTab(details.url, {
            after: tab, activate: details.disposition !== 'background-tab', deferView: true, focus: false, popup: true
          });
          const view = this.createView(child, options.webContents);
          if (child === this.active && this.layout?.visible) view.webContents.focus();
          return view.webContents;
        }
      };
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown') {
        tab.interacted = true;
        tab.gestureAt = Date.now();
      }
      if (!tab.detached) this.keyboard(event, input);
    });
    contents.on('before-mouse-event', (_event, input) => {
      if (input.type === 'mouseDown') {
        if (!tab.detached) this.addressPopup.dismiss();
        tab.interacted = true;
        tab.gestureAt = Date.now();
        if (this.active !== tab && !tab.detached && this.split?.slots.includes(tab)) this.activate(tab, false);
      }
    });
    contents.ipc.on('aryel:page-wheel-zoom', (event, direction) => {
      if (!stillHere() || !view.getVisible() || event.sender !== contents ||
          event.senderFrame !== contents.mainFrame || !webUrl(event.senderFrame?.url) ||
          (direction !== 10 && direction !== -10)) return;
      this.zoom(direction, tab);
    });
    contents.on('did-start-navigation', event => {
      if (!stillHere() || !event.isMainFrame || !this.targetFor(event.url, tab.extensionId)) return;
      if (tab === this.active && !tab.detached) this.dismissPagePopups();
      if (event.isSameDocument) return;
      if (this.fullscreenPage === contents) this.exitPageFullscreen();
      tab.pending = event.url;
      tab.loading = true;
      tab.error = null;
      this.changed();
    });
    contents.on('did-navigate', (_event, url) => {
      if (stillHere()) this.committed(tab, url);
    });
    contents.on('did-navigate-in-page', (_event, url, mainFrame) => {
      if (stillHere() && mainFrame) this.committed(tab, url, true);
    });
    contents.on('dom-ready', () => {
      if (!stillHere()) return;
      this.sendPasswordPreferences(tab);
      this.site.nativeExtensions.documentReady(contents);
      if (webUrl(contents.getURL())?.origin === CHATGPT) {
        contents.executeJavaScriptInIsolatedWorld(1303, [{ code: HOME_NAVIGATION }]).catch(() => {});
      }
    });
    contents.on('did-stop-loading', () => {
      if (!stillHere()) return;
      tab.loading = false;
      tab.restoring = false;
      tab.pending = '';
      this.restoreResourceScroll(tab, contents);
      this.positionView();
      this.changed();
    });
    contents.on('did-fail-load', (_event, code, description, url, mainFrame) => {
      if (!stillHere() || !mainFrame || code === -3) return;
      this.showError(tab, url, code, description);
    });
    contents.on('page-title-updated', (event, title) => {
      event.preventDefault();
      if (!stillHere() || tab.error || !this.targetFor(contents.getURL(), tab.extensionId)) return;
      tab.title = text(title) || (tab.extensionId ? tab.title : titleOf(tab.url));
      if (tab.detached && !tab.detached.isDestroyed()) tab.detached.setTitle(tab.title + ' — Aryel');
      const entry = this.state.history.find(item => item.id === tab.lastHistory && item.url === tab.url);
      if (entry) entry.title = tab.title;
      this.changed(entry ? 'history' : undefined, true);
    });
    contents.on('page-favicon-updated', (_event, favicons) => {
      if (stillHere()) this.loadFavicon(tab, favicons);
    });
    contents.on('render-process-gone', (_event, details) => {
      if (!stillHere() || this.closing || details.reason === 'clean-exit') return;
      this.destroyView(tab);
      tab.error = { title: 'Sekme yanıt vermiyor', message: 'Sayfa işlemi kapandı. Sekmeyi yeniden yükleyebilirsin.', code: 'ERR_RENDERER_CLOSED' };
      tab.pending = '';
      tab.loading = false;
      this.changed();
    });
    contents.once('destroyed', () => {
      if (tab.view !== view || this.closed || this.closing) return;
      this.destroyView(tab, true, contents);
      if (tab.popup) this.closeTab(tab, false);
      else this.showError(tab, tab.url, undefined, 'ERR_RENDERER_CLOSED');
    });
    contents.on('unresponsive', () => {
      if (stillHere() && tab === this.active) this.notify('Sayfa yanıt vermiyor. Yeniden yüklemeyi deneyebilirsin.');
    });
    // Latch per document: pause of one element must not expose other still-playing or muted media.
    contents.on('media-started-playing', () => {
      if (stillHere()) tab.resourceMedia = true;
    });
    contents.on('audio-state-changed', () => this.changed());
    contents.on('found-in-page', (_event, result) => {
      if (tab !== this.active || this.find?.request !== result.requestId) return;
      this.find = {
        request: result.requestId, matches: result.matches >= 0 ? result.matches : this.find.matches,
        ordinal: result.activeMatchOrdinal >= 0 ? result.activeMatchOrdinal : this.find.ordinal
      };
      this.changed();
    });
    contents.on('context-menu', (_event, details) => this.showContext(tab, details));
    contents.on('enter-html-full-screen', () => {
      if (!stillHere()) return;
      if (tab.detached) { tab.detached.setFullScreen(true); return; }
      if (tab !== this.active) return;
      this.fullscreenPage = contents;
      this.watchPageFullscreen(contents);
      this.signal('page-fullscreen');
      this.syncFullscreen();
      this.changed();
    });
    contents.on('leave-html-full-screen', () => {
      if (tab.detached && !tab.detached.isDestroyed()) { tab.detached.setFullScreen(false); return; }
      this.finishPageFullscreen(contents);
    });
  }

  committed(tab, url, sameDocument = false) {
    const valid = this.targetFor(url, tab.extensionId);
    if (!valid || valid === HOME || tab.error) return;
    if (valid !== tab.url && tab === this.active && !tab.detached) this.dismissPagePopups();
    if (tab.extensionId && !extensionUrl(valid, tab.extensionId)) {
      tab.extensionId = '';
      tab.returnTo = null;
    }
    if (!sameDocument) {
      tab.resourceForm = false;
      tab.resourceMedia = false;
      tab.resourceCapture = false;
      tab.resourceDeferredUntil = 0;
      if (tab.resourceScroll?.url !== valid) tab.resourceScroll = null;
      const sameOrigin = webUrl(valid)?.origin === webUrl(tab.url)?.origin;
      if (!sameOrigin) tab.favicon = '';
      const contentsTitle = text(tabContents(tab)?.getTitle());
      tab.title = contentsTitle || (tab.extensionId ? tab.title : titleOf(valid));
    }
    Object.assign(tab, { url: valid, pending: '', error: null });
    if (webUrl(valid)) this.recordVisit(tab);
    const fix = tab === this.active && !tab.detached && fixLink(valid);
    if (fix) this.focusChrome('fixes.open', fix);
    this.positionView();
    this.changed(undefined, true);
  }

  recordVisit(tab) {
    const [last] = this.state.history;
    const now = Date.now();
    if (last?.url === tab.url && now - last.at < 60000) {
      last.at = now;
      last.title = tab.title;
      tab.lastHistory = last.id;
    } else {
      const entry = { id: randomUUID(), url: tab.url, title: tab.title, at: now };
      this.state.history.unshift(entry);
      this.state.history.length = Math.min(this.state.history.length, MAX_HISTORY);
      tab.lastHistory = entry.id;
    }
    this.changed('history');
  }

  async loadFavicon(tab, candidates) {
    const origin = webUrl(tab.url)?.origin;
    const value = candidates.find(candidate => candidate.length <= 8192 &&
      (webUrl(candidate)?.origin === origin || /^data:image\/(?:png|x-icon|vnd.microsoft.icon|jpeg|webp);base64,/i.test(candidate)));
    if (!origin || !value) return;
    tab.faviconJob?.abort();
    const controller = new AbortController();
    tab.faviconJob = controller;
    const timeout = setTimeout(() => controller.abort(), 2800);
    try {
      let bytes;
      if (value.startsWith('data:')) bytes = Buffer.from(value.split(',')[1], 'base64');
      else {
        const response = await this.pageSession.fetch(value, {
          credentials: 'omit', redirect: 'error', signal: controller.signal, referrerPolicy: 'no-referrer'
        });
        if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_FAVICON_BYTES) return;
        const chunks = [];
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.length;
          if (size > MAX_FAVICON_BYTES) { controller.abort(); return; }
          chunks.push(Buffer.from(chunk));
        }
        bytes = Buffer.concat(chunks);
      }
      if (this.closed || controller.signal.aborted || tab.faviconJob !== controller ||
          webUrl(tab.url)?.origin !== origin) return;
      const mime = faviconMime(bytes);
      if (!mime) return;
      // The sandboxed chrome renderer decodes image bytes. The main process never decodes a remote icon.
      tab.favicon = 'data:' + mime + ';base64,' + bytes.toString('base64');
      const pins = this.state.pins.filter(item => webUrl(item.url)?.origin === origin && item.icon !== tab.favicon);
      if (pins.length && !this.isPrivate) {
        for (const pin of pins) pin.icon = tab.favicon;
        this.changed('pins', true);
      }
      if (this.rememberBookmarkIcon(tab)) this.changed('bookmarks', true);
      else this.changed();
    } catch {
      // A missing site icon is cosmetic.
    } finally {
      clearTimeout(timeout);
      if (tab.faviconJob === controller) tab.faviconJob = null;
    }
  }

  zoom(delta, tab = this.active) {
    const contents = tabContents(tab);
    if (!contents || tab.error || tab.url === HOME) return;
    const next = delta ? Math.round(contents.getZoomFactor() * 100) + delta : 100;
    const value = Math.min(300, Math.max(30, next));
    contents.setZoomFactor(value / 100);
    this.changed();
    this.notify('Yakınlaştırma %' + value);
  }

  findPage(value, next = false, forward = true) {
    const contents = this.activeView();
    const query = text(value, 320);
    if (!contents || !query) { this.stopFind(); return; }
    const request = contents.findInPage(query, { forward, findNext: Boolean(next && this.find) });
    this.find = { request, matches: next ? this.find?.matches ?? 0 : 0, ordinal: next ? this.find?.ordinal ?? 0 : 0 };
    this.changed();
  }

  stopFind() {
    if (!this.find) return;
    this.activeView()?.stopFindInPage('clearSelection');
    this.find = null;
    this.changed();
  }

  updateMemoryTimer() {
    resourceCoordinator.set(this, !this.closed && !this.isPrivate && resolvePolicy(this.state.settings).enabled);
  }

  protectCapture(contents) {
    const tab = this.tabs.find(entry => tabContents(entry) === contents);
    if (tab) tab.resourceCapture = true;
  }

  resourceFacts(sample, shares) {
    const activeDownloads = new Set();
    for (const item of this.site?.downloads.values() || []) activeDownloads.add(item.tab);
    if (this.site?.pendingDownload) activeDownloads.add(this.site.pendingDownload.tab);
    const allowedCapture = new Set((this.state.permissions || []).filter(rule => rule.decision === 'allow' &&
      (rule.kind === 'camera' || rule.kind === 'microphone')).map(rule => rule.origin));
    const now = Date.now();
    return this.tabs.map(tab => {
      const contents = tabContents(tab);
      const pid = shares.ids.get(tab) || 0;
      const stable = !tab.error && !tab.loading && !tab.pending;
      return { tab, pid, activeAt: Math.max(tab.activeAt, tab.resourceDeferredUntil || 0),
        idleMs: now - tab.activeAt, live: Boolean(contents) && stable, active: this.active === tab,
        visible: tab.view?.getVisible() || this.split?.slots.includes(tab), pinned: tab.pinned, detached: Boolean(tab.detached),
        popup: tab.popup, extension: Boolean(tab.extensionId), loading: tab.loading || Boolean(tab.pending),
        restoring: tab.restoring, suspended: tab.suspended, restorable: Boolean(webUrl(tab.url)), crashed: tab.error?.code === 'ERR_RENDERER_CLOSED',
        media: tab.resourceMedia || contents?.isCurrentlyAudible(),
        capture: tab.resourceCapture || contents?.isBeingCaptured() || allowedCapture.has(webUrl(tab.url)?.origin),
        download: activeDownloads.has(tab), interacted: tab.interacted, form: tab.resourceForm,
        shared: (shares.counts.get(pid) || 0) > 1, workingSetBytes: sample.byPid.get(pid)?.workingSetBytes };
    });
  }

  resourceSnapshot() {
    const sample = sampleResources();
    const policy = resolvePolicy(this.state.settings, sample);
    const facts = this.resourceFacts(sample, processShares(new Set([...this.manager.windows.values(), this])));
    return {
      selectedMode: policy.selectedMode, mode: policy.mode, enabled: policy.enabled && !this.isPrivate,
      pressure: policy.pressure, onBattery: sample.onBattery, sampledAt: sample.sampledAt,
      totalMemoryBytes: sample.totalMemoryBytes, freeMemoryBytes: sample.freeMemoryBytes,
      aryelMemoryBytes: sample.aryelMemoryBytes, cpuPercent: sample.cpuPercent,
      tabCount: facts.length, suspendedCount: facts.filter(fact => fact.suspended).length,
      downloadCount: this.site?.downloads.size || 0, processes: sample.processes,
      tabs: facts.map(fact => ({ id: fact.tab.id, title: fact.tab.title, pid: fact.pid || null,
        status: tabStatus(fact), reason: protection(fact), sharedProcess: fact.shared }))
    };
  }

  async discardForResources(tab) {
    const contents = tabContents(tab);
    const url = contents?.getURL();
    if (!contents || !webUrl(url)) return;
    const time = tab.activeAt;
    let timer;
    let scroll;
    try {
      scroll = await Promise.race([
        contents.executeJavaScriptInIsolatedWorld(RESOURCE_WORLD, [{ code: DISCARD_CHECK }]),
        new Promise(resolve => { timer = setTimeout(() => resolve(undefined), 850); timer.unref(); })
      ]);
    } catch {} finally { clearTimeout(timer); }
    if (this.closed || this.closing || tabContents(tab) !== contents || contents.getURL() !== url ||
        tab.activeAt !== time || !resolvePolicy(this.state.settings).enabled) return;
    if (scroll === null) { tab.resourceForm = true; return; }
    if (!scroll || !Number.isFinite(scroll.x) || !Number.isFinite(scroll.y) ||
        Math.abs(scroll.x) > 100000000 || Math.abs(scroll.y) > 100000000) {
      tab.resourceDeferredUntil = Date.now() + 10 * 60000;
      return;
    }
    const sample = sampleResources();
    const shares = processShares(new Set([...this.manager.windows.values(), this]));
    const facts = this.resourceFacts(sample, shares).find(entry => entry.tab === tab);
    if (!facts?.live || protection(facts)) return;
    tab.resourceScroll = { url, x: scroll.x, y: scroll.y };
    this.unload(tab);
  }

  restoreResourceScroll(tab, contents) {
    const scroll = tab.resourceScroll;
    if (!scroll || contents.getURL() !== scroll.url || tab.url !== scroll.url) return;
    tab.resourceScroll = null;
    if (!scroll.x && !scroll.y) return;
    void contents.executeJavaScriptInIsolatedWorld(RESOURCE_WORLD, [{
      code: 'window.scrollTo({left:' + scroll.x + ',top:' + scroll.y + ',behavior:"instant"})'
    }]).catch(() => {});
  }

  unload(tab) {
    if (!tab || tab === this.active || tab.detached || this.split?.slots.includes(tab) || !tab.view ||
        [...this.site.downloads.values()].some(download => download.tab === tab)) return;
    this.destroyView(tab);
    tab.suspended = true;
    tab.loading = false;
    tab.pending = '';
    this.changed();
  }

  async pickPageFile() {
    const contents = this.activeView();
    if (!contents || this.active.error || this.active.extensionId) return false;
    try {
      const opened = await contents.executeJavaScriptInIsolatedWorld(1302, [{ code:
        '(() => { const inputs = [...document.querySelectorAll("input[type=file]:not(:disabled)")]; ' +
        'const input = inputs.includes(document.activeElement) ? document.activeElement : ' +
        'inputs.find(candidate => candidate.getClientRects().length); if (!input) return false; input.showPicker(); return true; })()'
      }], true);
      if (opened) return true;
    } catch {}
    this.notify('Dosya yüklemek için sayfadaki dosya seçme düğmesini kullan.');
    return false;
  }

  async saveContextPage(tab, screenshot) {
    const contents = tab.view?.webContents;
    if (!contents) return;
    const kind = screenshot ? 'png' : 'html';
    const result = await dialog.showSaveDialog(this.tabWindow(tab), {
      title: screenshot ? 'Ekran görüntüsünü kaydet' : 'Sayfayı farklı kaydet',
      defaultPath: join(this.manager.downloadDirectory, 'aryel-sayfa.' + kind),
      filters: [{ name: screenshot ? 'PNG görüntüsü' : 'HTML sayfası', extensions: [kind] }]
    });
    if (result.canceled || !result.filePath || contents.isDestroyed()) return;
    if (screenshot) await writeFile(result.filePath, (await contents.capturePage()).toPNG());
    else await contents.savePage(result.filePath, 'HTMLComplete');
  }

  async showSource(tab) {
    const source = await tab.view.webContents.executeJavaScriptInIsolatedWorld(1302,
      [{ code: 'document.documentElement.outerHTML.slice(0, 700000)' }]);
    if (this.closed) return;
    const win = new BrowserWindow({ parent: this.tabWindow(tab), title: 'Sayfa kaynağı — Aryel',
      width: 920, height: 720, webPreferences: PAGE_PREFERENCES });
    if (process.platform !== 'darwin') win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    const safe = source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><title>Sayfa kaynağı — Aryel</title>' +
      '<meta charset="utf-8"><style>body{background:#171717;color:#eee;margin:24px}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><pre>' + safe + '</pre>'));
  }

  showContext(tab, details) {
    const contents = tabContents(tab);
    if (!contents || !this.isForeground(contents)) return;
    const owner = this.tabWindow(tab);
    const history = contents.navigationHistory;
    const url = webUrl(tab.url)?.href;
    const separator = () => ({ type: 'separator' });
    const items = [
      { label: 'Geri', icon: 'left', primary: true, enabled: history.canGoBack(), click: () => history.goBack() },
      { label: 'İleri', icon: 'right', primary: true, enabled: history.canGoForward(), click: () => history.goForward() },
      { label: 'Yenile', icon: 'reload', primary: true, click: () => contents.reload() },
      { label: 'Yer imi ekle', icon: 'star', primary: true, enabled: Boolean(url), click: () => {
        if (tab === this.active) this.manager.bookmarkCurrent(this);
        else if (url) this.manager.saveBookmark(this, { url, title: tab.title });
      } }
    ];
    const link = webUrl(details.linkURL)?.href;
    const image = details.mediaType === 'image' && webUrl(details.srcURL)?.href;
    if (link) items.push(
      { label: 'Bağlantıyı yeni sekmede aç', icon: 'external', click: () => this.addTab(link, { after: tab }) },
      { label: 'Bağlantıyı arka planda aç', icon: 'tab', click: () => this.addTab(link, { after: tab, activate: false }) },
      { label: 'Bağlantı adresini kopyala', icon: 'copy', click: () => clipboard.writeText(link) },
      { label: 'Bağlantıyı farklı kaydet…', icon: 'download', click: () => contents.downloadURL(link) });
    if (link && details.mediaType === 'image') items.push(separator());
    if (details.mediaType === 'image' && details.hasImageContents) {
      const page = contents.getURL();
      items.push({ label: 'Görseli kopyala', icon: 'image', click: () => {
        if (!contents.isDestroyed() && contents.getURL() === page) contents.copyImageAt(details.x, details.y);
      } });
    }
    if (image) items.push(
      { label: 'Görseli yeni sekmede aç', icon: 'external', click: () => this.addTab(image, { after: tab }) },
      { label: 'Görsel bağlantısını kopyala', icon: 'copy', click: () => clipboard.writeText(image) },
      { label: 'Görseli e-posta taslağına ekle…', icon: 'mail', click: () => shell.openExternal('mailto:?body=' + encodeURIComponent(image)) },
      { label: 'Görseli kaydet', icon: 'download', click: () => contents.downloadURL(image) });
    if (link || image || details.mediaType === 'image' && details.hasImageContents) items.push(separator());
    const selection = text(details.selectionText, 180);
    if (details.isEditable) items.push(
      { label: 'Geri al', icon: 'undo', shortcut: 'Ctrl+Z', enabled: details.editFlags.canUndo, click: () => contents.undo() },
      { label: 'Yinele', icon: 'redo', shortcut: 'Ctrl+Y', enabled: details.editFlags.canRedo, click: () => contents.redo() },
      separator(),
      { label: 'Kes', icon: 'scissors', shortcut: 'Ctrl+X', enabled: details.editFlags.canCut, click: () => contents.cut() },
      { label: 'Kopyala', icon: 'copy', shortcut: 'Ctrl+C', enabled: details.editFlags.canCopy, click: () => contents.copy() },
      { label: 'Yapıştır', icon: 'clipboard', shortcut: 'Ctrl+V', enabled: details.editFlags.canPaste, click: () => contents.paste() });
    else if (selection) items.push(
      { label: 'Kopyala', icon: 'copy', shortcut: 'Ctrl+C', click: () => contents.copy() },
      { label: 'Seçili metni ara', icon: 'search', click: () => this.addTab(addressIntent(selection, this.state.settings.search, true).url) });
    items.push({ label: 'Tümünü seç', icon: 'select', shortcut: 'Ctrl+A',
      enabled: !details.isEditable || details.editFlags.canSelectAll, click: () => contents.selectAll() });
    if (details.isEditable || selection) items.push(separator());
    items.push(
      { label: 'Sayfa adresini kopyala', icon: 'copy', enabled: Boolean(url), click: () => clipboard.writeText(url) },
      { label: 'Sayfayı farklı kaydet…', icon: 'download', enabled: Boolean(url), click: () => this.saveContextPage(tab, false) },
      { label: 'Ekran görüntüsü al', icon: 'image', click: () => this.saveContextPage(tab, true) },
      { label: 'Mini pencereye taşı · Beta', icon: 'external', enabled: Boolean(url && !tab.detached), click: () => this.detachTab(tab, true) },
      { label: 'Sistem tarayıcısında aç', icon: 'globe', enabled: Boolean(url), click: () => this.manager.openSystemBrowser(url) },
      separator(),
      { label: 'Sayfa kaynağını göster', icon: 'code', click: () => this.showSource(tab) },
      { label: 'Erişilebilirlik ve geliştirici araçları', icon: 'sliders', enabled: !tab.extensionId,
        click: () => contents.openDevTools({ mode: 'detach' }) },
      { label: 'Denetle', icon: 'search', enabled: !tab.extensionId, click: () => contents.inspectElement(details.x, details.y) }
    );
    const { theme, style, motion } = this.state.settings;
    const light = theme === 'light' || theme === 'system' && !nativeTheme.shouldUseDarkColors;
    const host = owner.getContentBounds();
    const view = tab.view.getBounds();
    const position = details.menuSourceType === 'keyboard' ? {
      x: host.x + view.x + details.x, y: host.y + view.y + details.y
    } : undefined;
    openContext(owner, items, this.manager.chromeSession, () => this.notify('Sayfa işlemi tamamlanamadı.'), {
      light, style, motion, position
    });
  }

  tabMenu(tab) {
    if (!tab) return;
    const items = [
      { label: 'Yeni sekme', click: () => this.addTab(HOME, { after: tab }) },
      { label: 'Sekmeyi çoğalt', click: () => this.duplicate(tab) },
      { label: 'Bölünmüş görünüm', enabled: Boolean(webUrl(tab.url)), click: () => this.setSplit('equal', tab) },
      { label: 'Ayrı pencereye taşı', enabled: Boolean(webUrl(tab.url)), click: () => this.detachTab(tab) },
      { label: tab.pinned ? 'Sabitlemeyi kaldır' : 'Sekmeyi sabitle', click: () => this.pin(tab) },
      { label: 'Sekmeyi bellekten kaldır', enabled: tab !== this.active && Boolean(tab.view) &&
        ![...this.site.downloads.values()].some(item => item.tab === tab), click: () => this.unload(tab) },
      { type: 'separator' },
      { label: 'Sekmeyi kapat', click: () => this.closeTab(tab) },
      { label: 'Kapanan sekmeyi aç', enabled: this.recentTabs.list().length > 0, click: () => this.reopen() }
    ];
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  keyboard(event, input) {
    if (input.type !== 'keyDown' || input.isComposing) return;
    const ctrl = input.control || input.meta;
    const key = input.key.toLowerCase();
    let action;
    if (ctrl && !input.alt) {
      if (key === 'l') action = () => this.focusChrome('address.focus');
      if (key === 't') action = () => input.shift ? this.reopen() : this.addTab(HOME);
      if (key === 'w') action = () => this.closeTab(this.active);
      if (key === 'o') action = () => this.manager.execute(this, 'local.open', {}).catch(() => this.notify('Yerel dosya açılamadı.'));
      if (key === 'h') action = () => this.focusChrome('panel', 'history');
      if (key === 's' && input.shift) action = () => this.focusChrome('panel', 'split');
      if (key === 'm' && input.shift) action = () => this.detachTab(this.active);
      if (key === 'e' && input.shift) action = () => this.focusChrome('panel', 'extensions');
      if (key === 'j') action = () => this.focusChrome('panel', 'downloads');
      if (key === 'b' && input.shift) action = () => this.focusChrome('panel', 'bookmarks');
      if (key === 'd' && this.active && webUrl(this.active.url)) action = () => this.manager.bookmarkCurrent(this);
      if (key === 'f' && this.activeView()) action = () => this.focusChrome('find');
      if (key === 'n' && input.shift) action = () => this.manager.openPrivate(this);
      if (key === 'r') action = () => this.reload(this.active, input.shift);
      if (key === '0') action = () => this.zoom(0);
      if (key === '=' || key === '+') action = () => this.zoom(10);
      if (key === '-') action = () => this.zoom(-10);
      if (key === 'tab') action = () => {
        const index = this.tabs.indexOf(this.active);
        this.activate(this.tabs[(index + this.tabs.length + (input.shift ? -1 : 1)) % this.tabs.length]);
      };
      if (/^[1-9]$/.test(key)) action = () => this.activate(this.tabs[key === '9' ? this.tabs.length - 1 : Number(key) - 1]);
    }
    if (key === 'f5') action = () => this.reload(this.active, ctrl || input.shift);
    if (key === 'f6') action = () => this.focusChrome('address.focus');
    if (ctrl && input.shift && key === 'u') action = () => this.pickPageFile();
    if (key === 'f11') action = () => { if (!input.isAutoRepeat) this.toggleFullscreen(); };
    if (key === 'escape' && this.fullscreenWanted) action = () => {
      if (this.fullscreenPage) this.exitPageFullscreen();
      else { this.browserFullscreen = false; this.syncFullscreen(); }
    };
    if (input.alt && key === 'arrowleft') action = () => this.back(-1);
    if (input.alt && key === 'arrowright') action = () => this.back(1);
    if (input.alt && key === 'home') action = () => this.navigateTab(this.active, this.state.settings.homepage || HOME);
    if (!action) return;
    event.preventDefault();
    Promise.resolve().then(action).catch(() => this.notify('İşlem tamamlanamadı.'));
  }

  focusChrome(kind, value) {
    if (this.fullscreenPage) {
      this.exitPageFullscreen();
      this.publishNow();
    }
    this.win.webContents.focus();
    this.signal(kind, value);
  }

  dismissPagePopups() {
    this.addressPopup.dismiss();
    const bookmarkMenu = this.bookmarkMenu?.window;
    if (bookmarkMenu && !bookmarkMenu.isDestroyed()) bookmarkMenu.close();
  }

  applyFix(id) {
    if (id === 'tam-ekran') {
      this.browserFullscreen = false;
      if (this.fullscreenPage) this.exitPageFullscreen();
      else this.syncFullscreen();
    } else if (id !== 'site-tiklama') return false;
    this.dismissPagePopups();
    this.positionView();
    this.publishNow();
    this.signal('layout.refresh');
    this.notify('Düzeltme uygulandı.');
    return true;
  }

  toggleFullscreen() {
    if (this.fullscreenPage) {
      this.browserFullscreen = false;
      this.exitPageFullscreen();
    } else {
      this.browserFullscreen = !this.browserFullscreen;
      this.syncFullscreen();
    }
    this.activeView()?.focus();
  }

  syncFullscreen() {
    if (this.win.isDestroyed() || this.closed) return;
    const wanted = this.browserFullscreen || Boolean(this.fullscreenPage);
    if (this.fullscreenWanted === wanted && this.win.isFullScreen() === wanted) return;
    this.fullscreenWanted = wanted;
    if (this.win.isFullScreen() !== wanted) this.win.setFullScreen(wanted);
    this.changed();
  }

  watchPageFullscreen(contents) {
    // The player may exit without a matching host event, including after a renderer resize.
    clearTimeout(this.fullscreenTimer);
    const token = Symbol();
    this.fullscreenWatch = token;
    const check = async () => {
      if (this.fullscreenWatch !== token || this.closed) return;
      if (contents.isDestroyed()) { this.finishPageFullscreen(contents); return; }
      let active;
      try {
        active = await contents.executeJavaScriptInIsolatedWorld(901, [{ code: 'Boolean(document.fullscreenElement)' }]);
      } catch {}
      if (this.fullscreenWatch !== token || this.closed) return;
      if (active === false) this.finishPageFullscreen(contents);
      else this.fullscreenTimer = setTimeout(check, 400);
    };
    this.fullscreenTimer = setTimeout(check, 350);
  }

  finishPageFullscreen(contents) {
    if (!contents || this.fullscreenPage !== contents) return;
    this.fullscreenPage = null;
    this.fullscreenWatch = null;
    clearTimeout(this.fullscreenTimer);
    this.syncFullscreen();
    this.positionView();
    this.publishNow();
  }

  exitPageFullscreen() {
    const contents = this.fullscreenPage;
    this.finishPageFullscreen(contents);
    if (contents && !contents.isDestroyed()) {
      contents.executeJavaScriptInIsolatedWorld(901, [{
        code: 'document.fullscreenElement ? document.exitFullscreen().catch(() => {}) : undefined'
      }]).catch(() => {});
    }
  }

  async requestClose(skipDownloads = false) {
    if (this.closing || this.win.isDestroyed()) return false;
    this.closing = true;
    if (!skipDownloads && this.site.downloads.size) {
      const result = await dialog.showMessageBox(this.win, {
        type: 'warning', title: 'Devam eden indirmeler', message: 'Pencere kapatılırsa devam eden indirmeler iptal edilir.',
        buttons: ['Pencereye dön', 'Pencereyi kapat'], defaultId: 0, cancelId: 0, noLink: true
      });
      if (result.response !== 1) { this.closing = false; return false; }
    }
    await Promise.all([this.extensions?.pending, this.vault?.pending]);
    await Promise.all([this.persist(true), this.isPrivate ? null : this.site.flushCookies()]);
    this.closed = true;
    this.win.close();
    return true;
  }
}

module.exports = { BrowserSurface, CHROME, PAGE_PREFERENCES };
