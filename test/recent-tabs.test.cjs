'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { RecentTabs, RETENTION_MS } = require('../src/recent-tabs.cjs');
const { MAX_RECENT } = require('../src/core.cjs');

test('stores only web links in memory, capped, newest first and expires', () => {
  let now = 42;
  const recent = new RecentTabs({ clock: () => now });
  for (const url of ['aryel://home', 'file:///foo', 'javascript:alert(1)', 'https://user:pass@example.org/']) {
    assert.equal(recent.remember({ url }), false);
  }
  for (let n = 0; n < MAX_RECENT + 3; n++) recent.remember({ url: 'https://example.org/' + n, title: 'Tab' });
  assert.equal(recent.list().length, MAX_RECENT);
  assert.equal(recent.list()[0].url, 'https://example.org/' + (MAX_RECENT + 2));
  assert.equal(recent.nextExpiry(), now + RETENTION_MS);
  now += RETENTION_MS;
  assert.deepEqual(recent.list(), []);
});

test('reopens exact stable id, not a shifted index, and keeps failed restores', () => {
  const recent = new RecentTabs();
  recent.remember({ url: 'https://example.org/one', pinned: true });
  const { id } = recent.list()[0];
  recent.remember({ url: 'https://example.org/two' });
  assert.equal(recent.reopen(id, () => false), false);
  assert.equal(recent.list().length, 2);
  assert.equal(recent.reopen(id, (url, options) => {
    assert.equal(url, 'https://example.org/one');
    assert.equal(options.pinned, true);
    return true;
  }), true);
  assert.equal(recent.reopen(id, () => assert.fail('stale id reopened another tab')), false);
  assert.equal(recent.reopen(undefined, url => url.endsWith('/two')), true);
});

test('no private retention, no cross-window state, and clear is immediate', () => {
  const recent = new RecentTabs();
  const other = new RecentTabs();
  const incognito = new RecentTabs({ enabled: false });
  recent.remember({ url: 'https://example.org/' });
  assert.deepEqual(other.list(), []);
  assert.equal(incognito.remember({ url: 'https://example.org/' }), false);
  recent.clear();
  assert.equal(recent.nextExpiry(), null);
});
