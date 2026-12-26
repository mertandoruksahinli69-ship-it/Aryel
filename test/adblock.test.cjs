'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { AdBlocker } = require('../src/adblock.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('native network filtering blocks YouTube ads and third-party trackers without blocking playback or page navigation', () => {
  const { AryelExtensions } = require('../src/aryel-extensions.cjs');
  const { newState, stateOf } = require('../src/core.cjs');
  const owner = { state: newState() };
  assert.equal(owner.state.settings.adBlock, true);
  assert.equal(stateOf({ settings: { adBlock: false } }).settings.adBlock, false);
  const engine = new AryelExtensions(owner);
  const request = (url, resourceType = 'xhr', referrer = 'https://www.youtube.com/watch?v=fixture') =>
    engine.blocks({ url, resourceType, referrer });
  assert.equal(request('https://www.youtube.com/pagead/adview?fixture=1'), true);
  assert.equal(request('https://googleads.g.doubleclick.net/pagead/ads?fixture=1'), true);
  assert.equal(request('https://www.google-analytics.com/collect?fixture=1', 'ping', 'https://fixture.test/'), true);
  assert.equal(request('https://www.youtube.com/youtubei/v1/player?fixture=1'), false);
  assert.equal(request('https://www.youtube.com/watch?v=fixture', 'mainFrame'), false);
  assert.equal(request('https://www.youtube.com.example.test/pagead/adview?fixture=1'), false);
  assert.equal(engine.list()[0].blockedRequests, 3);
  owner.state.settings.adBlock = false;
  assert.equal(request('https://googleads.g.doubleclick.net/pagead/ads?fixture=1'), false);
  assert.equal(engine.list()[0].blockedRequests, 3);
});

test('matching cosmetic rules hide generic ad slots and are removed when disabled', async () => {
  const calls = [], removed = [];
  const nodes = [
    { classList: [], id: '', getAttribute: () => null },
    { classList: ['ad-slot'], id: 'demo', getAttribute: () => null }
  ];
  const env = {
    NodeFilter: { SHOW_ELEMENT: 1 },
    document: { body: nodes[0], createTreeWalker: () => {
      let i = 0;
      return { nextNode: () => nodes[++i] ?? null };
    } }
  };
  const contents = {
    getURL: () => 'https://fixture.test/',
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, scripts) => vm.runInNewContext(scripts[0].code, env),
    insertCSS: async (css, options) => { calls.push({ css, options }); return calls.length; },
    removeInsertedCSS: async key => { removed.push(key); }
  };
  const blocker = new AdBlocker();
  blocker.documentReady(contents, true);
  await tick();
  assert.equal(calls.length, 2);
  assert.match(calls[1].css, /\.ad-slot\b/);
  assert.equal(calls[1].options.cssOrigin, 'user');
  blocker.documentReady(contents, false);
  await tick();
  assert.deepEqual(removed, [1, 2]);
  assert.equal(calls.length, 2);
});

test('late cosmetic discovery does not affect a navigated-away document', async () => {
  const calls = [];
  let resolve, address = 'https://fixture.test/';
  const discovery = new Promise(done => { resolve = done; });
  const contents = {
    getURL: () => address, isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: () => discovery,
    insertCSS: async css => calls.push(css),
    removeInsertedCSS: async () => {}
  };
  new AdBlocker().documentReady(contents, true);
  address = 'https://other.example/';
  resolve({ classes: ['ad-slot'], ids: [], hrefs: [] });
  await tick();
  assert.equal(calls.length, 1);
});

test('the browser session cancels matched ad requests at onBeforeRequest and removes its hook when disabled', () => {
  const { SiteSession } = require('../src/session.cjs');
  const { newState } = require('../src/core.cjs');
  const owner = { state: newState(), isPrivate: true, tabs: [] };
  let before;
  const webSession = {
    webRequest: { onBeforeRequest(listener) { before = listener; } },
    on() {}, setDevicePermissionHandler() {}, setPermissionCheckHandler() {}, setPermissionRequestHandler() {}
  };
  const session = new SiteSession(owner, webSession);
  const evaluate = url => {
    let response;
    before({ url, resourceType: 'xhr', referrer: 'https://www.youtube.com/watch?v=fixture' }, result => { response = result; });
    return response;
  };
  assert.deepEqual(evaluate('https://www.youtube.com/pagead/adview?fixture=1'), { cancel: true });
  assert.deepEqual(evaluate('https://www.youtube.com/youtubei/v1/player?fixture=1'), { cancel: false });
  owner.state.settings.adBlock = false;
  session.setAdBlocking(false);
  assert.equal(before, null);
});

test('starting async filter preparation cannot let an early matched ad pass', async () => {
  const { execFile } = require('node:child_process');
  const { promisify } = require('node:util');
  const script = `
    const assert = require('node:assert/strict');
    const { AdBlocker, prepareAdBlocker } = require('./src/adblock.cjs');
    (async () => {
      const ready = prepareAdBlocker();
      assert.equal(prepareAdBlocker(), ready);
      const blocker = new AdBlocker();
      const ad = { url: 'https://www.youtube.com/pagead/adview?fixture=1',
        resourceType: 'xhr', referrer: 'https://www.youtube.com/watch?v=fixture' };
      assert.equal(blocker.blocks(ad), true);
      assert.equal(await ready, true);
      assert.equal(blocker.blocks(ad), true);
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  await promisify(execFile)(process.execPath, ['-e', script], { cwd: require('node:path').join(__dirname, '..') });
});

test('bounded static asset decisions preserve Ghostery source, type and exact URL context', () => {
  const { FiltersEngine, Request } = require('@ghostery/adblocker');
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const { gunzipSync } = require('node:zlib');
  const { webUrl } = require('../src/core.cjs');
  const reference = FiltersEngine.deserialize(gunzipSync(readFileSync(
    join(__dirname, '..', 'src', 'filters', 'easylist-easyprivacy.bin.gz')
  )));
  const baseline = details => {
    if (details.resourceType === 'mainFrame' || !webUrl(details.url)) return false;
    let sourceUrl = details.referrer;
    try {
      const frame = details.resourceType === 'subFrame' ? details.frame?.parent : details.frame;
      sourceUrl = frame?.url || details.webContents?.getURL() || sourceUrl;
    } catch {}
    return reference.match(Request.fromRawDetails({
      url: details.url, sourceUrl, type: details.resourceType
    })).match;
  };
  const blocker = new AdBlocker();
  const parent = { url: 'https://www.youtube.com/' };
  const frame = { url: 'https://www.youtube.com/watch?v=fixture', parent };
  const urls = [
    'https://static.fixture.test/asset.png',
    'https://www.youtube.com/pagead/adview',
    'https://googleads.g.doubleclick.net/pagead/ads',
    'https://www.youtube.com/youtubei/v1/player',
    'https://www.google-analytics.com/collect',
    'https://www.google-analytics.com/collect?fixture=1',
    'https://foo.bar.co.uk/normal.js'
  ];
  const contexts = [frame, { url: 'about:blank' }, null, { get url() { throw new Error('frame gone'); } }];
  for (const context of contexts) {
    for (const url of urls) {
      for (const resourceType of ['image','script','media','ping','subFrame','mainFrame']) {
        const details = { url, resourceType, frame: context, referrer: 'https://news.example.org/',
          webContents: { getURL: () => 'https://one.example.com/' } };
        assert.equal(blocker.blocks(details), baseline(details));
        assert.equal(blocker.blocks(details), baseline(details));
      }
    }
  }
  const detail = { resourceType: 'image', frame, url: urls[0] };
  blocker.blocks(detail);
  const before = blocker.assetSource;
  frame.url = 'https://different-source.test/';
  assert.equal(blocker.blocks(detail), baseline(detail));
  assert.notEqual(blocker.assetSource, before);
  for (let n = 0; n < 80; n++) blocker.blocks({ ...detail, url: 'https://static.fixture.test/asset-' + n + '.png' });
  assert.equal(blocker.assetDecisions.size, 64);
  blocker.blocks({ ...detail, url: 'https://static.fixture.test/asset.png?sensitive=query' });
  assert.ok([...blocker.assetDecisions.keys()].every(key => !key.includes('?')));
});

test('new ad classes inserted after DOM ready get user CSS, and removing protection cancels stale results', async () => {
  const styles = [], removed = [], callbacks = [];
  let enabled = true;
  const element = classes => ({
    classList: classes, id: '', nodeType: 1, isConnected: true, getAttribute: () => null
  });
  const body = element([]);
  const ad = element(['ad-slot']);
  const lateAd = element(['adsbygoogle']);
  const env = {
    NodeFilter: { SHOW_ELEMENT: 1 },
    document: { body, createTreeWalker: () => ({ nextNode: () => null }) },
    MutationObserver: class {
      constructor(cb) { callbacks.push(cb); }
      observe() {}
      disconnect() {}
    },
    setTimeout: (cb, ms) => {
      const timer = setTimeout(cb, ms);
      timer.unref(); // Observer windows needn't keep the node tests alive.
      return timer;
    },
    clearTimeout
  };
  const contents = {
    getURL: () => 'https://fixture.test/',
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_id, scripts) => vm.runInNewContext(scripts[0].code, env),
    insertCSS: async (css, options) => { styles.push({ css, options }); return styles.length; },
    removeInsertedCSS: async key => { removed.push(key); }
  };
  const blocker = new AdBlocker();
  blocker.documentReady(contents, enabled);
  await tick();
  assert.ok(styles.every(({css}) => !/\.ad-slot\b/.test(css)));
  callbacks[0]([{ type: 'childList', addedNodes: [ad] }]);
  for (let i = 0; i < 10 && callbacks.length < 2; i++) await new Promise(r => setTimeout(r, 30));
  assert.ok(styles.some(({css,options}) => /\.ad-slot\b/.test(css) && options.cssOrigin === 'user'));
  assert.equal(callbacks.length, 2);
  callbacks[1]([{ type: 'attributes', target: lateAd }]);
  const count = styles.length;
  enabled = false;
  blocker.documentReady(contents, enabled);
  await new Promise(r => setTimeout(r, 160));
  assert.equal(styles.length, count);
  assert.equal(removed.length, count);
});

test('updated upstream privacy rules block known telemetry endpoints without blocking normal navigation or scripts', () => {
  const blocker = new AdBlocker();
  const request = (url, resourceType = 'xhr') =>
    blocker.blocks({ url, resourceType, referrer: 'https://fixture.test/' });
  assert.equal(request('https://tag.lifmo.ai/api/pixel'), true);
  assert.equal(request('https://api.cookiewow.com/api/v1/page_views'), true);
  assert.equal(request('https://hubspot.com/api/usage-logging/probe'), true);
  assert.equal(request('https://hubspot.com/'), false);
  assert.equal(request('https://tag.lifmo.ai/', 'mainFrame'), false);
  assert.equal(request('https://fixture.test/assets/app.js', 'script'), false);
});

test('SDK and attribution rules are scoped to third-party resources and match DNS boundaries', () => {
  const blocker = new AdBlocker();
  const request = (url, resourceType = 'xhr', referrer = 'https://example.org/') =>
    blocker.blocks({ url, resourceType, referrer });
  assert.equal(request('https://auction.unityads.unity3d.com/v1/bid'), true);
  assert.equal(request('https://ads-api.tiktok.com/report'), true);
  assert.equal(request('https://grs.hicloud.com/route'), true);
  assert.equal(request('https://grs.hicloud.com/route', 'xhr', 'https://cloud.huawei.com/'), false);
  assert.equal(request('https://ads-api.tiktok.com/report', 'xhr', 'https://ads.tiktok.com/'), false);
  assert.equal(request('https://ads-api.tiktok.com.example.org/report'), false);
  assert.equal(request('https://ads-api.tiktok.com/', 'mainFrame'), false);
  assert.equal(request('https://example.org/static/pagead.js?v=1', 'script'), true);
  assert.equal(request('https://example.org/static/threads.js', 'script'), false);
});

test('pausing protection is limited to one tab and ends on a change of origin', () => {
  const { AryelExtensions } = require('../src/aryel-extensions.cjs');
  const engine = new AryelExtensions({ state: { settings: { adBlock: true } } });
  let url = 'https://app.example.org/a';
  const makeTab = () => ({ isDestroyed: () => false, getURL: () => url });
  const tab = makeTab(), sibling = makeTab();
  const styles = [];
  engine.entries[0].runtime = { blocks: () => true, documentReady: (_, enabled) => styles.push(enabled) };
  const blocked = webContents => engine.blocks({ webContents, referrer: 'https://app.example.org/' });
  assert.equal(engine.pauseForTab(tab, 'https://other.example.org', true), false);
  assert.ok(engine.pauseForTab(tab, 'https://app.example.org', true));
  assert.equal(blocked(tab), false);
  assert.equal(blocked(sibling), true);
  assert.equal(blocked(undefined), true);
  url = 'https://app.example.org/b';
  assert.equal(blocked(tab), false);
  url = 'https://app.example.org:9443/';
  engine.documentReady(tab);
  assert.equal(blocked(tab), true);
  url = 'https://app.example.org/';
  assert.equal(blocked(tab), true);
  assert.deepEqual(styles, [false, true]);
});
