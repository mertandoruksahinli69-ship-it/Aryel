'use strict';

// Run with Node and Playwright's Chromium, or provide CHROMIUM_PATH=/path/to/chromium.
// Optional ARYEL_SMOKE_SCREENSHOTS points to a directory for captures.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const path = require('node:path');
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('playwright-core'); }

const root = path.resolve(process.env.ARYEL_FIXTURE_ROOT || path.join(__dirname, '..'));
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp' };
const server = createServer(async (request, reply) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    if (!/^[a-z0-9.-]+$/i.test(name) || !mime[path.extname(name)]) throw new Error('Unknown asset');
    const folder = /\.(?:png|webp)$/.test(name) ? 'assets' : 'src/ui';
    const file = await readFile(path.join(root, folder, name));
    reply.writeHead(200, { 'Content-Type': mime[path.extname(name)] }).end(file);
  } catch { reply.writeHead(404).end(); }
});

function fixture() {
  const makeTab = (id, title, extra) => ({ id, title, loading: false, active: false, pinned: false,
    sleeping: false, audible: false, favicon: '', ...extra });
  let snapshot = {
    versions: { platform: 'linux', arch: 'x64' }, welcomed: true, private: false, pageFullscreen: false,
    settings: { theme: 'dark', motion: 'system', style: 'mono', wallpaper: 'plain', search: 'duckduckgo',
      toolsVisible: true, programFavorites: [] },
    styles: { mono: 'Sade' }, wallpapers: { plain: 'Düz' },
    engines: [['duckduckgo', 'DuckDuckGo'], ['google', 'Google'], ['bing', 'Bing']],
    tabs: [makeTab('docs', 'Dokümanlar', { pinned: true }), makeTab('new', 'Yeni sekme', { active: true }),
      makeTab('news', 'Gündem ve teknoloji'), makeTab('read', 'Okuma listesi ve notlar')],
    active: { id: 'new', url: '', home: true, protocol: '', loading: false },
    profile: { id: 'fixture', name: 'Kişisel' },
    revision: { wallpaper: 0, bookmarks: 0 }, programs: [], split: null,
    downloads: 2, bookmarksCount: 1, desktopBackdrop: false, pins: [], recent: [],
    naturePhotos: [{ file: 'lake.webp', key: 'lake', alt: 'Bir göl', name: 'Sisli göl',
      author: 'Aryel', url: 'https://example.test/photo' }],
    home: { key: 'fixture', historyCount: 2,
      frequent: [
        { title: 'Belgeler', url: 'https://example.test/docs', letter: 'B', color: 'stone' },
        { title: 'GitHub', url: 'https://example.test/git', letter: 'G', color: 'stone' },
        { title: 'Video', url: 'https://example.test/videos', letter: 'V', color: 'stone' }
      ],
      bookmarks: [{ id: 'one', title: 'Başlangıç kılavuzu', url: 'https://example.test/docs' }],
      tasks: [{ id: 'one', label: 'Sürüm notlarına göz at', done: false }]
    }
  };
  let receive;
  let receiveSignal;
  let updateProgress;
  let resolveInstaller;
  const calls = [];
  const push = next => { snapshot = { ...snapshot, ...next }; receive(snapshot); };
  const select = id => {
    const home = id === 'new';
    push({ tabs: snapshot.tabs.map(tab => ({ ...tab, active: tab.id === id })),
      active: { id, url: home ? '' : 'https://example.test/' + id, home,
        protocol: home ? '' : 'https:', encrypted: !home, loading: false } });
  };
  window.__aryelFixture = { push, get: () => snapshot, calls, signal: (kind, value) => receiveSignal({ kind, value }) };
  if (sessionStorage.getItem('pause-motion')) {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
      const motion = animate.call(this, frames, timing);
      if (this.id === 'tabs' || this.classList.contains('tab')) motion.pause();
      return motion;
    };
  }
  window.aryel = {
    onState(callback) { receive = callback; },
    onSignal(callback) { receiveSignal = callback; },
    async command(name, value) {
      calls.push({ name, value });
      const ok = value => ({ ok: true, value });
      if (name === 'snapshot') return ok(snapshot);
      if (name === 'update.check') return ok({ status: 'available', version: '1.6.5' });
      if (name === 'update.progress') return ok(updateProgress || null);
      if (name === 'update.install') {
        updateProgress = { phase: 'downloading', received: 42, total: 100, version: '1.6.5' };
        await new Promise(resolve => { resolveInstaller = resolve; });
        return ok(false);
      }
      if (name === 'update.cancel') {
        updateProgress = null;
        resolveInstaller?.();
        return ok(true);
      }
      if (name === 'tab.select') select(value.id);
      if (name === 'tab.close') {
        const remaining = snapshot.tabs.filter(tab => tab.id !== value.id);
        if (snapshot.active.id === value.id) {
          snapshot = { ...snapshot, tabs: remaining };
          select(remaining.find(tab => !tab.pinned).id);
        } else push({ tabs: remaining });
      }
      if (name === 'bookmarks.branch') return ok({ total: snapshot.home.bookmarks.length, entries: snapshot.home.bookmarks });
      if (name === 'suggest') return ok([]);
      return ok(true);
    }
  };
}

let browser;
const checks = [];
async function check(label, callback) {
  await callback();
  checks.push(label);
  console.log('PASS ' + label);
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await playwright.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(fixture);
    await page.goto(origin);
    await page.locator('#tabs [aria-selected="true"]').waitFor();
    if (process.env.ARYEL_SMOKE_SCREENSHOTS) {
      const folder = path.resolve(process.env.ARYEL_SMOKE_SCREENSHOTS);
      await mkdir(folder, { recursive: true });
      await page.screenshot({ path: path.join(folder, 'aryel-dark.png'), animations: 'disabled' });
      await page.evaluate(() => {
        const fixture = window.__aryelFixture;
        fixture.push({ settings: { ...fixture.get().settings, theme: 'light' } });
      });
      await page.locator('#address').focus();
      await page.screenshot({ path: path.join(folder, 'aryel-light.png'), animations: 'disabled' });
      await page.locator('#address').blur();
    }
    if (process.env.ARYEL_FIXTURE_CAPTURE_ONLY) return;
    if (!process.env.ARYEL_UPDATE_PROGRESS_ONLY) {
    await check('selected tab has an identifying marker without replacing its role or label', async () => {
      const active = page.getByRole('tab', { name: 'Yeni sekme', exact: true });
      assert.equal(await active.getAttribute('aria-selected'), 'true');
      assert.equal(await active.evaluate(el => getComputedStyle(el, '::after').height), '2px');
      assert.equal(await page.locator('#tabs [aria-selected="true"]').count(), 1);
      assert.equal(await page.locator('[data-id="docs"] .tab-close').isVisible(), false);
    });
    await check('keyboard tab switch and close preserve the next tab focus', async () => {
      const active = page.getByRole('tab', { name: 'Yeni sekme', exact: true });
      await active.focus();
      await page.keyboard.press('ArrowRight');
      const news = page.getByRole('tab', { name: 'Gündem ve teknoloji', exact: true });
      assert.equal(await news.getAttribute('aria-selected'), 'true');
      assert.equal(await news.evaluate(el => el === document.activeElement), true);
      const close = page.getByRole('button', { name: 'Gündem ve teknoloji sekmesini kapat', exact: true });
      await close.focus();
      await page.keyboard.press('Enter');
      await news.waitFor({ state: 'detached' });
      assert.equal(await active.evaluate(el => el === document.activeElement), true);
    });
    await check('address field remains readable and sends unchanged navigation command', async () => {
      const address = page.locator('#address');
      assert.equal(await address.evaluate(el => getComputedStyle(el).fontSize), '14px');
      await address.fill('örnek arama');
      await address.press('Enter');
      await page.waitForFunction(() => window.__aryelFixture.calls.some(entry =>
        entry.name === 'navigate' && entry.value.value === 'örnek arama'));
    });
    await check('address focus has detectable contrast in dark, light and glass presets', async () => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const [theme, style] of [['dark', 'mono'], ['light', 'mono'], ['dark', 'slate'], ['dark', 'glass'], ['light', 'frost']]) {
        await page.evaluate(([theme, style]) => {
          const f = window.__aryelFixture;
          f.push({ settings: { ...f.get().settings, theme, style } });
        }, [theme, style]);
        const address = page.locator('#address');
        await address.blur();
        const before = await page.locator('#address-form').evaluate(el => getComputedStyle(el).borderColor);
        await address.focus();
        await page.waitForFunction(previous => getComputedStyle(document.querySelector('#address-form')).borderColor !== previous, before);
      }
    });
    await check('address, dropdown and window controls stay reachable at the 555px app minimum', async () => {
      await page.setViewportSize({ width: 555, height: 500 });
      await page.waitForFunction(() => innerWidth === 555 &&
        getComputedStyle(document.querySelector('#toolbar')).columnGap === '4px');
      const dimensions = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        return { width: innerWidth, address: rect('#address').width, menuRight: rect('#menu-button').right,
          closeRight: rect('#close-window').right, engineWidth: rect('#address-form select').width };
      });
      assert.ok(dimensions.address >= 120, JSON.stringify(dimensions));
      assert.ok(dimensions.menuRight <= dimensions.width && dimensions.closeRight <= dimensions.width, JSON.stringify(dimensions));
      assert.ok(dimensions.engineWidth > 0);
    });
    await check('closing the tab on the left moves the surviving tab from its current position', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => sessionStorage.setItem('pause-motion', '1'));
      await page.reload();
      await page.locator('[data-id="read"]').waitFor();
      const motion = await page.evaluate(async () => {
        const target = document.querySelector('#tabs [data-id="read"]');
        const x = () => target.getBoundingClientRect().left;
        const hit = () => {
          const bounds = target.getBoundingClientRect();
          return target.contains(document.elementFromPoint(bounds.left + 12, bounds.top + bounds.height / 2));
        };
        const initial = x();
        await window.aryel.command('tab.close', { id: 'news' });
        const animation = target.getAnimations().find(item => item.effect.getKeyframes()[0].transform?.includes('scaleX'));
        const duration = animation.effect.getTiming().duration;
        const start = x();
        animation.currentTime = duration * .25;
        const early = x();
        const clickable = hit();
        animation.currentTime = duration * .5;
        const middle = x();
        const inaccessibleGhost = document.querySelector('#tab-exits .tab')?.inert;
        animation.finish();
        return { initial, start, early, middle, final: x(), duration, clickable, inaccessibleGhost, sameNode: target.isConnected };
      });
      assert.ok(motion.initial - motion.final > 80, JSON.stringify(motion));
      assert.ok(Math.abs(motion.initial - motion.start) < 1, JSON.stringify(motion));
      assert.ok(motion.start > motion.early && motion.early > motion.middle && motion.middle > motion.final, JSON.stringify(motion));
      assert.ok((motion.start - motion.early) / (motion.start - motion.final) < .5, JSON.stringify(motion));
      assert.ok(motion.clickable && motion.inaccessibleGhost && motion.sameNode, JSON.stringify(motion));
      await page.getByRole('tab', { name: 'Okuma listesi ve notlar' }).click();
      assert.equal(await page.getByRole('tab', { name: 'Okuma listesi ve notlar' }).getAttribute('aria-selected'), 'true');
    });
    await check('closing the immediate left neighbour keeps the active last tab visible and clickable', async () => {
      for (const width of [1280, 640]) {
        await page.setViewportSize({ width, height: 720 });
        await page.reload();
        const active = page.locator('#tabs [data-id="read"]');
        await active.locator('.tab-go').click();
        const initial = await active.boundingBox();
        await page.locator('#tabs [data-id="news"] .tab-close').click();
        const frames = await active.evaluate(tab => {
          const strip = tab.parentElement;
          const animations = [...strip.getAnimations(), ...tab.getAnimations()];
          return [0, .1, .25, .5, .75, 1].map(fraction => {
            for (const animation of animations) animation.currentTime = fraction * animation.effect.getTiming().duration;
            const rect = tab.getBoundingClientRect();
            const close = tab.querySelector('.tab-close').getBoundingClientRect();
            return {
              left: rect.left, right: rect.right, edge: strip.getBoundingClientRect().right,
              plus: document.querySelector('#new-tab').getBoundingClientRect().left,
              hit: tab.contains(document.elementFromPoint(close.x + close.width / 2, close.y + close.height / 2))
            };
          });
        });
        assert.equal(await active.getAttribute('aria-current'), 'true');
        assert.ok(Math.abs(frames[0].left - initial.x) < 1);
        assert.ok(frames[0].left - frames.at(-1).left > 50);
        for (const [i, frame] of frames.entries()) {
          assert.ok(frame.hit && frame.right <= frame.edge + .5 && frame.plus >= frame.right, JSON.stringify(frame));
          if (i) assert.ok(frame.left <= frames[i-1].left + .5);
        }
      }
      await page.setViewportSize({ width: 1280, height: 800 });
    });
    await check('OS reduced-motion cancels an exit in flight and keeps a static loading cue', async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => sessionStorage.setItem('pause-motion', '1'));
      await page.reload();
      const close = page.getByRole('button', { name: 'Gündem ve teknoloji sekmesini kapat', exact: true });
      await close.click();
      await page.locator('#tab-exits .tab').waitFor();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.locator('#tab-exits .tab').waitFor({ state: 'detached' });
      await page.evaluate(() => {
        const f = window.__aryelFixture;
        f.push({ active: { ...f.get().active, loading: true } });
      });
      const cue = await page.locator('#load-progress span').evaluate(el => {
        const style = getComputedStyle(el);
        return { animation: style.animationName, width: el.getBoundingClientRect().width };
      });
      assert.equal(cue.animation, 'none');
      assert.ok(cue.width > 0 && cue.width < 1280);
    });
    await check('Aryel reduced motion setting avoids opening/closing animations', async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.evaluate(() => {
        const f = window.__aryelFixture;
        f.push({ settings: { ...f.get().settings, motion: 'reduced' } });
        f.push({ tabs: [...f.get().tabs, { id: 'sample', title: 'Örnek sekme', pinned: false }] });
      });
      assert.equal(await page.locator('[data-id="sample"]').evaluate(el => el.classList.contains('opening')), false);
      await page.getByRole('button', { name: 'Örnek sekme sekmesini kapat', exact: true }).click();
      assert.equal(await page.locator('#tab-exits .tab').count(), 0);
    });
    }
    await check('Windows update shows progress, then cancel returns to an idle panel', async () => {
      await page.evaluate(() => {
        const f = window.__aryelFixture;
        f.push({ windows: true, versions: { ...f.get().versions, platform: 'win32', aryel: '1.6.4' } });
        f.signal('panel', 'settings');
      });
      await page.locator('#panel-tools').getByRole('button', { name: 'Hakkında', exact: true }).click();
      await page.getByRole('button', { name: 'Güncellemeleri denetle' }).click();
      await page.getByRole('button', { name: 'İndir ve kur', exact: true }).click();
      const meter = page.getByRole('progressbar', { name: 'Güncelleme indirme ilerlemesi' });
      await meter.waitFor();
      assert.equal(await meter.evaluate(el => el.value), 42);
      await page.getByRole('button', { name: 'İptal et', exact: true }).click();
      await meter.waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => window.__aryelFixture.calls.filter(call => call.name === 'update.cancel').length), 1);
    });
    assert.deepEqual(errors, []);
    console.log(checks.length + ' renderer checks passed with no browser script errors');
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
