'use strict';

const minute = 60000;
const mib = 1024 * 1024;
const modes = new Set(['balanced', 'performance', 'memory-saver', 'battery-saver', 'low-end']);
const bounds = Object.freeze({
  balanced: [25, 12, 1], performance: [Infinity, Infinity, 0], 'memory-saver': [15, 6, 2],
  'battery-saver': [18, 9, 2], 'low-end': [12, 5, 2]
});

function resolvePolicy(settings, { totalMemoryBytes = 0, freeMemoryBytes = null, onBattery = null } = {}) {
  const hasChoice = modes.has(settings?.resourceMode);
  const selectedMode = hasChoice ? settings.resourceMode : settings?.memorySaver ? 'memory-saver' : 'balanced';
  const pressure = totalMemoryBytes > 0 && Number.isFinite(freeMemoryBytes) && freeMemoryBytes >= 0 &&
    (freeMemoryBytes / totalMemoryBytes <= 0.12 || freeMemoryBytes <= 512 * mib);
  let mode = selectedMode;
  if (mode === 'balanced' && hasChoice) {
    if (totalMemoryBytes > 0 && totalMemoryBytes <= 8 * 1024 * mib && pressure) mode = 'low-end';
    else if (onBattery === true) mode = 'battery-saver';
  }
  const [normal, urgent, limit] = bounds[mode];
  return { selectedMode, mode, pressure: !!pressure, enabled: (hasChoice || settings?.memorySaver === true) && limit > 0,
    normalIdleMs: normal * minute, urgentIdleMs: urgent * minute, limit };
}

function protection(facts) {
  if (facts.active) return 'active';
  if (facts.visible) return 'visible';
  if (facts.pinned) return 'pinned';
  if (facts.detached) return 'detached';
  if (facts.popup) return 'popup';
  if (facts.extension) return 'extension';
  if (facts.loading) return 'loading';
  if (facts.media) return 'media';
  if (facts.capture) return 'capture';
  if (facts.download) return 'download';
  if (facts.form) return 'form';
  if (facts.interacted) return 'interacted';
  if (facts.shared) return 'shared';
  return null;
}

function selectDiscards(tabs, policy, now) {
  if (!policy.enabled) return [];
  const eligible = [];
  for (const tab of tabs) {
    if (!tab.live || tab.pid <= 0 || protection(tab)) continue;
    const heavy = tab.workingSetBytes >= 600 * mib;
    const idle = now - tab.activeAt;
    if (!Number.isFinite(idle) || idle < (policy.pressure || heavy ? policy.urgentIdleMs : policy.normalIdleMs)) continue;
    eligible.push(tab);
  }
  return eligible.sort((a, b) => Number(b.workingSetBytes || 0) - Number(a.workingSetBytes || 0) || a.activeAt - b.activeAt)
    .slice(0, policy.limit);
}

function tabStatus(tab) {
  if (tab.crashed) return 'crashed';
  if (tab.restoring) return 'restoring';
  if (tab.loading) return 'loading';
  if (tab.active) return 'active';
  if (tab.suspended) return 'suspended';
  if (!tab.live && tab.restorable) return 'discarded';
  if (protection(tab)) return 'protected';
  return tab.idleMs >= 5 * minute ? 'idle' : 'background';
}

const kb = amount => Number.isFinite(amount) && amount >= 0 ? amount * 1024 : null;

function summarizeSample(raw, previous, now) {
  const unique = new Map();
  const counters = new Map();
  const old = previous?.counters || new Map();
  const time = previous && now > previous.sampledAt ? (now - previous.sampledAt) / 1000 : 0;
  const cores = Number.isFinite(raw.cores) ? Math.max(1, raw.cores) : 1;
  for (const process of raw.metrics || []) {
    const { pid, creationTime } = process;
    if (!Number.isInteger(pid) || pid <= 0 || unique.has(pid)) continue;
    const id = pid + ':' + creationTime;
    const cumulative = process.cpu?.cumulativeCPUUsage;
    const before = old.get(id);
    const cpuPercent = time > 0 && Number.isFinite(cumulative) && Number.isFinite(before) && cumulative >= before
      ? Math.min(100, (cumulative - before) * 100 / time / cores) : null;
    if (Number.isFinite(cumulative) && Number.isFinite(creationTime)) counters.set(id, cumulative);
    unique.set(pid, { pid, type: String(process.type || '').slice(0, 40), name: String(process.name || '').slice(0, 100),
      workingSetBytes: kb(process.memory?.workingSetSize), privateBytes: kb(process.memory?.privateBytes), cpuPercent });
  }
  const processes = [...unique.values()];
  const knownCpu = processes.filter(x => x.cpuPercent !== null);
  const knownMemory = processes.filter(x => x.workingSetBytes !== null);
  return { sampledAt: now, counters, processes, byPid: unique, totalMemoryBytes: raw.totalMemoryBytes,
    freeMemoryBytes: raw.freeMemoryBytes, onBattery: raw.onBattery,
    aryelMemoryBytes: knownMemory.length ? knownMemory.reduce((total, x) => total + x.workingSetBytes, 0) : null,
    cpuPercent: knownCpu.length ? Math.min(100, knownCpu.reduce((total, x) => total + x.cpuPercent, 0)) : null };
}

function createSampler({ read, now = Date.now, minimumAge = 4000 }) {
  let last;
  return () => {
    const time = now();
    if (last && time >= last.sampledAt && time - last.sampledAt < minimumAge) return last;
    last = summarizeSample(read(), last, time);
    return last;
  };
}

function createCoordinator({ run, interval = minute, schedule = setInterval, clear = clearInterval }) {
  const registered = new Set();
  let timer = null;
  let running = false;
  const tick = async () => {
    if (running || !registered.size) return;
    running = true;
    try { await run([...registered]); } finally { running = false; }
  };
  return {
    set(member, enabled) {
      if (enabled) registered.add(member);
      else registered.delete(member);
      if (registered.size && timer === null) {
        timer = schedule(() => { void tick().catch(() => {}); }, interval);
        timer?.unref?.();
      } else if (!registered.size && timer !== null) { clear(timer); timer = null; }
    },
    tick
  };
}

module.exports = { resolvePolicy, protection, selectDiscards, tabStatus, summarizeSample, createSampler, createCoordinator };
