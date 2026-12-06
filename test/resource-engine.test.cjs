'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolvePolicy, protection, selectDiscards, tabStatus, summarizeSample, createSampler, createCoordinator
} = require('../src/resource-engine.cjs');
const minute = 60000, MiB = 1024 ** 2, GiB = 1024 ** 3;
const now = 30 * minute;
const tab = (id, extra = {}) => ({ id, pid: 100 + id, live: true, activeAt: 0,
  idleMs: now, workingSetBytes: 100 * MiB, ...extra });

test('ASRE preserves legacy preferences and adapts only an explicitly chosen balanced profile', () => {
  const low = { totalMemoryBytes: 8 * GiB, freeMemoryBytes: 300 * MiB, onBattery: true };
  assert.equal(resolvePolicy({ memorySaver: false }, low).enabled, false);
  assert.equal(resolvePolicy({ memorySaver: true }, low).mode, 'memory-saver');
  assert.equal(resolvePolicy({ resourceMode: 'unknown' }, low).enabled, false);
  assert.equal(resolvePolicy({ resourceMode: 'performance', memorySaver: true }, low).enabled, false);
  const balanced = resolvePolicy({ resourceMode: 'balanced' }, low);
  assert.equal(balanced.selectedMode, 'balanced');
  assert.equal(balanced.mode, 'low-end');
  assert.equal(balanced.pressure, true);
  assert.equal(resolvePolicy({ resourceMode: 'balanced' }, { ...low, freeMemoryBytes: 4 * GiB }).mode, 'battery-saver');
  assert.equal(resolvePolicy({ resourceMode: 'balanced' }, { ...low, freeMemoryBytes: null, onBattery: null }).pressure, false);
});

test('ASRE excludes live user data, visible, media, capture, and shared renderer tabs from discard candidates', () => {
  const policy = resolvePolicy({ resourceMode: 'memory-saver' });
  const protectedKeys = ['active', 'visible', 'pinned', 'detached', 'popup', 'extension', 'loading', 'media',
    'capture', 'download', 'form', 'interacted', 'shared'];
  const protectedTabs = protectedKeys.map((key, i) => tab(i, { [key]: true, workingSetBytes: 900 * MiB }));
  assert.deepEqual(protectedTabs.map(protection), protectedKeys);
  const candidates = [
    tab(20), tab(21, { workingSetBytes: 650 * MiB, activeAt: now - 7 * minute }),
    tab(22, { workingSetBytes: 700 * MiB, activeAt: now - 3 * minute }),
    tab(23, { workingSetBytes: 800 * MiB, activeAt: now - 5 * minute, pid: 0 }),
    tab(24, { live: false }), tab(25, { workingSetBytes: 50 * MiB })
  ];
  assert.deepEqual(selectDiscards([...protectedTabs, ...candidates], policy, now).map(x => x.id), [21, 20]);
  assert.equal(selectDiscards(candidates, resolvePolicy({ resourceMode: 'performance' }), now).length, 0);
  assert.equal(tabStatus(tab(28, { live: false, suspended: true })), 'suspended');
  assert.equal(tabStatus(tab(29, { loading: true, restoring: true })), 'restoring');
  assert.equal(tabStatus(tab(29, { crashed: true })), 'crashed');
  assert.equal(tabStatus(tab(29, { live: false, restorable: true })), 'discarded');
});

test('ASRE memory accounting uses unique PIDs and CPU comparisons need matching process identities', () => {
  const one = { pid: 5, creationTime: 42, type: 'Tab', cpu: { cumulativeCPUUsage: 3 }, memory: { workingSetSize: 100, privateBytes: 60 } };
  const other = { ...one, pid: 6, creationTime: 100, cpu: { cumulativeCPUUsage: 2 } };
  const first = summarizeSample({ cores: 4, metrics: [one, one, other] }, null, 1000);
  assert.equal(first.cpuPercent, null);
  assert.equal(first.aryelMemoryBytes, 200 * 1024);
  const second = summarizeSample({ cores: 4, metrics: [
    { ...one, cpu: { cumulativeCPUUsage: 5 } }, { ...other, creationTime: 200 }
  ] }, first, 2000);
  assert.equal(second.cpuPercent, 50);
  assert.equal(second.byPid.get(6).cpuPercent, null);
  assert.equal(second.byPid.get(5).privateBytes, 60 * 1024);
});

test('ASRE reuses a sampled snapshot and registers exactly one timer across windows', async () => {
  let time = 2000;
  let reads = 0;
  const sample = createSampler({ read: () => { reads++; return { metrics: [] }; }, now: () => time });
  assert.equal(sample(), sample());
  time += 3999;
  sample();
  assert.equal(reads, 1);
  time += 1;
  sample();
  assert.equal(reads, 2);

  const observations = [];
  let hooks = 0, clears = 0;
  const coordinator = createCoordinator({ run: async values => { observations.push(values); },
    schedule: () => { hooks++; return {}; }, clear: () => clears++ });
  const a = {}, b = {};
  coordinator.set(a, true);
  coordinator.set(b, true);
  coordinator.set(a, true);
  assert.equal(hooks, 1);
  await coordinator.tick();
  coordinator.set(a, false);
  await coordinator.tick();
  coordinator.set(b, false);
  assert.equal(clears, 1);
  await coordinator.tick();
  assert.deepEqual(observations, [[a, b], [b]]);
});
