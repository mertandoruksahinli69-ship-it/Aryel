'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { _electron: electron } = require('playwright-core');

async function until(check, label) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await sleep(65);
  }
  assert.fail(label);
}

async function main() {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-reopen-'));
  const server = http.createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html' })
    .end('<title>Fixture ' + req.url + '</title><main style="height:4000px">Wheel fixture</main>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const root = path.resolve(__dirname, '..');
    const cloud = process.env.ARYEL_DEV_CLOUD_HEADLESS === '1' && process.platform === 'linux';
    let args = [root];
    if (cloud) {
      const entry = path.join(home, 'electron-test-entry.cjs');
      await fs.writeFile(entry, "require('electron').app.requestSingleInstanceLock=()=>true;require(" +
        JSON.stringify(path.join(root, 'src', 'main.cjs')) + ");");
      args = ['--ozone-platform=headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-proxy-server', entry];
    }
    browser = await electron.launch({ executablePath: require('electron'), args, chromiumSandbox: !cloud,
      env: { ...process.env, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: home } });
    const chrome = await browser.firstWindow();
    await chrome.waitForURL('aryel://chrome/index.html');
    await chrome.locator('#tabs [role=tab]').first().waitFor();
    const run = async (name, payload) => {
      const result = await chrome.evaluate(([n, p]) => window.aryel.command(n, p), [name, payload]);
      assert.equal(result.ok, true, name);
      return result.value;
    };
    const state = () => run('snapshot');
    const undo = chrome.locator('#reopen-tab');
    await until(async () => Boolean((await state()).active), 'browser startup');
    assert.equal(await undo.isDisabled(), true);
    assert.equal(await undo.getAttribute('aria-label'), 'Kapanan sekmeyi geri aç');
    const svg = undo.locator('svg');
    assert.equal(await svg.getAttribute('viewBox'), '0 0 24 24');
    assert.equal(await svg.getAttribute('stroke'), 'currentColor');
    assert.equal(await svg.locator('path').count(), 1);
    assert.equal(await svg.locator('path').getAttribute('d'), 'm9 6-5 5 5 5M4 11h10a6 6 0 0 1 6 6v1');
    const glyph = await svg.locator('path').evaluate(path => { const b = path.getBBox(); return [b.x, b.y, b.width, b.height]; });
    assert.deepEqual(glyph, [4, 6, 16, 12]);
    console.log('PASS simplified undo icon renders within the toolbar viewBox');
    assert.equal(await undo.evaluate(node => node.previousElementSibling.id), 'bookmarks-button');
    await run('navigate.url', { url: base + '/one' });
    await until(async () => (await state()).active.title === 'Fixture /one', 'load first tab');
    const first = (await state()).active.id;
    await run('tab.close', { id: first });
    await until(async () => (await undo.isEnabled()) && (await state()).recent[0]?.url === base + '/one', 'remember link');
    await undo.click();
    await until(async () => (await state()).active.title === 'Fixture /one', 'restore link from toolbar');
    assert.notEqual((await state()).active.id, first);
    assert.deepEqual((await state()).recent, []);
    console.log('PASS toolbar restores exact recently closed URL');

    await until(() => browser.context().pages().some(p => p.url() === base + '/one'), 'restored document committed');
    const target = browser.context().pages().find(page => page.url() === base + '/one');
    assert.ok(target, 'restored page target');
    await target.locator('main').waitFor();
    await browser.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find(item => item.getURL() === url);
      globalThis.__testZoomRequests = [];
      wc.ipc.prependListener('aryel:page-wheel-zoom', (_event, step) => globalThis.__testZoomRequests.push(step));
    }, base + '/one');
    await target.mouse.move(120, 150);
    const wheel = async (dy, control) => {
      if (control) await target.keyboard.down('Control');
      try { await target.mouse.wheel(0, dy); }
      finally { if (control) await target.keyboard.up('Control'); }
    };
    try {
      await wheel(-120, true);
      await until(async () => (await state()).active.zoom === 110, 'Ctrl + wheel up zooms page to 110%');
      await sleep(200);
      await wheel(120, true);
      await until(async () => (await state()).active.zoom === 100, 'Ctrl + wheel down zooms page to 100%');
      await sleep(200);
      await wheel(120, false);
      await sleep(250);
      assert.equal((await state()).active.zoom, 100);
      assert.deepEqual(await browser.evaluate(() => globalThis.__testZoomRequests), [10, -10]);
    } catch (error) {
      console.error('Wheel diagnostic:', await browser.evaluate(() => globalThis.__testZoomRequests),
        'actual zoom:', (await state()).active.zoom);
      throw error;
    }
    console.log('PASS trusted Ctrl + wheel zooms the page without plain-wheel zoom');
  } finally {
    await browser?.close().catch(() => {});
    server.close();
    await fs.rm(home, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
