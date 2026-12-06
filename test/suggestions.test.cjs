'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { findSuggestions } = require('../src/suggestions.cjs');
const { settingsOf } = require('../src/core.cjs');

test('suggestions preserve result priority, Turkish matching, duplicate rules and live record edits', async () => {
  const tab = { id: 't', title: 'İstanbul KÜLTÜR', url: 'https://example.test/t' };
  const second = { id: 'b', title: 'Işık kültür', url: 'https://example.test/b' };
  const groups = [['tab', [tab]], ['bookmark', [second]], ['history', [second]]];
  assert.deepEqual((await findSuggestions('Kültür', groups)).map(x => x.kind), ['tab', 'bookmark']);
  assert.equal((await findSuggestions('istanbul kültür', groups))[0].id, 't');
  assert.equal((await findSuggestions('işik', groups))[0].id, 'b');
  tab.title = 'Boğaz';
  assert.deepEqual((await findSuggestions('istanbul', groups)), []);
  assert.equal((await findSuggestions('boğaz example.test', groups))[0].id, 't');
});

test('stale address searches yield and stop before scanning the entire history', async () => {
  let scanned = 0;
  let active = true;
  const large = Array.from({ length: 4096 }, (_, index) => ({
    get url() { scanned++; return 'https://example.test/' + index; }, title: 'History ' + index
  }));
  const result = await findSuggestions('missing', [['history', large]], {
    active: () => active,
    yieldCpu: async () => { active = false; }
  });
  assert.deepEqual(result, []);
  assert.ok(scanned < 4096, 'stale request still scanned all records');
});

test('new modes are additive and existing memory-saving settings are retained', () => {
  assert.equal(settingsOf({ memorySaver: true }).resourceMode, '');
  assert.equal(settingsOf({ memorySaver: true }).memorySaver, true);
  assert.equal(settingsOf({ resourceMode: 'battery-saver' }).resourceMode, 'battery-saver');
  assert.equal(settingsOf({ resourceMode: '__proto__' }).resourceMode, '');
});
