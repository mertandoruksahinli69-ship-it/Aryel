'use strict';

const { randomUUID } = require('node:crypto');
const { parse: parsePath, basename, join } = require('node:path');

const MAX_TABS = 100;
const MAX_HISTORY = 100000;
const MAX_BOOKMARKS = 100000;
const MAX_BOOKMARK_FOLDERS = 10000;
const MAX_DOWNLOADS = 300;
const MAX_RECENT = 25;
const MAX_EXTENSIONS = 60;
const MAX_BOOKMARK_ICONS = 128;
const MAX_URL = 8192;
const HOME = 'aryel:home';
const STYLES = Object.freeze({
  mono: 'Siyah / beyaz', transparent: 'Şeffaf', slate: 'Sisli mavi', glass: 'Çelik cam', frost: 'Buzlu cam',
  acrylic: 'Akrilik', clay: 'Claymorphism', paper: 'Kâğıt'
});
const NATURE_PHOTOS = Object.freeze([
  { key: 'valley', file: 'valley.webp', name: 'Yosemite Vadisi', author: 'Adam Kool',
    alt: 'Yosemite Vadisi’nde yeşil ağaçlar ve sarp kayalıklar', url: 'https://images.unsplash.com/photo-1426604966848-d7adac402bff' },
  { key: 'alpine', file: 'alpine-lake.webp', name: 'Sisli dağ gölü', author: 'Intricate Explorer',
    alt: 'Sisli dağların önündeki göl ve ahşap köprü', url: 'https://unsplash.com/photos/5dz5OicoGPw' },
  { key: 'waterfall', file: 'forest-waterfall.webp', name: 'Orman şelalesi', author: 'Ryan Milrad',
    alt: 'Yosunlu kayaların ve yeşil eğreltilerin arasından akan şelale', url: 'https://unsplash.com/photos/wFQQP1L3Hks' }
]);
const WALLPAPERS = Object.freeze({
  plain: 'Düz', harbor: 'Liman', mist: 'Sis', sand: 'Kum', lake: 'Göl',
  ...Object.fromEntries(NATURE_PHOTOS.map(photo => [photo.key, photo.name])), custom: 'Kendi görselim'
});
const SEARCH = Object.freeze({
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q='],
  google: ['Google', 'https://www.google.com/search?q='],
  bing: ['Bing', 'https://www.bing.com/search?q='],
  brave: ['Brave Search', 'https://search.brave.com/search?q='],
  wikipedia: ['Vikipedi', 'https://tr.wikipedia.org/w/index.php?search=']
});
const QUICK_LINKS = [
  { title: 'Vikipedi', url: 'https://tr.wikipedia.org/', color: 'stone', letter: 'W' },
  { title: 'YouTube', url: 'https://www.youtube.com/', color: 'red', icon: 'play' },
  { title: 'Reddit', url: 'https://www.reddit.com/', color: 'orange', letter: 'R' },
  { title: 'Aryel Eklentileri', url: 'https://aryel-browser.mertandoruk2947.chatgpt.site/eklentiler/', icon: 'puzzle' },
  { title: 'Google', url: 'https://www.google.com/', color: 'stone', letter: 'G' },
  { title: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', color: 'stone', letter: 'O' },
  { title: 'Wikimedia Commons', url: 'https://commons.wikimedia.org/', color: 'violet', letter: 'C' },
  { title: 'Internet Archive', url: 'https://archive.org/', color: 'orange', letter: 'I' }
];
const PROGRAMS = Object.freeze([
  { id: 'excalidraw', name: 'Excalidraw', category: 'design', icon: 'edit',
    description: 'Beyaz tahtada çizim ve fikir taslağı', url: 'https://excalidraw.com/' },
  { id: 'photopea', name: 'Photopea', category: 'design', icon: 'image',
    description: 'Görsel ve PSD düzenleme', url: 'https://www.photopea.com/' },
  { id: 'vscode', name: 'VS Code Web', category: 'development', icon: 'code',
    description: 'Tarayıcıda kod ve dosya düzenleme', url: 'https://vscode.dev/' },
  { id: 'docs', name: 'Google Dokümanlar', category: 'work', icon: 'file',
    description: 'Belge yazma ve ortak düzenleme', url: 'https://docs.google.com/document/' },
  { id: 'sheets', name: 'Google E-Tablolar', category: 'work', icon: 'grid',
    description: 'Hesap tablosu ve veri analizi', url: 'https://docs.google.com/spreadsheets/' },
  { id: 'calendar', name: 'Google Takvim', category: 'work', icon: 'calendar',
    description: 'Etkinlik ve günlük planlama', url: 'https://calendar.google.com/' },
  { id: 'squoosh', name: 'Squoosh', category: 'design', icon: 'layers',
    description: 'Görselleri sıkıştırma ve biçim dönüştürme', url: 'https://squoosh.app/' },
  { id: 'diagrams', name: 'diagrams.net', category: 'design', icon: 'split',
    description: 'Akış şeması ve diyagram oluşturma', url: 'https://app.diagrams.net/' },
  { id: 'codepen', name: 'CodePen', category: 'development', icon: 'code',
    description: 'HTML, CSS ve JavaScript denemeleri', url: 'https://codepen.io/pen/' }
]);
const PERMISSIONS = Object.freeze({
  camera: 'Kamera', microphone: 'Mikrofon', geolocation: 'Konum',
  notifications: 'Bildirimler', fullscreen: 'Tam ekran', 'clipboard-read': 'Pano okuma'
});
const BLOCKED_AD_HOSTS = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
  'adnxs.com', 'adsrvr.org', 'adsafeprotected.com', 'scorecardresearch.com',
  'criteo.com', 'criteo.net', 'rubiconproject.com', 'adform.net', 'taboola.com',
  'outbrain.com', 'pubmatic.com', 'openx.net', 'smartadserver.com', 'indexexchange.com'
];
const RISKY_FILE = /\.(?:exe|msi|msp|bat|cmd|ps1|scr|vbs|vbe|js|jse|wsf|wsh|lnk|reg|com|hta|url|iso|img|appx|appxbundle|msix|msixbundle|cpl|dll|jar|pif|application|gadget|website|scf|search-ms|library-ms|sct|xll|iqy|vhdx?)$/i;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const profileId = value => value === 'default' || typeof value === 'string' && UUID.test(value);
const SHA256 = /^[0-9a-f]{64}$/;
const SITE_URL = /^https?:\/\//i;

function text(value, size = 240) {
  return typeof value === 'string' ? value.trim().slice(0, size) : '';
}

function webUrl(input) {
  if (typeof input !== 'string' || input.length > MAX_URL || !SITE_URL.test(input)
      || /[\u0000-\u0020\u007f\\]/.test(input)) return null;
  try {
    const url = new URL(input);
    if (!url.hostname || url.username || url.password || url.href.length > MAX_URL) return null;
    return url;
  } catch {
    return null;
  }
}

function searchUrl(query, engine) {
  const entry = typeof engine === 'string' && Object.hasOwn(SEARCH, engine) ? SEARCH[engine] : SEARCH.duckduckgo;
  return entry[1] + new URLSearchParams({ q: query }).toString().slice(2);
}

function addressIntent(raw, engine, searchOnly = false) {
  const value = text(raw, 2200);
  if (!value) return { kind: 'empty' };
  if (searchOnly) return { kind: 'web', url: searchUrl(value, engine) };
  if (value === 'about:blank') return { kind: 'blank', url: value };
  if (SITE_URL.test(value)) {
    const url = webUrl(value);
    return url ? { kind: 'web', url: url.href } : { kind: 'invalid' };
  }
  const local = /^(?:localhost|[a-z0-9-]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i.test(value);
  const hostLike = /^(?:\[[0-9a-f:]+\]|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+\.?|localhost)(?::\d{1,5})?(?:[/?#]\S*)?$/iu.test(value);
  if (local || hostLike) {
    const url = webUrl((local ? 'http://' : 'https://') + value);
    return url ? { kind: 'web', url: url.href } : { kind: 'invalid' };
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) return { kind: 'blocked' };
  return { kind: 'web', url: searchUrl(value, engine) };
}

function externalUrl(value) {
  if (typeof value !== 'string' || value.length > 1600 || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
  if (/^tel:\+?\d[\d().-]{0,30}$/i.test(value)) return value;
  if (/^mailto:[^?#]*@[^?#]+(?:\?[^#]*)?$/i.test(value) && !/%(?:0a|0d|00)/i.test(value)) return value;
  return null;
}

function bookmarkUrl(value) {
  return webUrl(value)?.href || null;
}

function tabUrl(value) {
  if (value === HOME || value === 'about:blank') return value;
  return bookmarkUrl(value);
}

function titleOf(value) {
  const url = webUrl(value);
  return url ? url.hostname.replace(/^www\./i, '') : value === 'about:blank' ? 'Boş sayfa' : 'Yeni sekme';
}

const RESOURCE_MODES = Object.freeze(['balanced', 'performance', 'memory-saver', 'battery-saver', 'low-end']);

function defaultSettings() {
  return {
    theme: 'dark', search: 'duckduckgo', homepage: '', startup: 'restore', motion: 'system',
    downloadPath: '', askDownload: false, permissionMode: 'ask', adBlock: true, memorySaver: false, resourceMode: '',
    autofillPasswords: true, offerSavePasswords: true,
    style: 'mono', wallpaper: 'plain', appearanceGeneration: 1, toolsVisible: true, city: '', shortcuts: [], programFavorites: []
  };
}

function settingsOf(raw) {
  const defaults = defaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const previousDefault = !raw.appearanceGeneration && raw.style === 'slate' && raw.wallpaper === 'harbor';
  return {
    appearanceGeneration: defaults.appearanceGeneration,
    theme: ['dark', 'light', 'system'].includes(raw.theme) ? raw.theme : defaults.theme,
    search: typeof raw.search === 'string' && Object.hasOwn(SEARCH, raw.search) ? raw.search : defaults.search,
    homepage: bookmarkUrl(raw.homepage) || '',
    startup: ['restore', 'home', 'blank'].includes(raw.startup) ? raw.startup : defaults.startup,
    motion: ['system', 'reduced'].includes(raw.motion) ? raw.motion : defaults.motion,
    downloadPath: text(raw.downloadPath, 1200),
    askDownload: typeof raw.askDownload === 'boolean' ? raw.askDownload : defaults.askDownload,
    permissionMode: ['ask', 'block'].includes(raw.permissionMode) ? raw.permissionMode : defaults.permissionMode,
    adBlock: typeof raw.adBlock === 'boolean' ? raw.adBlock : defaults.adBlock,
    memorySaver: raw.memorySaver === true,
    resourceMode: RESOURCE_MODES.includes(raw.resourceMode) ? raw.resourceMode : defaults.resourceMode,
    autofillPasswords: raw.autofillPasswords !== false,
    offerSavePasswords: raw.offerSavePasswords !== false,
    style: !previousDefault && typeof raw.style === 'string' && Object.hasOwn(STYLES, raw.style) ? raw.style : defaults.style,
    wallpaper: !previousDefault && typeof raw.wallpaper === 'string' && Object.hasOwn(WALLPAPERS, raw.wallpaper) ? raw.wallpaper : defaults.wallpaper,
    city: text(raw.city, 48),
    shortcuts: Array.isArray(raw.shortcuts) ? raw.shortcuts.slice(0, 8)
      .map(item => ({ title: text(item?.title, 45), url: bookmarkUrl(item?.url) }))
      .filter(item => item.title && item.url) : [],
    toolsVisible: raw.toolsVisible !== false,
    programFavorites: Array.isArray(raw.programFavorites) ? PROGRAMS.map(program => program.id)
      .filter(id => raw.programFavorites.includes(id)) : defaults.programFavorites
  };
}

function newState() {
  return { settings: defaultSettings(), tabs: [], selected: 0, recent: [], bookmarks: [], folders: [], history: [],
    downloads: [], permissions: [], extensions: [], pins: [], tasks: [], bookmarkIcons: [], welcomed: false };
}

function limit(value, size) {
  return Array.isArray(value) ? value.slice(0, size) : [];
}

function time(value) {
  return Number.isFinite(value) && value > 0 && value <= 8640000000000000 ? value : 0;
}

function tabOf(saved) {
  const url = tabUrl(saved?.url);
  if (!url) return null;
  return { url, title: text(saved.title) || titleOf(url), pinned: saved.pinned === true };
}

function bookmarkMetadata(item) {
  return {
    ...(Number.isSafeInteger(item.order) && item.order >= 0 && { order: item.order }),
    ...(typeof item.source === 'string' && /^(?:firefox|opera):[a-f\d]{24}:[\w-]{1,40}$/.test(item.source) && { source: item.source })
  };
}

function bookmarkOrder(a, b) {
  return (a.order ?? -1) - (b.order ?? -1);
}

function bookmarkChildren(state, parent = '') {
  const links = state.bookmarks.filter(item => item.folder === parent)
    .map(item => ({ ...item, kind: 'link' }));
  const folders = state.folders.filter(item => (item.parent || '') === parent)
    .map(item => ({ ...item, kind: 'folder', title: item.name }));
  return [...links, ...folders].sort(bookmarkOrder);
}

function stateOf(raw) {
  if (!raw || typeof raw !== 'object') return newState();
  const tabs = limit(raw.tabs, MAX_TABS).map(tabOf).filter(Boolean);
  const folders = limit(raw.folders, MAX_BOOKMARK_FOLDERS)
    .filter(folder => text(folder?.id, 60) && text(folder.name, 100))
    .map(folder => ({
      id: text(folder.id, 60), name: text(folder.name, 100),
      ...(text(folder.parent, 60) && { parent: text(folder.parent, 60) }),
      ...bookmarkMetadata(folder)
    }));
  const folderById = new Map(folders.map(folder => [folder.id, folder]));
  const reached = new Set();
  for (const folder of folders) {
    const chain = new Set();
    let current = folder;
    while (current?.parent && !reached.has(current.id)) {
      chain.add(current.id);
      if (!folderById.has(current.parent) || chain.has(current.parent)) delete current.parent;
      current = folderById.get(current.parent);
    }
    for (const id of chain) reached.add(id);
  }
  const bookmarks = limit(raw.bookmarks, MAX_BOOKMARKS).map(item => {
    const url = bookmarkUrl(item?.url);
    if (!url) return null;
    return { id: text(item.id, 60) || randomUUID(), url, title: text(item.title) || titleOf(url),
      folder: folderById.has(item.folder) ? item.folder : '', addedAt: time(item.addedAt), ...bookmarkMetadata(item) };
  }).filter(Boolean);
  const origins = new Set(bookmarks.map(item => new URL(item.url).origin));
  const bookmarkIcons = limit(raw.bookmarkIcons, MAX_BOOKMARK_ICONS)
    .filter(item => origins.has(item?.origin) && typeof item.icon === 'string' && item.icon.length <= 66000 &&
      /^data:image\/(?:png|x-icon|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(item.icon));
  const history = limit(raw.history, MAX_HISTORY).map(item => {
    const url = bookmarkUrl(item?.url);
    if (!url || !time(item.at)) return null;
    return { id: text(item.id, 60) || randomUUID(), url, title: text(item.title) || titleOf(url), at: time(item.at) };
  }).filter(Boolean);
  const downloads = limit(raw.downloads, MAX_DOWNLOADS).filter(item => text(item?.name) && time(item.at)).map(item => ({
    id: text(item.id, 60) || randomUUID(), name: text(item.name), path: text(item.path, 1600),
    url: bookmarkUrl(item.url) || '', at: time(item.at), received: Math.max(0, Number(item.received) || 0),
    total: Math.max(0, Number(item.total) || 0),
    status: ['completed', 'cancelled', 'interrupted'].includes(item.status) ? item.status : 'interrupted'
  }));
  const permissions = limit(raw.permissions, 800).filter(rule => {
    const url = webUrl(rule?.origin);
    return url?.origin === rule?.origin && Object.hasOwn(PERMISSIONS, rule.kind)
      && ['allow', 'block'].includes(rule.decision);
  }).map(({ origin, kind, decision }) => ({ origin, kind, decision }));
  const extensionEntries = limit(raw.extensions, MAX_EXTENSIONS).filter(item => typeof item?.id === 'string' && UUID.test(item.id)
    && text(item.name, 120) && typeof item.signature === 'string' && SHA256.test(item.signature)
    && (!item.key || typeof item.key === 'string' && SHA256.test(item.key)));
  const extensions = [...new Map(extensionEntries.map(item => [item.id, {
    id: item.id, name: text(item.name, 120), version: text(item.version, 35), signature: item.signature,
    key: item.key || '', enabled: item.enabled === true
  }])).values()];
  return {
    settings: settingsOf(raw.settings),
    tabs, selected: Math.min(Math.max(0, Math.trunc(Number(raw.selected) || 0)), Math.max(0, tabs.length - 1)),
    recent: limit(raw.recent, MAX_RECENT).map(tabOf).filter(Boolean),
    bookmarks, bookmarkIcons, folders, history, downloads, permissions, extensions, welcomed: raw.welcomed === true,
    pins: limit(raw.pins, 16).map(item => ({ url: siteShortcut(item?.url), title: text(item?.title, 62),
      icon: typeof item?.icon === 'string' && item.icon.length <= 66000 &&
        /^data:image\/(?:png|x-icon|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(item.icon) ? item.icon : '' }))
      .filter(item => item.url).map(item => ({ ...item, title: item.title || titleOf(item.url) })),
    tasks: limit(raw.tasks, 35).filter(item => typeof item?.id === 'string' && UUID.test(item.id) && text(item.label, 100))
      .map(item => ({ id: item.id, label: text(item.label, 100), done: item.done === true }))
  };
}

function siteShortcut(input) {
  const url = webUrl(input);
  if (!url) return null;
  url.search = '';
  url.hash = '';
  return url.href;
}

function frequentSites(history) {
  const hosts = new Map();
  const key = url => url.hostname.replace(/^www\./, '');
  for (const item of history) {
    const url = webUrl(item.url);
    if (!url) continue;
    const host = key(url);
    const existing = hosts.get(host);
    if (existing) {
      existing.count++;
      existing.at = Math.max(existing.at, item.at);
    } else {
      hosts.set(host, { title: host, url: url.origin + '/', count: 1, at: item.at });
    }
  }
  const ordered = [...hosts.values()].sort((a, b) => b.count - a.count || b.at - a.at);
  return (ordered.length ? ordered : QUICK_LINKS).slice(0, 8);
}

function profileIndexOf(raw) {
  const profiles = limit(raw?.profiles, 30).filter(profile => profileId(profile?.id) && text(profile.name, 45))
    .map(profile => ({ id: profile.id, name: text(profile.name, 45) }));
  const unique = [...new Map(profiles.map(profile => [profile.id, profile])).values()];
  if (!unique.length) unique.push({ id: 'default', name: 'Kişisel' });
  const activeIds = new Set(unique.map(profile => profile.id));
  return {
    active: activeIds.has(raw?.active) ? raw.active : unique[0].id,
    profiles: unique,
    retired: [...new Set(limit(raw?.retired, 60).filter(id => profileId(id) && !activeIds.has(id)))],
    ...(Array.isArray(raw?.erased) && { erased: [...new Set(raw.erased.filter(id => profileId(id) && !activeIds.has(id)))] })
  };
}

function blockedAd(input) {
  const host = webUrl(input)?.hostname;
  return Boolean(host && BLOCKED_AD_HOSTS.some(domain => host === domain || host.endsWith('.' + domain)));
}

function downloadName(value) {
  const cleaned = text(value, 180).replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(/^\.+|[ .]+$/g, '');
  return /^(?:con|prn|aux|nul|com[¹²³1-9]|lpt[¹²³1-9])(?:\.|$)/i.test(cleaned)
    ? '_' + cleaned : cleaned || 'indirilen-dosya';
}

function availableDownloadPath(directory, filename, isTaken) {
  const safe = downloadName(basename(filename.replace(/\\/g, '/')));
  const { name, ext } = parsePath(safe);
  const first = join(directory, safe);
  if (!isTaken(first)) return first;
  for (let index = 2; index < 999; index++) {
    const proposed = join(directory, name + ' (' + index + ')' + ext);
    if (!isTaken(proposed)) return proposed;
  }
  return join(directory, name + '-' + randomUUID().slice(0, 8) + ext);
}

function dateRange(filter, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (filter === 'today') return +start;
  if (filter === 'week') { start.setDate(start.getDate() - 6); return +start; }
  if (filter === 'month') { start.setDate(start.getDate() - 29); return +start; }
  if (filter === 'hour') return +now - 3600000;
  return 0;
}

function normalizeSearch(value) {
  return text(value, MAX_URL).normalize('NFKC').toLowerCase().replace(/ı/g, 'i').replace(/i\u0307/g, 'i');
}

function matcher(query) {
  const words = normalizeSearch(query).split(/\s+/u).filter(Boolean);
  if (!words.length) return () => true;
  return (...values) => {
    const haystack = values.map(normalizeSearch);
    return words.every(word => haystack.some(value => value.includes(word)));
  };
}

module.exports = {
  HOME, MAX_TABS, MAX_HISTORY, MAX_BOOKMARKS, MAX_DOWNLOADS, MAX_RECENT, MAX_EXTENSIONS, UUID, SEARCH, QUICK_LINKS, PERMISSIONS, RISKY_FILE,
  text, webUrl, searchUrl, addressIntent, externalUrl, bookmarkUrl, tabUrl, titleOf, settingsOf, newState, stateOf,
  profileIndexOf, blockedAd, downloadName, availableDownloadPath, dateRange, matcher, normalizeSearch, RESOURCE_MODES,
  STYLES, WALLPAPERS, NATURE_PHOTOS, PROGRAMS, siteShortcut, frequentSites, MAX_BOOKMARK_ICONS, MAX_BOOKMARK_FOLDERS, bookmarkOrder, bookmarkChildren
};
