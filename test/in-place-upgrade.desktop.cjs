'use strict';

// Used by the Windows workflow before/after the real installers and browser launches.
// No debugger is attached to the distributable executables.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const [mode, profileDir] = process.argv.slice(2);
const urls = ['https://example.test/aryel-windows-upgrade', 'https://example.test/aryel-history'];
const title = 'Aryel Windows upgrade fixture';

(async () => {
  assert.equal(process.platform, 'win32');
  assert.ok(['seed', 'verify'].includes(mode) && path.isAbsolute(profileDir));
  const directory = path.join(profileDir, 'Aryel', 'profiles', 'default');
  const file = path.join(directory, 'browser.json');
  if (mode === 'seed') {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(file, JSON.stringify({
      settings: { theme: 'light', search: 'bing' },
      welcomed: true,
      bookmarks: [{ id: 'upgrade-fixture', url: urls[0], title, folder: '', addedAt: 1700000000000 }],
      history: [{ url: urls[1], title: 'Aryel upgrade history fixture', visitedAt: 1700000000000, visits: 1 }]
    }), { flag: 'wx' });
  }
  const snapshot = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.ok(snapshot.bookmarks.some(item => item.url === urls[0] && item.title === title));
  assert.equal(snapshot.settings.theme, 'light');
  assert.equal(snapshot.settings.search, 'bing');
  console.log('PASS ' + (mode === 'seed' ? 'created a disposable bookmarked profile' : 'bookmark and selected settings remain in the same profile after application launch'));
})().catch(error => { console.error(error); process.exitCode = 1; });
