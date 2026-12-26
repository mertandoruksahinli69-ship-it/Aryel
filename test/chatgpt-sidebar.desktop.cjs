'use strict';

// Tests trusted input in Aryel's real WebContentsView. The signed-in site's
// sidebar is unavailable in CI, so this is a same-origin DOM fixture, not a
// report about ChatGPT's authenticated production UI.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const origin = 'https://chatgpt.com';
const url = origin + '/c/sidebar-fixture';
const html = `<!doctype html><title>ChatGPT sidebar fixture</title>
<nav data-app-navigation-rail><button type="button" data-slate-sidebar-toggle aria-label="Open sidebar"
  aria-controls="sidebar" aria-expanded="false"><span>Menu</span></button>
  <button type="button" data-sidebar-destination="builtin:home"><svg aria-hidden="true"
    width="24" height="24"><rect width="24" height="24"/></svg><span>Home</span></button>
  <a href="/" aria-label="ChatGPT logo">ChatGPT</a></nav>
<aside hidden id="sidebar">Conversation list</aside>
<dialog>Stay on this page?</dialog>
<script>
  document.querySelector('a').addEventListener('click', ev => ev.preventDefault());
  document.querySelector('[data-sidebar-destination="builtin:home"]').addEventListener('click', () => {
    if (location.search === '?spa') {
      document.body.dataset.spa = 'retained';
      history.pushState({}, '', '/');
    } else if (location.search === '?dialog') document.querySelector('dialog').showModal();
  });
  document.querySelector('[data-slate-sidebar-toggle]').addEventListener('click', ev => {
    const panel = document.getElementById(ev.currentTarget.getAttribute('aria-controls'));
    panel.hidden = !panel.hidden;
    ev.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
    document.body.dataset.trusted = String(ev.isTrusted);
  });
</script>`;

async function until(get, label, interval = 100) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await get();
    if (value) return value;
    await sleep(interval);
  }
  throw new Error('Timed out: ' + label);
}

async function run() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-sidebar-'));
  const profile = path.join(temp, 'profile');
  const engine = path.join(profile, 'profiles', 'default', 'engine');
  const cloud = process.platform === 'linux' && process.env.ARYEL_TEST_OZONE_HEADLESS === '1';
  let entry = root;
  let app;
  try {
    if (cloud) {
      // The restricted Linux test executor disallows desktop UNIX sockets.
      // No production code is modified; opt-in test wrapper only.
      entry = path.join(temp, 'entry.cjs');
      await fs.writeFile(entry, "require('electron').app.requestSingleInstanceLock=()=>true; require(" +
        JSON.stringify(path.join(root, 'src/main.cjs')) + ");");
    }
    app = await electron.launch({
      executablePath: process.env.ARYEL_ELECTRON || require('electron'),
      args: [...(cloud ? ['--ozone-platform=headless', '--disable-gpu', '--disable-dev-shm-usage'] : []), entry],
      env: { ...process.env, XDG_CACHE_HOME: temp, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: profile },
      chromiumSandbox: !cloud,
      timeout: 25000,
    });
    const runtime = await app.evaluate(({ app }) => ({ version: app.getVersion(), ...process.versions }));
    assert.equal(runtime.version, require('../package.json').version);
    assert.equal(runtime.electron, require('../package.json').devDependencies.electron);
    console.log(`PASS Aryel ${runtime.version} uses Electron ${runtime.electron} / Chromium ${runtime.chrome}`);
    const chrome = await app.firstWindow();
    await chrome.locator('#tabs [role=tab]').first().waitFor();
    await app.evaluate(({ session }, { engine, html, origin }) => {
      session.fromPath(engine).protocol.handle('https', request => new URL(request.url).origin === origin
        ? new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        : new Response(null, { status: 404 }));
    }, { engine, html, origin });
    const command = (name, value) => chrome.evaluate(([name, value]) => window.aryel.command(name, value), [name, value]);
    assert.equal((await command('navigate', { value: url })).ok, true);
    const web = await until(() => app.context().pages().find(page => page.url() === url), 'sidebar WebContents');
    await command('navigate.focus-page', {});
    const toggle = web.getByRole('button', { name: 'Open sidebar' });
    const panel = web.locator('#sidebar');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.locator('span').click();
    await panel.waitFor({ state: 'visible' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await web.locator('body').getAttribute('data-trusted'), 'true');
    await toggle.press('Enter');
    await panel.waitFor({ state: 'hidden' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await web.locator('body').getAttribute('data-trusted'), 'true');
    await sleep(1350);
    assert.equal(web.url(), url);
    console.log('PASS ChatGPT sidebar fixture: trusted mouse and Enter, unchanged route');
    const home = web.getByRole('button', { name: 'Home', exact: true });
    await home.dispatchEvent('click');
    await sleep(1350);
    assert.equal(web.url(), url);
    await home.locator('svg').click();
    await web.waitForURL(origin + '/', { timeout: 4500 });
    console.log('PASS stalled builtin:home rail button recovers after a trusted icon click');

    await home.click();
    await panel.waitFor({ state: 'visible', timeout: 3000 });
    assert.equal(web.url(), origin + '/');
    await home.click();
    await sleep(650);
    assert.equal(await panel.isVisible(), true);
    console.log('PASS stalled Home on root opens the collapsed sidebar once without reloading');

    async function openFixture(query = '') {
      assert.equal((await command('navigate.url', { url: url + query })).ok, true);
      await web.waitForURL(url + query, { waitUntil: 'domcontentloaded' });
      await command('navigate.focus-page', {});
    }
    await openFixture('?role');
    await home.evaluate(button => {
      const role = document.createElement('div');
      role.setAttribute('role', 'button');
      role.dataset.sidebarDestination = button.dataset.sidebarDestination;
      role.textContent = 'Home';
      button.replaceWith(role);
    });
    await home.click();
    await web.waitForURL(origin + '/', { timeout: 4500 });
    console.log('PASS role-based Home recovers the stalled route');
    await openFixture('?spa');
    await home.press('Enter');
    await web.waitForURL(origin + '/');
    await sleep(1350);
    assert.equal(await web.locator('body').getAttribute('data-spa'), 'retained');
    await openFixture('?dialog');
    await home.click();
    await web.locator('dialog').waitFor();
    await sleep(1350);
    assert.equal(web.url(), url + '?dialog');
    console.log('PASS working keyboard navigation and confirmation dialogs take precedence');
    await openFixture();
    await web.getByRole('link', { name: 'ChatGPT logo' }).click();
    await web.waitForURL(origin + '/', { timeout: 4500 });
    console.log('PASS stalled Home anchor still recovers separately');
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
