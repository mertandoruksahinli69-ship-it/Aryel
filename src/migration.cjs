'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { bookmarkUrl, webUrl, MAX_BOOKMARKS, MAX_BOOKMARK_FOLDERS, MAX_BOOKMARK_ICONS, MAX_HISTORY, SEARCH, text, titleOf } = require('./core.cjs');
const { loginColumnIndexes } = require('./firefox-passwords.cjs');

const SOURCES = Object.freeze({ chrome: 'Chrome', firefox: 'Firefox', opera: 'Opera' });
const MAX_SQLITE = 256 * 1024 * 1024;
const SQL = {
  chromiumHistory: 'SELECT u.url,u.title,v.visit_time AS timestamp FROM visits v JOIN urls u ON u.id = v.url ORDER BY v.visit_time DESC LIMIT 3500',
  operaHistory: 'SELECT u.url,u.title,v.visit_time AS timestamp FROM visits v JOIN urls u ON u.id = v.url ' +
    'WHERE u.url LIKE \'http://%\' OR u.url LIKE \'https://%\' ORDER BY v.visit_time DESC LIMIT ' + (MAX_HISTORY + 1),
  firefoxHistory: 'SELECT p.url,p.title,v.visit_date AS timestamp FROM moz_historyvisits v JOIN moz_places p ON p.id = v.place_id ' +
    'WHERE p.url LIKE \'http://%\' OR p.url LIKE \'https://%\' ORDER BY v.visit_date DESC LIMIT ' + (MAX_HISTORY + 1)
};
const FIREFOX_ROOTS = {
  root________: '', toolbar_____: '', menu________: 'Yer İmleri Menüsü',
  unfiled_____: 'Diğer Yer İmleri', mobile______: 'Mobil Yer İmleri'
};

function profileKey(directory) {
  const key = process.platform === 'win32' ? directory.toLowerCase() : directory;
  return createHash('sha256').update(key).digest('hex').slice(0, 24);
}

async function knownFile(directory, name, max) {
  const file = path.join(directory, name);
  const info = await fs.lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!info) return null;
  if (!info.isFile() || info.size > max) throw new Error('Unsupported import file size or type');
  return file;
}

async function readText(directory, name, max) {
  const file = await knownFile(directory, name, max);
  return file ? fs.readFile(file, 'utf8') : null;
}

function firefoxLocations() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const roaming = path.isAbsolute(process.env.APPDATA || '') ? process.env.APPDATA : path.join(home, 'AppData', 'Roaming');
    return [path.join(roaming, 'Mozilla', 'Firefox')];
  }
  if (process.platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Firefox')];
  return [
    path.join(home, '.mozilla', 'firefox'),
    path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox'),
    path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')
  ];
}

function iniSections(raw) {
  const sections = new Map();
  let section;
  for (const rawLine of raw.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('[') && line.endsWith(']')) {
      section = new Map();
      sections.set(line.slice(1, -1), section);
    } else if (line.includes('=') && !/^[#;]/.test(line)) {
      const split = line.indexOf('=');
      section?.set(line.slice(0, split).trim(), line.slice(split + 1).trim());
    }
  }
  return sections;
}

async function discoverFirefox(locations = firefoxLocations()) {
  const profiles = new Map();
  async function add(directory, name, primary) {
    const real = await fs.realpath(directory).catch(() => null);
    if (!real) return;
    const key = process.platform === 'win32' ? real.toLowerCase() : real;
    if (profiles.has(key)) return;
    const profile = await Promise.all(['prefs.js', 'places.sqlite'].map(file =>
      fs.lstat(path.join(real, file)).then(info => info.isFile(), () => false)));
    const backup = await fs.stat(path.join(real, 'bookmarkbackups')).then(info => info.isDirectory(), () => false);
    if (!profile.some(Boolean) && !backup) return;
    profiles.set(key, {
      id: profileKey(real), directory: real, name: text(name, 120) || path.basename(real),
      primary: Boolean(primary), hasPlaces: profile[1]
    });
  }
  const roots = [...locations];
  if (process.platform === 'win32' && locations[0] === firefoxLocations()[0]) {
    const local = path.isAbsolute(process.env.LOCALAPPDATA || '') ? process.env.LOCALAPPDATA : path.join(os.homedir(), 'AppData', 'Local');
    const packages = path.join(local, 'Packages');
    for (const item of await fs.readdir(packages).catch(() => [])) {
      if (/^Mozilla\.Firefox/i.test(item)) roots.push(path.join(packages, item, 'LocalCache', 'Roaming', 'Mozilla', 'Firefox'));
    }
  }
  for (const directory of roots) {
    const sections = iniSections(await readText(directory, 'profiles.ini', 256 * 1024).catch(() => '') || '');
    const installs = iniSections(await readText(directory, 'installs.ini', 256 * 1024).catch(() => '') || '');
    const defaults = [...installs.values(), ...[...sections].filter(([key]) => key.startsWith('Install')).map(([, section]) => section)];
    const installed = new Set(defaults.map(section => section.get('Default')).filter(Boolean).map(value => path.resolve(directory, value)));
    for (const [key, entry] of sections) {
      const value = entry.get('Path');
      if (!/^Profile\d+$/.test(key) || !value) continue;
      const relative = entry.get('IsRelative') !== '0';
      if (!relative && !path.isAbsolute(value)) continue;
      const target = relative ? path.resolve(directory, value) : value;
      await add(target, entry.get('Name'), entry.get('Default') === '1' || installed.has(target));
    }
    for (const target of installed) await add(target, '', true);
    for (const parent of [directory, path.join(directory, 'Profiles')]) {
      const entries = await fs.readdir(parent, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.isDirectory()) await add(path.join(parent, entry.name));
      }
    }
  }
  return [...profiles.values()].sort((a, b) => Number(b.hasPlaces) - Number(a.hasPlaces) ||
    Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

function operaLocations() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const roaming = path.isAbsolute(process.env.APPDATA || '') ? process.env.APPDATA : path.join(home, 'AppData', 'Roaming');
    return [path.join(roaming, 'Opera Software')];
  }
  if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    return ['com.operasoftware.Opera', 'com.operasoftware.OperaGX', 'com.operasoftware.OperaAir',
      'com.operasoftware.OperaBeta', 'com.operasoftware.OperaDeveloper'].map(name => path.join(support, name));
  }
  const config = path.isAbsolute(process.env.XDG_CONFIG_HOME || '') ? process.env.XDG_CONFIG_HOME : path.join(home, '.config');
  return ['opera', 'opera-beta', 'opera-developer', 'opera-gx'].map(name => path.join(config, name))
    .concat(path.join(home, '.var', 'app', 'com.opera.Opera', 'config', 'opera'));
}

async function discoverOpera(locations = operaLocations()) {
  const profiles = new Map();
  async function find(directory, brand) {
    const localState = await readText(directory, 'Local State', 8 * 1024 * 1024)
      .then(raw => raw && JSON.parse(raw)).catch(() => null);
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    const candidates = ['', ...entries.filter(item => item.isDirectory() && /^(Default|Profile [0-9]+)$/i.test(item.name))
      .map(item => item.name)];
    for (const name of candidates) {
      const real = await fs.realpath(path.join(directory, name)).catch(() => null);
      if (!real) continue;
      const id = profileKey(real);
      if (profiles.has(id)) continue;
      const files = await Promise.all(['Bookmarks', 'History', 'Preferences', 'Bookmarks.bak'].map(file =>
        fs.lstat(path.join(real, file)).then(info => info.isFile(), () => false)));
      if (!files.some(Boolean)) continue;
      const label = name && (text(localState?.profile?.info_cache?.[name]?.name, 75) || name);
      const primary = name ? name === localState?.profile?.last_used || !localState?.profile?.last_used && name === 'Default' : files[0] || files[1];
      profiles.set(id, { id, directory: real, name: label ? brand + ' · ' + label : brand,
        primary: Boolean(primary), hasData: files[0] || files[1] || files[3] });
    }
  }
  for (const directory of locations) {
    const label = path.basename(directory);
    await find(directory, label);
    for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (entry.isDirectory() && /^Opera(?:\s|$)/i.test(entry.name)) await find(path.join(directory, entry.name), entry.name);
    }
  }
  return [...profiles.values()].sort((a, b) => Number(b.hasData) - Number(a.hasData) ||
    Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

function fromChromiumBookmarks(raw) {
  const pending = Object.values(raw?.roots || {}).reverse().map(item => [item, '']);
  const bookmarks = [];
  let inspected = 0;
  while (pending.length && bookmarks.length < MAX_BOOKMARKS && inspected++ < 30000) {
    const [item, folder] = pending.pop();
    if (item?.type === 'url') bookmarks.push({ title: item.name, url: item.url, folder });
    if (item?.type === 'folder' && Array.isArray(item.children)) {
      const label = text(item.name, 100) || folder;
      for (let index = Math.min(item.children.length, MAX_BOOKMARKS) - 1; index >= 0; index--) {
        pending.push([item.children[index], label]);
      }
    }
  }
  return bookmarks;
}

function operaBookmarkTree(raw) {
  if (!raw?.roots || typeof raw.roots !== 'object') throw new Error('Invalid Opera bookmarks');
  const roots = Object.entries(raw.roots).filter(([name]) => !['trash', 'recycle_bin'].includes(name))
    .sort(([first], [second]) => Number(second === 'bookmark_bar') - Number(first === 'bookmark_bar'));
  const stack = roots.reverse().map(([root, row]) => ({ row, root, pathKey: root, parent: '', folder: '' }));
  const folders = [];
  const bookmarks = [];
  let order = 0;
  let unsupportedBookmarks = 0;
  while (stack.length) {
    const { row, root, pathKey, parent, folder } = stack.pop();
    if (!row || !['folder', 'url'].includes(row.type)) continue;
    const key = /^[\w-]{1,40}$/.test(row.guid || '') ? row.guid :
      /^\d{1,24}$/.test(row.id || '') ? 'id-' + row.id : createHash('sha256').update(pathKey).digest('hex').slice(0, 32);
    if (row.type === 'url') {
      const url = bookmarkUrl(row.url);
      if (url) bookmarks.push({ url, key, parent, folder, order: order++, title: row.name,
        timestamp: Number(row.date_added) - 11644473600000000 });
      else unsupportedBookmarks++;
      continue;
    }
    const name = text(row.name, 100) || 'Adsız klasör';
    const next = root === 'bookmark_bar' ? parent : key;
    if (next === key) folders.push({ key, parent, name, order: order++ });
    if (Array.isArray(row.children)) {
      for (let i = row.children.length - 1; i >= 0; i--) {
        stack.push({ row: row.children[i], parent: next, folder: name, pathKey: pathKey + '/' + i });
      }
    }
  }
  return { folders, bookmarks, unsupportedBookmarks };
}

async function readOperaHistory(profile) {
  const file = await knownFile(profile, 'History', Number.MAX_SAFE_INTEGER);
  if (!file) return null;
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true, timeout: 2000, allowExtension: false });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return recentHistory(sqliteRows(db, SQL.operaHistory), 11644473600000);
  } finally {
    db.close();
  }
}

async function readDatabase(source, filename, queries) {
  const file = await knownFile(source, filename, MAX_SQLITE);
  if (!file) return {};
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-migration-'));
  try {
    const copy = path.join(scratch, 'profile.sqlite');
    await fs.copyFile(file, copy);
    const wal = await knownFile(source, filename + '-wal', MAX_SQLITE);
    if (wal) await fs.copyFile(wal, copy + '-wal');
    const { DatabaseSync } = require('node:sqlite');
    const database = new DatabaseSync(copy, { readOnly: true, timeout: 500, allowExtension: false });
    try {
      database.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      return Object.fromEntries(queries.map(([key, sql]) => {
        const statement = database.prepare(sql);
        statement.setReadBigInts(true);
        return [key, statement.all()];
      }));
    } finally {
      database.close();
    }
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

function firefoxTree(rows) {
  const byParent = Map.groupBy(rows, row => row.parent);
  const ids = new Set(rows.map(row => row.id));
  const roots = rows.filter(row => !ids.has(row.parent));
  const visited = new Set();
  const folders = [];
  const bookmarks = [];
  let skipped = 0;
  const stack = roots.reverse().map(row => ({ row, parent: '', folder: '' }));
  let order = 0;
  while (stack.length) {
    const { row, parent, folder } = stack.pop();
    if (visited.has(row.id)) continue;
    visited.add(row.id);
    const key = row.guid || String(row.id);
    if (row.type === 1n) {
      const url = bookmarkUrl(row.url);
      if (!url) { skipped++; continue; }
      bookmarks.push({ key, parent, folder, order: order++, url, title: row.title, timestamp: row.timestamp });
      continue;
    }
    if (row.guid === 'tags________') continue;
    const rootName = Object.hasOwn(FIREFOX_ROOTS, row.guid) ? FIREFOX_ROOTS[row.guid] : undefined;
    const name = rootName ?? (text(row.title, 100) || 'Adsız klasör');
    const folderKey = name ? key : parent;
    if (name) folders.push({ key, parent, name, order: order++ });
    const children = byParent.get(row.id) || [];
    for (let index = children.length - 1; index >= 0; index--) {
      stack.push({ row: children[index], parent: folderKey, folder: name || folder });
    }
  }
  return { folders, bookmarks, unsupportedBookmarks: skipped };
}

function sqliteRows(database, sql) {
  const statement = database.prepare(sql);
  statement.setReadBigInts(true);
  return statement.all();
}

async function readFirefoxPlaces(directory, selection) {
  const file = await knownFile(directory, 'places.sqlite', Number.MAX_SAFE_INTEGER);
  if (!file) return null;
  const { DatabaseSync } = require('node:sqlite');
  // Read inside a single consistent SQLite snapshot, including changes in Firefox's WAL.
  const db = new DatabaseSync(file, { readOnly: true, timeout: 2500, allowExtension: false });
  const data = {};
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    if (selection.bookmarks) {
      try {
        const columns = new Set(db.prepare('PRAGMA table_info(moz_bookmarks)').all().map(item => item.name));
        const guid = columns.has('guid') ? 'b.guid' : 'NULL';
        const position = columns.has('position') ? 'b.position, b.id' : 'b.id';
        // Put built-in folders after the direct toolbar entries, preserving order inside each folder.
        const special = columns.has('guid') ? "CASE b.guid WHEN 'toolbar_____' THEN 0 WHEN 'menu________' THEN 1 WHEN 'unfiled_____' THEN 2 WHEN 'mobile______' THEN 3 ELSE 4 END, " : '';
        data.tree = firefoxTree(sqliteRows(db, 'SELECT b.id,b.parent,b.type,b.title,b.dateAdded AS timestamp,' +
          guid + ' AS guid,p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk ' +
          'WHERE b.type IN (1,2) ORDER BY b.parent, ' + special + position));
      } catch {}
    }
    if (selection.history) {
      try { data.history = recentHistory(sqliteRows(db, SQL.firefoxHistory), 0); }
      catch {}
    }
    return data;
  } finally {
    db.close();
  }
}

async function readFirefoxJson(directory, name) {
  const file = await knownFile(directory, name, 64 * 1024 * 1024);
  if (!file) return null;
  const bytes = await fs.readFile(file);
  if (name.endsWith('.json')) return JSON.parse(bytes.toString('utf8'));
  if (bytes.length < 13 || bytes.toString('latin1', 0, 8) !== 'mozLz40\0') throw new Error('Invalid Firefox data');
  const length = bytes.readUInt32LE(8);
  if (!length || length > 64 * 1024 * 1024) throw new Error('Firefox data exceeds size limit');
  const output = Buffer.allocUnsafe(length);
  let input = 12;
  let cursor = 0;
  const extended = initial => {
    let count = initial;
    if (initial === 15) {
      let more;
      do {
        if (input >= bytes.length) throw new Error('Truncated Firefox data');
        more = bytes[input++];
        count += more;
      } while (more === 255);
    }
    return count;
  };
  while (input < bytes.length) {
    const token = bytes[input++];
    const literals = extended(token >> 4);
    if (input + literals > bytes.length || cursor + literals > length) throw new Error('Invalid Firefox data');
    bytes.copy(output, cursor, input, input + literals);
    input += literals;
    cursor += literals;
    if (input === bytes.length) break;
    if (input + 2 > bytes.length) throw new Error('Truncated Firefox data');
    const distance = bytes.readUInt16LE(input);
    input += 2;
    const count = extended(token & 15) + 4;
    if (!distance || distance > cursor || cursor + count > length) throw new Error('Invalid Firefox data');
    const end = cursor + count;
    for (; cursor < end; cursor++) output[cursor] = output[cursor - distance];
  }
  if (cursor !== length) throw new Error('Truncated Firefox data');
  return JSON.parse(output.toString('utf8'));
}

async function firefoxBackup(directory) {
  const backup = path.join(directory, 'bookmarkbackups');
  const entries = await fs.readdir(backup, { withFileTypes: true }).catch(() => []);
  const names = entries.filter(item => item.isFile() && /^bookmarks-\d{4}-\d{2}-\d{2}.*\.json(?:lz4)?$/i.test(item.name))
    .map(item => item.name).sort().reverse();
  const roots = { placesRoot: 'root________', toolbarFolder: 'toolbar_____', bookmarksMenuFolder: 'menu________',
    unfiledBookmarksFolder: 'unfiled_____', mobileFolder: 'mobile______', tagsFolder: 'tags________' };
  for (const name of names) {
    const root = await readFirefoxJson(backup, name).catch(() => null);
    if (!Array.isArray(root?.children)) continue;
    const rows = [];
    const stack = [{ item: root, parent: -1 }];
    while (stack.length) {
      const { item, parent } = stack.pop();
      if (!item || typeof item !== 'object') continue;
      const isFolder = Array.isArray(item.children) || item.type === 'text/x-moz-place-container';
      if (!isFolder && typeof item.uri !== 'string') continue;
      const id = rows.length;
      rows.push({ id, parent, type: isFolder ? 2n : 1n, title: item.title, url: item.uri,
        timestamp: item.dateAdded, guid: Object.hasOwn(roots, item.root) ? roots[item.root] : item.guid || item.id });
      if (Array.isArray(item.children)) {
        for (let index = item.children.length - 1; index >= 0; index--) stack.push({ item: item.children[index], parent: id });
      }
    }
    rows.sort((a, b) => Number(b.guid === 'toolbar_____') - Number(a.guid === 'toolbar_____'));
    return firefoxTree(rows);
  }
  return null;
}

async function firefoxTabs(directory) {
  const candidates = ['sessionstore.jsonlz4', 'sessionstore-backups/recovery.jsonlz4', 'sessionstore-backups/recovery.baklz4', 'sessionstore-backups/previous.jsonlz4'];
  const files = await Promise.all(candidates.map(async name => ({
    name, modified: await fs.stat(path.join(directory, name)).then(info => info.mtimeMs, () => 0)
  })));
  for (const { name, modified } of files.sort((a, b) => b.modified - a.modified)) {
    if (!modified) continue;
    const data = await readFirefoxJson(directory, name).catch(() => null);
    if (!Array.isArray(data?.windows)) continue;
    const tabs = [];
    for (const window of data.windows) {
      if (!Array.isArray(window?.tabs)) continue;
      for (const tab of window.tabs) {
        const entry = tab?.entries?.[(tab.index || 1) - 1];
        const url = bookmarkUrl(entry?.url);
        if (url) tabs.push({ url, title: entry.title });
      }
    }
    return tabs;
  }
  return null;
}

function iconMime(bytes) {
  if (!bytes || bytes.length < 12 || bytes.length > 12000) return '';
  const buffer = Buffer.from(bytes);
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return buffer.length >= 24 && buffer.readUInt32BE(16) <= 512 && buffer.readUInt32BE(20) <= 512 ? 'png' : '';
  }
  if (buffer.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return 'x-icon';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpeg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

async function browserIcons(directory, bookmarks, browser) {
  const firefox = browser === 'firefox';
  const file = await knownFile(directory, firefox ? 'favicons.sqlite' : 'Favicons', Number.MAX_SAFE_INTEGER);
  if (!file) return [];
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true, timeout: 500, allowExtension: false });
  const icons = new Map();
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const urls = new Map();
    for (const item of bookmarks) {
      const origin = webUrl(item.url)?.origin;
      if (origin) urls.set(item.url, origin);
      if (urls.size >= 2000) break;
    }
    const pages = [...urls.keys()];
    for (let offset = 0; offset < pages.length && icons.size < MAX_BOOKMARK_ICONS; offset += 250) {
      const batch = pages.slice(offset, offset + 250).filter(url => !icons.has(urls.get(url)));
      if (!batch.length) continue;
      const table = firefox
        ? 'SELECT p.page_url, i.data FROM moz_pages_w_icons p JOIN moz_icons_to_pages m ON m.page_id = p.id JOIN moz_icons i ON i.id = m.icon_id'
        : 'SELECT p.page_url, i.image_data AS data FROM icon_mapping p JOIN favicon_bitmaps i ON i.icon_id = p.icon_id';
      const lookup = db.prepare(table + ' WHERE p.page_url IN (' + batch.map(() => '?').join(',') + ')' +
        ' AND length(i.' + (firefox ? 'data' : 'image_data') + ') BETWEEN 12 AND 12000 ORDER BY abs(i.width - 32) LIMIT 1200');
      for (const row of lookup.iterate(...batch)) {
        const origin = urls.get(row.page_url);
        if (icons.has(origin)) continue;
        const format = iconMime(row.data);
        if (format) icons.set(origin, 'data:image/' + format + ';base64,' + Buffer.from(row.data).toString('base64'));
        if (icons.size >= MAX_BOOKMARK_ICONS) break;
      }
    }
  } finally { db.close(); }
  return Array.from(icons, ([origin, icon]) => ({ origin, icon }));
}

function recentHistory(rows, offset) {
  const now = Date.now() + 86400000;
  return rows.flatMap(row => {
    const url = bookmarkUrl(row.url);
    const timestamp = typeof row.timestamp === 'bigint' ? Number(row.timestamp / 1000n) : Math.floor(Number(row.timestamp) / 1000);
    const at = timestamp - offset;
    if (!url || !(at > 0 && at < now)) return [];
    return [{ url, title: text(row.title) || titleOf(url), at }];
  });
}

function extractSettings(raw, browser) {
  if (!raw) return {};
  let homepage;
  const settings = {};
  if (browser === 'firefox') {
    const match = raw.match(/^user_pref\("browser\.startup\.homepage",\s*("(?:[^"\\]|\\.)*")\);/m);
    if (match) homepage = bookmarkUrl(JSON.parse(match[1]).split('|')[0]);
    const startup = raw.match(/^user_pref\("browser\.startup\.page",\s*([013])\);/m);
    if (startup) settings.startup = ({ 0: 'blank', 1: 'home', 3: 'restore' })[startup[1]];
    const ask = raw.match(/^user_pref\("browser\.download\.useDownloadDir",\s*(true|false)\);/m);
    if (ask) settings.askDownload = ask[1] === 'false';
    const theme = raw.match(/^user_pref\("layout\.css\.prefers-color-scheme\.content-override",\s*([012])\);/m);
    if (theme) settings.theme = ({ 0: 'dark', 1: 'light', 2: 'system' })[theme[1]];
  } else {
    const preferences = JSON.parse(raw);
    homepage = bookmarkUrl(preferences.homepage);
    const source = preferences.default_search_provider_data?.template_url_data?.url?.replace?.('{searchTerms}', 'aryel');
    if (typeof source === 'string') {
      try {
        const host = new URL(source).hostname;
        const search = Object.entries(SEARCH).find(([, [, engine]]) => new URL(engine).hostname === host)?.[0];
        if (search) settings.search = search;
      } catch {}
    }
    if (browser === 'opera') {
      const startup = preferences.session?.restore_on_startup;
      if (startup === 1) settings.startup = 'restore';
      else if (startup === 5) settings.startup = 'home';
      else if (startup === 4) {
        const page = bookmarkUrl(preferences.session?.startup_urls?.[0]);
        if (page) { settings.startup = 'home'; homepage ||= page; }
      }
      if (typeof preferences.download?.prompt_for_download === 'boolean') settings.askDownload = preferences.download.prompt_for_download;
    }
  }
  return { ...settings, ...(homepage && { homepage }) };
}

function firefoxSearch(config) {
  const value = text(config?.metaData?.defaultEngineId || config?.metaData?.current).toLowerCase();
  if (!value) return '';
  const name = value.replace(/^app-/, '').replace(/@search\.mozilla\.org$/, '');
  if (/^google(?:[-_]\w+)?$/.test(name)) return 'google';
  if (/^bing(?:[-_]\w+)?$/.test(name)) return 'bing';
  if (name === 'ddg' || name === 'duckduckgo') return 'duckduckgo';
  if (name === 'brave' || name === 'brave search') return 'brave';
  if (name === 'wikipedia' || name === 'vikipedi') return 'wikipedia';
  return '';
}

async function readBrowserProfile(directory, browser, selection) {
  if (!Object.hasOwn(SOURCES, browser)) throw new Error('Unsupported browser');
  let profile = directory;
  if (browser === 'chrome' && !(await knownFile(directory, 'Bookmarks', 24 * 1024 * 1024))
      && await fs.lstat(path.join(directory, 'Default')).then(value => value.isDirectory(), () => false)) {
    profile = path.join(directory, 'Default');
  }
  const output = { bookmarks: [], history: [], settings: {}, skipped: 0, found: 0 };
  if (browser !== 'chrome') output.unavailable = [];
  const read = async operation => {
    try {
      const data = await operation();
      if (data != null) {
        output.found++;
        return data;
      }
    } catch {
      output.skipped++;
    }
    return null;
  };
  if (browser === 'firefox' && (selection.bookmarks || selection.history)) {
    const places = await readFirefoxPlaces(profile, selection).catch(() => null);
    if (selection.bookmarks) {
      const tree = places?.tree || await firefoxBackup(profile).catch(() => null);
      if (tree) {
        Object.assign(output, tree, { backup: !places?.tree, found: output.found + 1 });
        output.icons = await browserIcons(profile, output.bookmarks, browser).catch(() => []);
      } else output.unavailable.push('bookmarks');
    }
    if (selection.history) {
      if (places?.history) { output.history = places.history; output.found++; }
      else output.unavailable.push('history');
    }
  } else if (browser === 'opera') {
    if (selection.bookmarks) {
      const load = name => readText(profile, name, 64 * 1024 * 1024).then(value => value && operaBookmarkTree(JSON.parse(value)));
      const primary = await read(() => load('Bookmarks'));
      const tree = primary || await read(() => load('Bookmarks.bak'));
      if (tree) {
        Object.assign(output, tree, { backup: !primary });
        output.icons = await browserIcons(profile, output.bookmarks, browser).catch(() => []);
      } else output.unavailable.push('bookmarks');
    }
    if (selection.history) {
      const history = await read(() => readOperaHistory(profile));
      if (history) output.history = history;
      else output.unavailable.push('history');
    }
  } else if (browser === 'chrome') {
    if (selection.bookmarks) {
      const bookmarks = await read(() => readText(profile, 'Bookmarks', 24 * 1024 * 1024)
        .then(value => value && fromChromiumBookmarks(JSON.parse(value))));
      if (bookmarks) output.bookmarks = bookmarks;
    }
    if (selection.history) {
      const data = await read(async () => {
        const value = await readDatabase(profile, 'History', [['history', SQL.chromiumHistory]]);
        return value.history || null;
      });
      if (data) output.history = recentHistory(data, 11644473600000);
    }
  }
  if (selection.settings) {
    const filename = browser === 'firefox' ? 'prefs.js' : 'Preferences';
    const prefs = await read(() => readText(profile, filename, 12 * 1024 * 1024)
      .then(value => value === null ? null : extractSettings(value, browser)));
    if (prefs) output.settings = prefs;
    const search = browser === 'firefox' && firefoxSearch(await readFirefoxJson(profile, 'search.json.mozlz4').catch(() => null));
    if (search) output.settings.search = search;
    if (!prefs && !search) output.unavailable?.push('settings');
  }
  if (browser === 'firefox' && selection.tabs) {
    const tabs = await firefoxTabs(profile).catch(() => null);
    if (tabs) { output.tabs = tabs; output.found++; }
    else output.unavailable.push('tabs');
  }
  if (output.folders || output.tabs?.length) {
    output.profileKey = profileKey(await fs.realpath(profile));
    output.folders ||= [];
  }
  return output;
}

function mergeBookmarkTree(state, data, result, browser, profileName) {
  const sourceOf = key => browser + ':' + data.profileKey + ':' + key;
  const prefix = SOURCES[browser] + ' · ';
  const knownFolders = new Map(state.folders.filter(item => item.source).map(item => [item.source, item]));
  const knownLinks = new Set(state.bookmarks.map(item => item.source).filter(Boolean));
  const legacyNames = new Map(state.folders.filter(item => !item.source && item.name.startsWith(prefix))
    .map(item => [item.id, item.name.slice(prefix.length)]));
  const legacyLinks = Map.groupBy(state.bookmarks.filter(item => !item.source && legacyNames.has(item.folder)),
    item => legacyNames.get(item.folder) + '\n' + item.url);
  const movedFrom = new Set();
  const ids = new Map();
  const storeFolder = (key, name, parent, order) => {
    const source = sourceOf(key);
    const existing = knownFolders.get(source);
    if (existing) return existing.id;
    if (state.folders.length >= MAX_BOOKMARK_FOLDERS) { result.limited++; return parent; }
    const id = randomUUID();
    state.folders.push({ id, name, ...(parent && { parent }), order, source });
    result.folders++;
    return id;
  };
  const base = profileName && (data.folders.length || data.bookmarks.length || data.tabs?.length)
    ? storeFolder('profile', text(profileName.startsWith(SOURCES[browser]) ? profileName : prefix + profileName, 100), '', Number.MAX_SAFE_INTEGER) : '';
  for (const { key, parent, name, order } of data.folders) {
    ids.set(key, storeFolder(key, name, ids.get(parent) || base, order));
  }
  const tabsFolder = data.tabs?.length ? storeFolder('open-tabs', 'Firefox · Açık sekmeler', base, Number.MAX_SAFE_INTEGER) : null;
  const tabs = [];
  const counts = new Map();
  if (tabsFolder !== null) {
    for (const [order, row] of data.tabs.entries()) {
      const count = counts.get(row.url) || 0;
      counts.set(row.url, count + 1);
      const key = 'tab-' + createHash('sha256').update(row.url + '\n' + count).digest('hex').slice(0, 32);
      tabs.push({ ...row, key, order, tab: true });
    }
  }
  for (const row of [...data.bookmarks, ...tabs]) {
    const source = sourceOf(row.key);
    if (knownLinks.has(source)) { result.existing++; continue; }
    knownLinks.add(source);
    const title = text(row.title) || titleOf(row.url);
    const folder = row.tab ? tabsFolder : ids.get(row.parent) || base;
    const previous = !row.tab && legacyLinks.get(text(row.folder, 70) + '\n' + row.url)
      ?.find(item => !item.source && item.title === title);
    const timestamp = Number(row.timestamp) / 1000;
    const addedAt = timestamp > 0 && timestamp <= Date.now() ? Math.trunc(timestamp) : Date.now();
    if (previous) {
      movedFrom.add(previous.folder);
      Object.assign(previous, { folder, order: row.order, source, addedAt });
      result.reorganized++;
    } else if (state.bookmarks.length < MAX_BOOKMARKS) {
      state.bookmarks.push({ id: randomUUID(), url: row.url, title, folder, order: row.order, source, addedAt });
      if (row.tab) result.tabs++;
      else result.bookmarks++;
    } else result.limited++;
  }
  if (movedFrom.size) {
    const occupied = new Set([...state.bookmarks.map(item => item.folder), ...state.folders.map(item => item.parent)]);
    state.folders = state.folders.filter(item => !movedFrom.has(item.id) || occupied.has(item.id));
  }
  const knownIcons = new Set(state.bookmarkIcons.map(item => item.origin));
  const used = new Set(state.bookmarks.map(item => webUrl(item.url)?.origin));
  for (const item of data.icons || []) {
    if (state.bookmarkIcons.length >= MAX_BOOKMARK_ICONS) break;
    if (used.has(item.origin) && !knownIcons.has(item.origin)) {
      state.bookmarkIcons.push(item);
      result.icons++;
    }
  }
}

function mergeBrowserData(state, data, browser, profileName) {
  const result = { bookmarks: 0, history: 0, settings: Object.keys(data.settings).length, skipped: data.skipped };
  if (browser !== 'chrome') {
    Object.assign(result, { folders: 0, icons: 0, existing: 0, reorganized: 0, limited: 0, tabs: 0,
      backup: Boolean(data.backup), unsupportedBookmarks: data.unsupportedBookmarks || 0, unavailable: data.unavailable || [] });
    if (data.profileKey) mergeBookmarkTree(state, data, result, browser, profileName);
  } else {
    const folders = new Map(state.folders.map(item => [item.name, item.id]));
    const known = new Set(state.bookmarks.map(item => item.url));
    for (const row of data.bookmarks) {
      if (state.bookmarks.length >= MAX_BOOKMARKS) break;
      const url = bookmarkUrl(row.url);
      if (!url || known.has(url)) continue;
      known.add(url);
      const folderName = text(row.folder, 70) || 'Yer imleri';
      const name = SOURCES[browser] + ' · ' + folderName;
      let folder = folders.get(name) || '';
      if (!folder && state.folders.length < MAX_BOOKMARK_FOLDERS) {
        folder = randomUUID();
        state.folders.push({ id: folder, name });
        folders.set(name, folder);
      }
      state.bookmarks.push({ id: randomUUID(), url, title: text(row.title) || titleOf(url), folder, addedAt: Date.now() });
      result.bookmarks++;
    }
  }
  const recent = new Set(state.history.map(item => item.url + '\n' + item.at));
  const added = [];
  for (const row of data.history) {
    const identity = row.url + '\n' + row.at;
    if (recent.has(identity)) continue;
    recent.add(identity);
    added.push({ ...row, id: randomUUID() });
  }
  if (added.length) {
    state.history = [...state.history, ...added].sort((a, b) => b.at - a.at).slice(0, MAX_HISTORY);
    const ids = new Set(added.map(item => item.id));
    result.history = state.history.filter(item => ids.has(item.id)).length;
    if (browser !== 'chrome') result.limited += added.length - result.history + Number(data.history.length > MAX_HISTORY);
  }
  Object.assign(state.settings, data.settings);
  return result;
}

function csvCredentials(value) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index <= value.length; index++) {
    const char = value[index];
    if (quoted && char === '"' && value[index + 1] === '"') { field += '"'; index++; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === ',' || char === '\n' || char === undefined)) {
      row.push(field);
      field = '';
      if (char !== ',') {
        if (!rows.length || row.some(Boolean)) rows.push(row);
        if (rows.length > 20001) throw new Error('Too many CSV login rows');
        row = [];
      }
    } else if (char !== '\r' || quoted) field += char || '';
  }
  if (quoted) throw new Error('Invalid CSV quoting');
  const columns = loginColumnIndexes(rows.shift() || []);
  const column = (row, name) => row[columns.get(name)] || '';
  return rows.filter(row => row.some(Boolean)).map(row => {
    const httpRealm = column(row, 'httpRealm');
    const formActionOrigin = column(row, 'formActionOrigin');
    return {
      origin: column(row, 'origin'), username: column(row, 'username'), password: column(row, 'password'),
      ...(httpRealm && { httpRealm }), ...(formActionOrigin && { formActionOrigin })
    };
  });
}

module.exports = { SOURCES, readBrowserProfile, mergeBrowserData, csvCredentials, recentHistory, discoverFirefox, discoverOpera };
