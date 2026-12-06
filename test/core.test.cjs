'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  HOME, webUrl, addressIntent, externalUrl, newState, stateOf, profileIndexOf, matcher,
  blockedAd, availableDownloadPath, downloadName, dateRange
} = require('../src/core.cjs');
const { JsonStore } = require('../src/store.cjs');
const { importBookmarks, exportBookmarks } = require('../src/bookmarks.cjs');

test('website fix links accept only known repairs on the official HTTPS path', () => {
  const { SITE, fixLink } = require('../src/fixes.cjs');
  assert.equal(fixLink(SITE + '/fixler/uygula/?fix=tam-ekran'), 'tam-ekran');
  assert.equal(fixLink(SITE + '/fixler/uygula/?fix=site-tiklama'), 'site-tiklama');
  assert.equal(fixLink(SITE + '/fixler/uygula/?fix=script'), null);
  assert.equal(fixLink(SITE + '/fixler/uygula/?fix=tam-ekran&fix=site-tiklama'), null);
  assert.equal(fixLink('https://example.org/fixler/uygula/?fix=tam-ekran'), null);
});

test('a Windows site icon keeps the favicon PNG inside a 64px ICO', () => {
  const { siteIconData } = require('../src/windows.cjs');
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAmklEQVR4nO3QQRHAIADAMMABWtCCfylDRh5rFPQ697nf+LGlA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0BqgA7QG6ACtATpAa4AO0B63uAIYNINIEgAAAABJRU5ErkJggg==';
  const icon = siteIconData('data:image/png;base64,' + png);
  assert.equal(icon.readUInt16LE(2), 1);
  assert.equal(icon.readUInt16LE(4), 1);
  assert.equal(icon[6], 64);
  assert.equal(icon[7], 64);
  assert.deepEqual(icon.subarray(icon.readUInt32LE(18)), Buffer.from(png, 'base64'));
  assert.equal(siteIconData('data:image/svg+xml;base64,' + png), null);
  assert.equal(siteIconData('data:image/png;base64,ABCD'), null);
});

test('address field resolves HTTP, HTTPS, IPv6 and configurable search', () => {
  assert.equal(addressIntent(' github.com/openai?q=1 ', 'bing').url, 'https://github.com/openai?q=1');
  assert.equal(addressIntent('localhost:1234/download', 'bing').url, 'http://localhost:1234/download');
  assert.equal(addressIntent('[::1]:4321', 'google').url, 'http://[::1]:4321/');
  assert.equal(addressIntent('https://你好.com/', 'google').url, 'https://xn--6qq79v.com/');
  assert.equal(addressIntent('a b&c', 'duckduckgo').url, 'https://duckduckgo.com/?q=a+b%26c');
  assert.equal(addressIntent('example.org', 'bing', true).url, 'https://www.bing.com/search?q=example.org');
  assert.equal(addressIntent('about:blank', 'bing').kind, 'blank');
  assert.equal(addressIntent('', 'bing').kind, 'empty');
});

test('address and external navigation enforce scheme and credential boundaries', () => {
  for (const value of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'aryel://chrome/index.html',
    'data:text/html,test', '//example.org', 'ms-settings:windowsupdate']) {
    assert.equal(addressIntent(value, 'duckduckgo').kind, 'blocked', value);
  }
  for (const value of ['https://example.org@other.org', 'https://user:password@other.org', 'https://blah\\@host',
    'http://localhost:99999', 'https://']) {
    assert.equal(webUrl(value), null, value);
  }
  assert.equal(externalUrl('mailto:owner@example.org?subject=hello'), 'mailto:owner@example.org?subject=hello');
  assert.equal(externalUrl('tel:+905551234567'), 'tel:+905551234567');
  assert.equal(externalUrl('mailto:owner@example.org?body=%0D%0Aevil'), null);
  assert.equal(externalUrl('file:///x'), null);
});

test('corrupted entries are excluded while valid session and preferences survive', () => {
  const clean = stateOf({
    settings: { theme: 'light', search: '__proto__', homepage: 'javascript:void(0)', startup: 'broken', adBlock: true },
    selected: 999,
    tabs: [{ url: 'file:///a' }, null, { url: HOME, pinned: true }, { url: 'https://example.org', title: 'Example' }],
    folders: [{ id: 'good', name: 'Work' }, {}, null],
    bookmarks: [{ url: 'https://example.org', folder: 'missing' }, { url: 'javascript:void(0)' }],
    history: [null, { url: 'https://example.org', at: -1 }],
    downloads: [{ name: 'example', status: 'progress', at: 1 }]
  });
  assert.equal(clean.settings.theme, 'light');
  assert.equal(clean.settings.search, 'duckduckgo');
  assert.equal(clean.settings.homepage, '');
  assert.equal(clean.settings.adBlock, true);
  assert.equal(clean.selected, 1);
  assert.deepEqual(clean.tabs, [{ url: HOME, title: 'Yeni sekme', pinned: true },
    { url: 'https://example.org/', title: 'Example', pinned: false }]);
  assert.equal(clean.bookmarks.length, 1);
  assert.equal(clean.bookmarks[0].folder, '');
  assert.equal(clean.history.length, 0);
  assert.equal(clean.downloads[0].status, 'interrupted');
});

test('profile IDs cannot resolve outside their storage directory', () => {
  const profile = 'c9942cb2-f68e-41ae-b542-bb8989318c0a';
  const index = profileIndexOf({
    active: '../escape',
    profiles: [{ id: '../escape', name: 'bad' }, { id: profile, name: 'Test' }, { id: profile, name: 'A' }],
    retired: ['../escape', 'default', 'default', profile]
  });
  assert.equal(index.active, profile);
  assert.equal(index.profiles.length, 1);
  assert.deepEqual(index.retired, ['default']);
});

test('Netscape bookmarks export round trips titles, UTF-8, folders and URLs', () => {
  const state = newState();
  const html = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<meta charset="utf-8">', '<DL><p>',
    '<DT><A HREF="https://www.example.org/?a=1&amp;b=2">A &amp; B</A>',
    '<DT><H3>Çalışma</H3>', '<DL><p><DT><A HREF="https://example.net">İstanbul</A>',
    '<DT><A href="javascript:void(0)">Rejected</A></DL><p>',
    '<DT><A HREF="https://example.edu">Son</A></DL>'
  ].join('\n');
  assert.equal(importBookmarks(html, state), 3);
  assert.equal(state.bookmarks[0].title, 'A & B');
  assert.equal(state.bookmarks[0].url, 'https://www.example.org/?a=1&b=2');
  assert.equal(state.folders.length, 1);
  assert.equal(state.folders[0].name, 'Çalışma');
  assert.equal(state.bookmarks[1].folder, state.folders[0].id);
  assert.equal(state.bookmarks[2].folder, '');
  assert.equal(importBookmarks(html, state), 0);
  const other = newState();
  assert.equal(importBookmarks(exportBookmarks(state), other), 3);
  assert.equal(other.bookmarks.find(item => item.title === 'İstanbul').folder, other.folders[0].id);
});

test('download names neutralize reserved Windows paths and avoid collisions', () => {
  assert.equal(downloadName('CON.txt'), '_CON.txt');
  assert.equal(downloadName('COM¹'), '_COM¹');
  assert.equal(downloadName('....'), 'indirilen-dosya');
  assert.equal(downloadName('a?b|c .'), 'a_b_c');
  assert.equal(availableDownloadPath('/downloads', '..\\file.zip', name => /file(?: \(2\))?\.zip$/.test(name)),
    require('node:path').join('/downloads', 'file (3).zip'));
});

test('history search handles Turkish case and date ranges', () => {
  assert.equal(matcher('istanbul kur')('İSTANBUL', 'güncel KUR'), true);
  assert.equal(matcher('izmir')('İstanbul'), false);
  const now = new Date(2026, 10, 21, 15, 35);
  assert.equal(dateRange('today', now), +new Date(2026, 10, 21));
  assert.equal(dateRange('week', now), +new Date(2026, 10, 15));
  assert.equal(dateRange('hour', now), +now - 3600000);
  assert.equal(dateRange('all', now), 0);
});

test('ad rules use domain boundaries', () => {
  assert.equal(blockedAd('https://ad.doubleclick.net/a'), true);
  assert.equal(blockedAd('https://doubleclick.net/a'), true);
  assert.equal(blockedAd('https://notdoubleclick.net/a'), false);
  assert.equal(blockedAd('https://doubleclick.net.example.org/a'), false);
});

test('JSON store flushes atomically, reads the backup and forgets deleted data', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-json-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'browser.json');
  const output = [];
  const store = new JsonStore(file, raw => raw || {}, message => output.push(message));
  assert.deepEqual(await store.read(), {});
  store.schedule({ revision: 1, history: ['old'] });
  await store.flush();
  store.schedule({ revision: 2, history: ['new'] });
  await store.flush();
  await fs.writeFile(file, '{bad file');
  assert.deepEqual(await store.read(), { revision: 1, history: ['old'] });
  assert.equal(output.length, 1);
  store.schedule({ revision: 3, history: [] }, true);
  await store.flush();
  assert.deepEqual(await store.read(), { revision: 3, history: [] });
  assert.equal(await fs.access(file + '.bak').then(() => true, () => false), false);
  assert.deepEqual(await fs.readdir(directory), ['browser.json']);
});
