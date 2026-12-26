'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');
const { readFileSync } = require('node:fs');

const chromeFile = path.join(__dirname, '../src/ui/chrome.js');
const dashboardFile = path.join(__dirname, '../src/ui/dashboard.js');
const source = readFileSync(chromeFile, 'utf8');
const tabsBody = text => text.slice(text.indexOf('function renderTabs('), text.indexOf('function renderQuickLinks('));

function runTabWorkload(text) {
  let writes = 0, placements = 0, reads = 0;
  const children = [];
  function element() {
    const tokens = new Set();
    return {
      dataset: {},
      classList: {
        toggle(key, on) { writes++; if (on) tokens.add(key); else tokens.delete(key); },
        contains(key) { return tokens.has(key); },
        remove(key) { tokens.delete(key); }
      },
      setAttribute() { writes++; },
      set tabIndex(value) { writes++; },
      set title(value) { writes++; },
      set textContent(value) { writes++; },
      contains() { return false; },
      remove() { children.splice(children.indexOf(this), 1); },
      replaceChildren() { writes++; }
    };
  }
  const context = {
    orderedTabs: [], stripMotion: null, tabs: new Map(), document: {},
    els: {
      tabs: {
        get children() { reads++; return children; },
        insertBefore(tab, anchor) {
          placements++;
          const current = children.indexOf(tab);
          if (current !== -1) children.splice(current, 1);
          children.splice(anchor === null ? children.length : children.indexOf(anchor), 0, tab);
        }
      }
    },
    reducedMotion: () => true,
    newTabNode: () => ({
      element: element(), go: element(), close: element(), title: element(), icon: element(), status: element(),
      favicon: '', visual: ''
    }),
    node: element, makeIcon: element,
    setIcon(status, name) { status.dataset.currentIcon = name; writes++; }, revealTab() {}
  };
  vm.createContext(context);
  vm.runInContext(tabsBody(text), context);
  const tabs = Array.from({ length: 100 }, (_, i) => ({
    id: String(i), title: 'Tab ' + i, pinned: i < 2, active: i === 4, favicon: '', loading: false
  }));
  context.renderTabs(tabs, false);
  assert.equal(children.length, 100);
  const measure = action => {
    writes = placements = reads = 0;
    action();
    return { writes, placements, reads };
  };
  const unchanged = measure(() => {
    for (let i = 0; i < 120; i++) context.renderTabs(tabs.map(item => ({ ...item })), false);
  });
  const title = measure(() => {
    tabs[4] = { ...tabs[4], title: 'New title' };
    context.renderTabs(tabs, false);
  });
  const switched = measure(() => {
    tabs[4] = { ...tabs[4], active: false };
    tabs[5] = { ...tabs[5], active: true };
    context.renderTabs(tabs, true);
  });
  const reordered = measure(() => context.renderTabs([tabs[1], tabs[0], ...tabs.slice(2)], false));
  assert.deepEqual(children.slice(0, 3), [
    context.tabs.get('1').element, context.tabs.get('0').element, context.tabs.get('2').element
  ]);
  return { unchanged, title, switched, reordered };
}

test('100 tabs: unchanged state does not rewrite nodes; title, selection, and order update independently', () => {
  const current = runTabWorkload(source);
  assert.deepEqual(current.unchanged, { writes: 0, placements: 0, reads: 0 });
  assert.deepEqual(current.title, { writes: 4, placements: 0, reads: 0 });
  assert.deepEqual(current.switched, { writes: 8, placements: 0, reads: 0 });
  assert.equal(current.reordered.placements, 1);
  if (process.env.ARYEL_RENDER_BASELINE) {
    const before = runTabWorkload(readFileSync(process.env.ARYEL_RENDER_BASELINE, 'utf8'));
    console.log('Renderer DOM API counts (same isolated workload, not elapsed time):', JSON.stringify({ before, after: current }));
  }
});

test('dashboard schedules local clock only at minute boundaries when idle and stops when hidden', () => {
  const dashboard = readFileSync(dashboardFile, 'utf8');
  const code = dashboard.slice(dashboard.indexOf('function refreshDashboardWake('), dashboard.indexOf('function tickDashboard('));
  let ticks = 0, waits = [], clears = 0;
  const scope = {
    dashboardWake: undefined, dashboardToolsVisible: true, document: { hidden: false },
    dashboardTimer: { end: 0 }, Date: { now: () => 63300 },
    clearTimeout() { clears++; }, tickDashboard() { ticks++; },
    setTimeout(_handler, delay) { waits.push(delay); return waits.length; }
  };
  vm.createContext(scope);
  vm.runInContext(code, scope);
  scope.refreshDashboardWake();
  assert.deepEqual(waits, [56710]);
  scope.dashboardTimer.end = 89300;
  scope.refreshDashboardWake();
  assert.deepEqual(waits, [56710, 500]);
  scope.document.hidden = true;
  scope.refreshDashboardWake();
  assert.equal(scope.dashboardWake, undefined);
  assert.deepEqual(waits, [56710, 500]);
  assert.equal(ticks, 2);
  assert.equal(clears, 3);
  scope.document.hidden = false;
  scope.dashboardToolsVisible = false;
  scope.refreshDashboardWake();
  assert.equal(ticks, 2);
});
