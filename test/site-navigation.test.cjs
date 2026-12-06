'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const { CHATGPT, HOME_NAVIGATION } = require('../src/site-navigation.cjs');

function fixture({ origin = CHATGPT, transition = null, visible = true, dialog = null,
  topLevel = true, focused = true, base = null, noNavigationApi = false } = {}) {
  const handlers = new Map();
  const tasks = new Map();
  let n = 0;
  const assigned = [];
  const location = { origin, href: origin + '/c/fixture', assign: url => assigned.push(url) };
  const window = { addEventListener: (type, fn) => handlers.set(type, fn) };
  window.top = topLevel ? window : {};
  if (!noNavigationApi) window.navigation = { transition };
  const document = {
    visibilityState: visible ? 'visible' : 'hidden',
    querySelector: selector => selector === 'base[target]' && base ? { target: base } : null,
    querySelectorAll: () => dialog ? [dialog] : [],
    hasFocus: () => focused
  };
  class Control {
    constructor(attributes = {}, options = {}) {
      this.attributes = attributes;
      this.href = options.href || origin + '/';
      this.nav = options.nav !== false;
    }
    hasAttribute(key) { return Object.hasOwn(this.attributes, key); }
    getAttribute(key) { return this.attributes[key] ?? null; }
    closest(selector) { return !selector.includes('[inert]') && this.nav ? {} : null; }
  }
  class Anchor extends Control {
    matches() { return ['ChatGPT logo', 'Home'].includes(this.attributes['aria-label']); }
  }
  class Button extends Control {
    matches(selector) { return selector.includes('builtin:home') && this.attributes['data-sidebar-destination'] === 'builtin:home'; }
  }
  vm.runInNewContext(HOME_NAVIGATION, {
    window, location, document, HTMLAnchorElement: Anchor, HTMLButtonElement: Button,
    setTimeout: fn => { tasks.set(++n, fn); return n; },
    clearTimeout: id => tasks.delete(id)
  });
  const click = (node, options = {}) => handlers.get('click')?.({
    isTrusted: true, button: 0, defaultPrevented: true, composedPath: () => [node], ...options
  });
  const run = () => { for (const cb of tasks.values()) cb(); tasks.clear(); };
  return { click, run, assigned, location, Anchor, Button };
}
test('stalled ChatGPT Home recovery works without the optional Navigation API', () => {
  const p = fixture({ noNavigationApi: true });
  p.click(new p.Anchor({ 'aria-label': 'ChatGPT logo' }));
  p.run();
  assert.deepEqual(p.assigned, [CHATGPT + '/']);
});
test('ChatGPT toggles, modified clicks and synthetic clicks never turn into a full-page navigation', () => {
  const p = fixture();
  p.click({ name: 'Toggle sidebar', ariaControls: 'sidebar', 'data-slate-sidebar-toggle': '' });
  p.run();
  p.click(new p.Anchor({ 'aria-expanded': 'false' }));
  p.run();
  p.click(new p.Anchor({ 'aria-haspopup': 'menu' }));
  p.run();
  p.click(new p.Anchor(), { isTrusted: false });
  p.run();
  p.click(new p.Anchor(), { ctrlKey: true });
  p.run();
  p.click(new p.Anchor({ target: '_blank' }));
  p.run();
  assert.deepEqual(p.assigned, []);
});

test('only a trusted stalled ChatGPT rail Home button can navigate without a canceled link', () => {
  const p = fixture();
  const home = new p.Button({ 'data-sidebar-destination': 'builtin:home', 'aria-expanded': 'false' });
  const click = node => p.click(node, { defaultPrevented: false });
  click(new p.Button({ 'data-sidebar-destination': 'builtin:images' }));
  p.run();
  click(home);
  home.attributes['aria-expanded'] = 'true';
  p.run();
  assert.deepEqual(p.assigned, []);
  click(home);
  p.run();
  assert.deepEqual(p.assigned, [CHATGPT + '/']);
});
test('the fallback stays on the requesting main origin and yields to existing routing and dialogs', () => {
  for (const settings of [
    { topLevel: false }, { origin: 'https://example.test' }, { focused: false }, { visible: false },
    { transition: {} }, { dialog: { checkVisibility: () => true } },
    { dialog: { getClientRects: () => [{}] } }, { base: '_blank' }
  ]) {
    const p = fixture(settings);
    p.click(new p.Anchor());
    p.run();
    assert.deepEqual(p.assigned, [], JSON.stringify(settings));
  }
  const p = fixture();
  p.click(new p.Anchor());
  p.location.href = CHATGPT + '/';
  p.run();
  assert.deepEqual(p.assigned, []);
});
