'use strict';

const { readFileSync, promises: fs } = require('node:fs');
const { join } = require('node:path');
const { gunzip, gunzipSync } = require('node:zlib');
const { blockedAd, webUrl } = require('./core.cjs');

const snapshotPath = join(__dirname, 'filters', 'easylist-easyprivacy.bin.gz');
const cosmeticScript = '(' + cosmeticTokens.toString() + ')()';
const cosmeticWatchScript = '(' + observeCosmeticTokens.toString() + ')';
const cosmeticWatchBudgetMs = 12000;
const cosmeticWatchBatches = 8;
const assetTypes = new Set(['image', 'stylesheet', 'script', 'font']);
const maxMemoizedAssets = 64;
let filters;
let preparation;
function deserialize(snapshot) {
  const { FiltersEngine, Request } = require('@ghostery/adblocker');
  return { engine: FiltersEngine.deserialize(snapshot), Request };
}

// The async warm-up is optional. If any request arrives first, getFilters()
// still loads the complete engine synchronously before making the decision.
// Async warming and the synchronous path never replace one another's engine.
function prepareAdBlocker() {
  if (filters !== undefined) return Promise.resolve(filters !== null);
  if (preparation) return preparation;
  preparation = fs.readFile(snapshotPath).then(compressed =>
    filters !== undefined ? null : new Promise((resolve, reject) =>
      gunzip(compressed, (error, bytes) => error ? reject(error) : resolve(bytes))
    )
  ).then(bytes => {
    if (bytes && filters === undefined) filters = deserialize(bytes);
    return filters !== null && filters !== undefined;
  }).catch(() => false).finally(() => { preparation = null; });
  return preparation;
}

function getFilters() {
  if (filters !== undefined) return filters;
  try {
    filters = deserialize(gunzipSync(readFileSync(snapshotPath)));
  } catch {
    filters = null;
  }
  return filters;
}

function cosmeticTokens() {
  const classes = new Set(), ids = new Set(), hrefs = new Set();
  const add = (set, token, limit) => {
    if (token && token.length <= limit && set.size < 256) set.add(token);
  };
  const root = document.body;
  if (root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = root, count = 0; node && count < 2000; node = walker.nextNode(), count++) {
      for (let i = 0; i < Math.min(node.classList.length, 32); i++) add(classes, node.classList[i], 128);
      add(ids, node.id, 128);
      add(hrefs, node.getAttribute('href'), 512);
    }
  }
  return { classes: [...classes], ids: [...ids], hrefs: [...hrefs] };
}

// Run only in the isolated browser world. Bound observer lifetime, work per
// callback, traversal and IPC: dynamic pages must not turn this into a DOM log.
function observeCosmeticTokens(waitMs) {
  if (typeof MutationObserver !== 'function' || !document.body) return null;
  return new Promise(resolve => {
    const changed = new Map();
    let delay;
    const finish = () => {
      observer.disconnect();
      clearTimeout(expire);
      clearTimeout(delay);
      if (!changed.size) return resolve(null);
      const classes = new Set(), ids = new Set(), hrefs = new Set();
      const add = (set, value, limit) => {
        if (typeof value === 'string' && value.length > 0 && value.length <= limit && set.size < 128) {
          set.add(value);
        }
      };
      let count = 0;
      const scan = node => {
        for (let i = 0; i < Math.min(node.classList?.length || 0, 32); i++) add(classes, node.classList[i], 128);
        add(ids, node.id, 128);
        add(hrefs, node.getAttribute('href'), 512);
      };
      for (const [element, subtree] of changed) {
        if (!element.isConnected || count >= 384) continue;
        scan(element); count++;
        if (!subtree) continue;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT);
        for (let entry, perRoot = 0; count < 384 && perRoot < 24 && (entry = walker.nextNode()); count++, perRoot++) {
          scan(entry);
        }
      }
      resolve({ classes: [...classes], ids: [...ids], hrefs: [...hrefs] });
    };
    // A Map lets attribute-only edits avoid scanning the element's subtree.
    const remember = (node, subtree) => {
      if (node?.nodeType === 1 && changed.size < 48) {
        changed.set(node, subtree || changed.get(node) || false);
      }
    };
    const observer = new MutationObserver(records => {
      for (let n = 0; n < records.length && n < 64 && changed.size < 48; n++) {
        const record = records[n];
        if (record.type === 'attributes') remember(record.target, false);
        else for (let i = 0; i < record.addedNodes.length && i < 48 && changed.size < 48; i++) {
          remember(record.addedNodes[i], true);
        }
      }
      if (changed.size && delay === undefined) delay = setTimeout(finish, 120);
    });
    const expire = setTimeout(finish, waitMs);
    observer.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id', 'href']
    });
  });
}

function source(fields, details, Request) {
  let value = details.referrer;
  let context;
  try {
    const frame = details.resourceType === 'subFrame' ? details.frame?.parent : details.frame;
    const frameUrl = frame?.url;
    if (frameUrl) {
      context = frame;
      value = frameUrl;
    } else {
      const contents = details.webContents;
      const tabUrl = contents?.getURL();
      if (tabUrl) {
        context = contents;
        value = tabUrl;
      }
    }
  } catch { /* The frame may have already navigated. */ }

  // Weak entries follow the lives of real WebFrameMain/WebContents objects.
  // Only the latest URL per live object is retained; raw referrers aren't cached.
  if (!context || typeof value !== 'string' || value.length > 8192 ||
      typeof context !== 'object') return { sourceUrl: value };
  const saved = fields.get(context);
  if (saved?.value === value) return saved.fields;
  const { hostname, domain } = Request.fromRawDetails({ url: value });
  const parsed = { sourceHostname: hostname, sourceDomain: domain || hostname };
  fields.set(context, { value, fields: parsed });
  return parsed;
}

// Additional cross-site ad delivery, SDK telemetry and attribution endpoints.
// Do not block first-party management consoles, document loads or exception rules.
const measurementHosts = new Set([
  'doubleclick.net', 'adservice.google.com', 'googlesyndication.com', 'googleadservices.com', 'click.googleanalytics.com',
  'analyticsengine.s3.amazonaws.com', 'analytics.s3.amazonaws.com', 'unityads.unity3d.com',
  'ads.youtube.com', 'ads.twitter.com', 'ads-api.twitter.com', 'ads.pinterest.com', 'an.facebook.com',
  'ads.tiktok.com', 'ads-sg.tiktok.com', 'ads-api.tiktok.com', 'business-api.tiktok.com', 'log.byteoversea.com',
  'ads.yahoo.com', 'gemini.yahoo.com', 'adtech.yahooinc.com', 'metrika.yandex.ru', 'partnerads.ysm.yahoo.com', 'udcm.yahoo.com', 'geo.yahoo.com', 'analytics.query.yahoo.com', 'log.fc.yahoo.com',
  'partnerads-test.ysm.yahoo.net', 'adfstat.yandex.ru', 'appmetrica.yandex.ru', 'offerwall.yandex.net',
  'api-adservices.apple.com', 'iadsdk.apple.com', 'ads.oppomobile.com', 'adsfs.oppomobile.com',
  'tracking.miui.com', 'tracking.rus.miui.com', 'api.ad.xiaomi.com', 'data.mistat.xiaomi.com',
  'data.mistat.rus.xiaomi.com', 'data.mistat.india.xiaomi.com', 'iot-logser.realme.com',
  'iot-eu-logser.realme.com', 'bdapi-ads.realmemobile.com', 'bdapi-in-ads.realmemobile.com'
]);

function supplementalBlock(request, initiator) {
  if (request.type === 'script' && /\/(?:ads|pagead|adsbygoogle)\.js(?:[?#]|$)/i.test(request.url)) return true;
  if (!request.isThirdParty || !(initiator.sourceHostname || initiator.sourceUrl)) return false;
  // Avoid exposing the visitor's region to embedded mobile SDK routing
  // services. Keep native vendor pages, documents and embedded frames intact.
  if (request.hostname === 'grs.hicloud.com' && ['xhr', 'ping'].includes(request.type)) {
    const sourceHost = initiator.sourceHostname || webUrl(initiator.sourceUrl)?.hostname;
    return Boolean(sourceHost && !/(^|\.)(huawei|hicloud|huaweicloud)\.(com|cn)$/.test(sourceHost));
  }
  let host = request.hostname;
  if (host.endsWith('-analytics-events.apple.com')) return true;
  while (host.includes('.')) {
    if (measurementHosts.has(host)) return true;
    host = host.slice(host.indexOf('.') + 1);
  }
  return false;
}

class AdBlocker {
  constructor() {
    this.styles = new WeakMap();
    this.sourceFields = new WeakMap();
    this.assetSource = null;
    this.assetDecisions = new Map();
  }

  blocks(details) {
    const { resourceType, url } = details;
    if (resourceType === 'mainFrame' || !webUrl(url)) return false;
    const filters = getFilters();
    if (!filters) return blockedAd(url);
    const initiator = source(this.sourceFields, details, filters.Request);
    // Only repeatable static assets without query or fragment are memoized.
    // Single most-recent document per profile runtime, never a request log.
    let key;
    if (initiator.sourceHostname && assetTypes.has(resourceType) &&
        url.length <= 384 && !url.includes('?') && !url.includes('#')) {
      if (this.assetSource !== initiator) {
        this.assetDecisions.clear();
        this.assetSource = initiator;
      }
      key = resourceType + '\n' + url;
      const hit = this.assetDecisions.get(key);
      if (hit !== undefined) return hit;
    }
    const request = filters.Request.fromRawDetails({
      url, type: resourceType, sourceHostname: initiator.sourceHostname,
      sourceDomain: initiator.sourceDomain, sourceUrl: initiator.sourceUrl
    });
    const result = filters.engine.match(request);
    const match = result.match || (!result.exception && supplementalBlock(request, initiator));
    if (key) {
      if (this.assetDecisions.size >= maxMemoizedAssets) {
        this.assetDecisions.delete(this.assetDecisions.keys().next().value);
      }
      this.assetDecisions.set(key, match);
    }
    return match;
  }

  documentReady(contents, enabled) {
    const previous = this.styles.get(contents);
    for (const key of previous?.keys || []) contents.removeInsertedCSS(key).catch(() => {});
    const current = { keys: [], styles: new Set() };
    this.styles.set(contents, current);
    const site = webUrl(contents.getURL());
    if (!enabled || !site) return;
    const filters = getFilters();
    if (!filters) return;
    const { hostname, domain } = filters.Request.fromRawDetails({ url: site.href, type: 'mainFrame' });
    const settings = {
      url: site.href, hostname, domain, getInjectionRules: false, getExtendedRules: false
    };
    const active = () => !contents.isDestroyed() && this.styles.get(contents) === current &&
      contents.getURL() === site.href;
    const insert = styles => {
      if (!styles || !active() || current.styles.has(styles)) return;
      current.styles.add(styles);
      contents.insertCSS(styles, { cssOrigin: 'user' }).then(key => {
        if (contents.isDestroyed()) return;
        if (!active()) return contents.removeInsertedCSS(key);
        current.keys.push(key);
      }).catch(() => {});
    };
    insert(filters.engine.getCosmeticsFilters({ ...settings, getBaseRules: true, getRulesFromDOM: false }).styles);
    const update = tokens => {
      if (!active() || !tokens) return;
      insert(filters.engine.getCosmeticsFilters({
        ...settings, ...tokens, getBaseRules: false, getRulesFromDOM: true
      }).styles);
    };
    const run = code => contents.executeJavaScriptInIsolatedWorld(1304, [{ code }]);
    const expires = Date.now() + cosmeticWatchBudgetMs;
    const watch = async () => {
      for (let pass = 0; pass < cosmeticWatchBatches && active(); pass++) {
        const remaining = expires - Date.now();
        if (remaining <= 0) break;
        const tokens = await run(cosmeticWatchScript + '(' + remaining + ')');
        if (!tokens || !active()) break;
        if (!tokens.classes.length && !tokens.ids.length && !tokens.hrefs.length) continue;
        update(tokens);
      }
    };
    run(cosmeticScript).then(update).catch(() => {});
    // Start listening right away; a page may insert ads before the first
    // cosmetic stylesheet has crossed back into the renderer.
    watch().catch(() => {});
  }
}

module.exports = { AdBlocker, prepareAdBlocker };
