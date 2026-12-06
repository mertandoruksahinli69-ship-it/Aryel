'use strict';

// Controlled request-matcher fixture; not a full-browser or Windows benchmark.
// Run: node test/adblock-performance.cjs from the source root.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { FiltersEngine, Request } = require('@ghostery/adblocker');
const { AdBlocker, prepareAdBlocker } = require('../src/adblock.cjs');
const { webUrl } = require('../src/core.cjs');

const reference = FiltersEngine.deserialize(gunzipSync(readFileSync(
  join(__dirname, '..', 'src', 'filters', 'easylist-easyprivacy.bin.gz')
)));
const baseline = details => {
  if (details.resourceType === 'mainFrame' || !webUrl(details.url)) return false;
  let sourceUrl = details.referrer;
  const initiator = details.resourceType === 'subFrame' ? details.frame?.parent : details.frame;
  sourceUrl = initiator?.url || details.webContents?.getURL() || sourceUrl;
  return reference.match(Request.fromRawDetails({
    url: details.url, sourceUrl, type: details.resourceType
  })).match;
};

function sample(matcher, requests) {
  let blocked = 0;
  const before = performance.now();
  for (const request of requests) blocked += Number(matcher(request));
  return { ms: performance.now() - before, blocked };
}

function median(values) {
  const sorted = [...values].sort((a,b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function scenario(name, requests) {
  const blocker = new AdBlocker();
  const candidate = matcher => blocker.blocks(matcher);
  for (const request of requests) assert.equal(candidate(request), baseline(request));
  const timings = { old: [], optimized: [] };
  for (let n = 0; n < 11; n++) {
    const order = n % 2 ? [['optimized',candidate], ['old',baseline]] : [['old',baseline], ['optimized',candidate]];
    const results = order.map(([key, match]) => {
      const result = sample(match, requests);
      timings[key].push(result.ms);
      return result;
    });
    assert.equal(results[0].blocked, results[1].blocked);
  }
  return { name, requests: requests.length, oldMedianMs: +median(timings.old).toFixed(2),
    candidateMedianMs: +median(timings.optimized).toFixed(2), exactDecisionParity: true };
}

function startup(mode) {
  const child = `
    const { AdBlocker, prepareAdBlocker } = require('./src/adblock.cjs');
    const assert = require('node:assert/strict');
    const first = new AdBlocker();
    let last = performance.now(), longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 1);
    setTimeout(async () => {
      const start = performance.now();
      if (process.argv[1] === 'warm') assert.equal(await prepareAdBlocker(), true);
      const ready = performance.now();
      assert.equal(first.blocks({
        url: 'https://www.youtube.com/pagead/adview?fixture=1',
        resourceType: 'xhr', referrer: 'https://www.youtube.com/watch?v=fixture'
      }), true);
      const decided = performance.now();
      setTimeout(() => {
        clearInterval(timer);
        console.log(JSON.stringify({
          totalMs: decided - start, firstDecisionMs: decided - ready, longestTimerIntervalMs: longest
        }));
      }, 12);
    }, 10);
  `;
  const invoke = () => JSON.parse(execFileSync(process.execPath, ['-e', child, mode], {
    cwd: join(__dirname, '..'), encoding: 'utf-8', timeout: 5000
  }));
  const samples = Array.from({ length: 5 }, invoke);
  return { mode, samples: samples.length, ...Object.fromEntries(Object.keys(samples[0]).map(key =>
    [key, +median(samples.map(sample => sample[key])).toFixed(2)]
  )) };
}

(async () => {
  await prepareAdBlocker();
  const frame = { url: 'https://www.youtube.com/watch?v=benchmark' };
  const urls = [
    'https://static.fixture.test/app.js', 'https://static.fixture.test/site.css',
    'https://fonts.example.test/fixture.woff2', 'https://www.youtube.com/pagead/adview',
    'https://googleads.g.doubleclick.net/pagead/ads', 'https://www.youtube.com/youtubei/v1/player'
  ];
  const types = ['script','stylesheet','font','image','script','xhr'];
  const make = (n, query) => ({
    resourceType: types[n % types.length], frame, url: urls[n % urls.length] + (query ? '?trial=' + n : '')
  });
  const runs = [
    scenario('repeated static assets and uncached player', Array.from({ length: 30000 }, (_, n) => make(n, false))),
    scenario('unique query-bearing requests, not cached', Array.from({ length: 30000 }, (_, n) => make(n, true)))
  ];
  const cold = process.argv.includes('--startup') ? ['sync', 'warm'].map(startup) : undefined;
  console.log(JSON.stringify({ platform: process.platform, node: process.version, runs, cold }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
