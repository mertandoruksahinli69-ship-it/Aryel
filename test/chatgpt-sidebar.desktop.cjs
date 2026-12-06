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
<nav><button type="button" data-slate-sidebar-toggle aria-label="Open sidebar"
  aria-controls="sidebar" aria-expanded="false"><span>Menu</span></button>
  <a href="/" aria-label="Home">Home</a></nav>
<aside hidden id="sidebar">Conversation list</aside>
<script>
  document.querySelector('a').addEventListener('click', ev => ev.preventDefault());
  document.querySelector('button').addEventListener('click', ev => {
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
    await web.getByRole('link', { name: 'Home' }).click();
    await until(() => web.url() === origin + '/', 'independent home fallback');
    console.log('PASS ChatGPT Home fixture: blocked SPA link falls back to home separately');
  } finally {
    await app?.close().catch(() => {});
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
