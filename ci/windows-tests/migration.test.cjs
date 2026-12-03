'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { newState, stateOf, bookmarkChildren, frequentSites, siteShortcut } = require('../src/core.cjs');
const { readBrowserProfile, mergeBrowserData, csvCredentials, discoverFirefox, discoverOpera } = require('../src/migration.cjs');
const { extractExtension } = require('../src/extension-archive.cjs');

async function folder(t, cleanup = []) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-profile-test-'));
  t.after(async () => {
    try { for (const close of cleanup) await close(); }
    finally { await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
  });
  return directory;
}

const selected = { bookmarks: true, history: true, settings: true };
const stamp = Date.now() - 60000;

test('Chrome and Opera migrate compatible preferences, bookmarks and visits without duplicating records', async t => {
  const directory = await folder(t);
  await fs.writeFile(path.join(directory, 'Bookmarks'), JSON.stringify({
    roots: { bookmark_bar: { type: 'folder', name: 'Favorites', children: [
      { type: 'url', name: 'Example', url: 'https://example.test/' }
    ] } }
  }));
  await fs.writeFile(path.join(directory, 'Preferences'), JSON.stringify({
    homepage: 'https://example.test/home',
    default_search_provider_data: { template_url_data: { url: 'https://www.bing.com/search?q={searchTerms}' } }
  }));
  const sqlite = new DatabaseSync(path.join(directory, 'History'));
  sqlite.exec('CREATE TABLE urls(id int,url text,title text); CREATE TABLE visits(url int,visit_time integer);');
  sqlite.prepare('INSERT INTO urls VALUES(1, ?, ?)').run('https://example.test/', 'Example');
  sqlite.prepare('INSERT INTO visits VALUES(1, ?)').run(BigInt(stamp + 11644473600000) * 1000n);
  sqlite.close();
  for (const browser of ['chrome', 'opera']) {
    const data = await readBrowserProfile(directory, browser, selected);
    assert.equal(data.found, 3);
    assert.equal(data.history[0].at, stamp);
    assert.equal(data.bookmarks[0].folder, 'Favorites');
    assert.deepEqual(data.settings, { homepage: 'https://example.test/home', search: 'bing' });
    const state = newState();
    const { bookmarks, history, settings, skipped } = mergeBrowserData(state, data, browser);
    assert.deepEqual({ bookmarks, history, settings, skipped }, { bookmarks: 1, history: 1, settings: 2, skipped: 0 });
    assert.equal(mergeBrowserData(state, data, browser).bookmarks, 0);
    assert.equal(state.history.length, 1);
    if (browser === 'chrome') assert.match(state.folders[0].name, /Favorites/);
    else assert.deepEqual(bookmarkChildren(state).map(item => item.title), ['Example']);
  }
});

test('Opera GX profiles, backup bookmarks, nested copies and live history carry over', async t => {
  const cleanup = [];
  const root = await folder(t, cleanup);
  const gx = path.join(root, 'Opera GX Stable');
  const directory = path.join(gx, 'Profile 1');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(gx, 'Local State'), JSON.stringify({
    profile: { last_used: 'Profile 1', info_cache: { 'Profile 1': { name: 'İş' } } }
  }));
  await fs.writeFile(path.join(directory, 'Bookmarks.bak'), JSON.stringify({ roots: {
    other: { type: 'folder', name: 'Diğer', children: [] },
    bookmark_bar: { type: 'folder', name: 'Toolbar', children: [
      { id: '10', type: 'url', name: 'Toolbar copy', url: 'https://example.test/' },
      { id: '11', type: 'folder', name: 'Folder', children: [
        { id: '12', type: 'url', name: 'Nested copy', url: 'https://example.test/' }
      ] }
    ] }
  } }));
  await fs.writeFile(path.join(directory, 'Preferences'), JSON.stringify({
    session: { restore_on_startup: 1 }, download: { prompt_for_download: true }
  }));
  const sqlite = new DatabaseSync(path.join(directory, 'History'));
  cleanup.push(() => sqlite.close());
  sqlite.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE urls(id int,url text,title text);
    CREATE TABLE visits(url int,visit_time integer);
    INSERT INTO urls VALUES(1, 'https://example.test/', 'Opera');
    WITH RECURSIVE records(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM records WHERE n < 3600)
    INSERT INTO visits SELECT 1, ${BigInt(stamp + 11644473600000) * 1000n} - n * 1000 FROM records;`);
  const profiles = await discoverOpera([root]);
  assert.equal(profiles[0].directory, await fs.realpath(directory));
  assert.equal(profiles[0].name, 'Opera GX Stable · İş');
  assert.equal(profiles[0].primary, true);
  const data = await readBrowserProfile(directory, 'opera', selected);
  assert.deepEqual(data.unavailable, []);
  assert.equal(data.backup, true);
  assert.equal(data.history.length, 3600);
  assert.deepEqual(data.settings, { startup: 'restore', askDownload: true });
  const state = newState();
  const result = mergeBrowserData(state, data, 'opera');
  assert.equal(result.bookmarks, 2);
  assert.equal(result.history, 3600);
  const restored = stateOf(state);
  const toolbar = bookmarkChildren(restored);
  assert.deepEqual(toolbar.map(item => item.title), ['Toolbar copy', 'Folder', 'Diğer']);
  assert.equal(bookmarkChildren(restored, toolbar[1].id)[0].title, 'Nested copy');
  assert.equal(mergeBrowserData(restored, data, 'opera').existing, 2);
});

test('Firefox discovers relative, absolute and unlisted profile folders without duplicates', async t => {
  const directory = await folder(t);
  const main = path.join(directory, 'Profiles', 'abc.default-release');
  const absolute = path.join(directory, 'moved-profile');
  const unlisted = path.join(directory, 'Profiles', 'def.work');
  for (const profile of [main, absolute, unlisted]) {
    await fs.mkdir(profile, { recursive: true });
    await fs.writeFile(path.join(profile, 'prefs.js'), '');
  }
  const ini = '[InstallExample]\nDefault=Profiles/abc.default-release\n' +
    '[Profile0]\nName=Kişisel\nIsRelative=1\nPath=Profiles/abc.default-release\n' +
    '[Profile1]\nName=Taşınan\nIsRelative=0\nPath=' + absolute + '\n' +
    '[Profile2]\nName=Silinen\nIsRelative=1\nPath=Profiles/missing\n';
  await fs.writeFile(path.join(directory, 'profiles.ini'), ini);
  const profiles = await discoverFirefox([directory]);
  assert.deepEqual(profiles.map(profile => profile.name), ['Kişisel', 'def.work', 'Taşınan']);
  assert.equal(profiles[0].primary, true);
  assert.equal(new Set(profiles.map(profile => profile.id)).size, 3);
});

test('Firefox places.sqlite and preference data map to matching fields', async t => {
  const directory = await folder(t);
  await fs.writeFile(path.join(directory, 'prefs.js'),
    'user_pref("browser.startup.homepage", "https://example.test/");\n');
  const sqlite = new DatabaseSync(path.join(directory, 'places.sqlite'));
  sqlite.exec('CREATE TABLE moz_places(id int,url text,title text); CREATE TABLE moz_historyvisits(place_id int,visit_date integer); CREATE TABLE moz_bookmarks(id int,type int,fk int,title text,parent int,dateAdded int);');
  sqlite.prepare('INSERT INTO moz_places VALUES(1, ?, ?)').run('https://example.test/', 'Firefox page');
  sqlite.prepare('INSERT INTO moz_historyvisits VALUES(1, ?)').run(BigInt(stamp) * 1000n);
  sqlite.prepare('INSERT INTO moz_bookmarks VALUES(2,2,0,?,0,?), (3,1,1,?,2,?)')
    .run('Okuma', stamp * 1000, 'Yer imi', stamp * 1000);
  sqlite.close();
  const data = await readBrowserProfile(directory, 'firefox', selected);
  assert.equal(data.history[0].at, stamp);
  assert.equal(data.bookmarks[0].folder, 'Okuma');
  assert.deepEqual(data.settings, { homepage: 'https://example.test/' });
});

test('Firefox reads a live WAL, restores toolbar order and nested duplicates, and repairs old imports', async t => {
  const cleanup = [];
  const directory = await folder(t, cleanup);
  const sqlite = new DatabaseSync(path.join(directory, 'places.sqlite'));
  cleanup.push(() => sqlite.close());
  sqlite.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE moz_places(id INTEGER PRIMARY KEY, url TEXT, title TEXT);
    CREATE TABLE moz_historyvisits(place_id INTEGER, visit_date INTEGER);
    CREATE TABLE moz_bookmarks(id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER, title TEXT, parent INTEGER,
      dateAdded INTEGER, position INTEGER, guid TEXT);
    INSERT INTO moz_places VALUES (1, 'https://example.test/', 'Page');
    INSERT INTO moz_bookmarks VALUES (1,2,NULL,'',0,0,0,'root________'),
      (2,2,NULL,'menu',1,0,0,'menu________'), (3,2,NULL,'toolbar',1,0,1,'toolbar_____'),
      (4,2,NULL,'tags',1,0,2,'tags________'), (5,2,NULL,'Work',3,0,1,'folder______'),
      (6,1,1,'Same page',5,0,0,'child_______'), (7,1,1,'Same page',3,0,2,'later_______'),
      (8,1,1,'First',3,0,0,'first_______'), (9,2,NULL,'Empty',5,0,1,'empty_______'),
      (10,1,1,'Tagged link',4,0,0,'tagged______');`);
  sqlite.prepare('INSERT INTO moz_historyvisits VALUES(1, ?)').run(BigInt(stamp) * 1000n);
  sqlite.exec(`WITH RECURSIVE visits(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM visits WHERE n < 4000)
    INSERT INTO moz_historyvisits SELECT 1, ${stamp * 1000} - n * 1000 FROM visits`);
  const favicons = new DatabaseSync(path.join(directory, 'favicons.sqlite'));
  favicons.exec(`CREATE TABLE moz_pages_w_icons(id, page_url);
    CREATE TABLE moz_icons_to_pages(page_id, icon_id);
    CREATE TABLE moz_icons(id, width, data);
    INSERT INTO moz_pages_w_icons VALUES(1, 'https://example.test/');
    INSERT INTO moz_icons_to_pages VALUES(1, 1);`);
  favicons.prepare('INSERT INTO moz_icons VALUES(1, 32, ?)').run(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+28AAAAASUVORK5CYII=', 'base64'));
  favicons.close();
  const data = await readBrowserProfile(directory, 'firefox', { bookmarks: true, history: true });
  assert.equal(data.history.length, 4001);
  assert.equal(data.icons.length, 1);
  const state = newState();
  state.folders.push({ id: 'legacy-folder', name: 'Firefox · Work' });
  state.bookmarks.push({ id: 'legacy-link', folder: 'legacy-folder', url: 'https://example.test/', title: 'Same page' });
  const result = mergeBrowserData(state, data, 'firefox');
  assert.equal(result.bookmarks, 2);
  assert.equal(result.reorganized, 1);
  assert.equal(result.history, 4001);
  const restored = stateOf(state);
  const root = bookmarkChildren(restored);
  assert.deepEqual(root.map(item => item.title), ['First', 'Work', 'Same page', 'Yer İmleri Menüsü']);
  assert.deepEqual(bookmarkChildren(restored, root[1].id).map(item => item.title), ['Same page', 'Empty']);
  assert.equal(restored.bookmarkIcons.length, 1);
  assert.equal(mergeBrowserData(restored, data, 'firefox').existing, 3);
});

test('Firefox compressed backup and open-tab URLs can be recovered independently of Places', async t => {
  const directory = await folder(t);
  const backup = path.join(directory, 'bookmarkbackups');
  await fs.mkdir(backup);
  const literal = value => {
    const data = Buffer.from(JSON.stringify(value));
    const header = Buffer.alloc(13);
    header.write('mozLz40\0');
    header.writeUInt32LE(data.length, 8);
    header[12] = 240;
    const rest = data.length - 15;
    return Buffer.concat([header, Buffer.from([...Array(Math.floor(rest / 255)).fill(255), rest % 255]), data]);
  };
  await fs.writeFile(path.join(backup, 'bookmarks-2026-11-01_1.jsonlz4'), literal({
    root: 'placesRoot', children: [{ root: 'toolbarFolder', children: [
      { guid: 'fixture_____', title: 'Backup link', uri: 'https://example.test/' }
    ] }]
  }));
  await fs.writeFile(path.join(directory, 'sessionstore.jsonlz4'), literal({
    windows: [{ tabs: [{ index: 2, entries: [{ url: 'https://old.test/' }, { url: 'https://open.test/', title: 'Open tab' }] }] }]
  }));
  const data = await readBrowserProfile(directory, 'firefox', { bookmarks: true, history: true, tabs: true });
  assert.deepEqual(data.unavailable, ['history']);
  assert.equal(data.backup, true);
  const state = newState();
  assert.equal(mergeBrowserData(state, data, 'firefox').tabs, 1);
  assert.deepEqual(bookmarkChildren(state).map(item => item.title), ['Backup link', 'Firefox · Açık sekmeler']);
  assert.equal(state.bookmarks[1].url, 'https://open.test/');
  assert.equal(mergeBrowserData(state, data, 'firefox').bookmarks, 0);
});

test('password CSV accepts quoting and bookmarks-derived dashboard shortcuts rank actual domains', () => {
  assert.deepEqual(csvCredentials('"url","username","password"\r\n"https://example.test/","a,b","secret ""quoted"""\r\n'),
    [{ origin: 'https://example.test/', username: 'a,b', password: 'secret "quoted"' }]);
  assert.equal(frequentSites([]).length, 8);
  assert.deepEqual(frequentSites([
    { url: 'https://www.b.example/one', at: 3 }, { url: 'https://a.example/page', at: 4 },
    { url: 'https://b.example/two', at: 2 }
  ]).map(item => item.title), ['b.example', 'a.example']);
  assert.equal(siteShortcut('https://site.example/a?session=test#chapter'), 'https://site.example/a');
});

test('Firefox login export recognizes aliases, preserves form scope and rejects ambiguous headers', () => {
  assert.deepEqual(csvCredentials('Login_URI,Login_Username,Login_Password,httpRealm,formActionOrigin\n' +
    'https://example.test/,foo,password,,https://example.test/\n'),
  [{ origin: 'https://example.test/', username: 'foo', password: 'password', formActionOrigin: 'https://example.test/' }]);
  assert.throws(() => csvCredentials('url,login_uri,username,password\n'), /Conflicting/);
});

test('Firefox-style .xpi reads a nested manifest and regular files', async t => {
  const directory = await folder(t);
  const archive = path.join(directory, 'sample.xpi');
  // A two-entry ZIP fixture (nested manifest.json and index.html); no external zip utility.
  await fs.writeFile(archive, Buffer.from('UEsDBBQAAAAAAIZFg11Dv6ajAgAAAAIAAAAWAAAAdGVzdC1leHQvbWFuaWZlc3QuanNvbnt9UEsDBBQAAAAAAIZFg13oMlsbEwAAABMAAAATAAAAdGVzdC1leHQvaW5kZXguaHRtbDx0aXRsZT5UZXN0PC90aXRsZT5QSwECFAMUAAAAAACGRYNdQ7+mowIAAAACAAAAFgAAAAAAAAAAAAAAgAEAAAAAdGVzdC1leHQvbWFuaWZlc3QuanNvblBLAQIUAxQAAAAAAIZFg13oMlsbEwAAABMAAAATAAAAAAAAAAAAAACAATYAAAB0ZXN0LWV4dC9pbmRleC5odG1sUEsFBgAAAAACAAIAhQAAAHoAAAAAAA==', 'base64'));
  const output = path.join(directory, 'output');
  await fs.mkdir(output);
  const destination = await extractExtension(archive, output);
  assert.equal(await fs.readFile(path.join(destination, 'index.html'), 'utf8'), '<title>Test</title>');
});
