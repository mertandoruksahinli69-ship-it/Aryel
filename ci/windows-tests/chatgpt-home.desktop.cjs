'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { _electron: electron } = require('playwright-core');

const origin = 'https://chatgpt.com';
const home = origin + '/';

async function run() {
  const fixture = http.createServer((_request, response) => response.end('Aryel test start'));
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-chatgpt-home-'));
  let browser;
  try {
    await new Promise((resolve, reject) => {
      fixture.once('error', reject);
      fixture.listen(0, '127.0.0.1', resolve);
    });
    const entry = 'http://127.0.0.1:' + fixture.address().port + '/';
    browser = await electron.launch({
      executablePath: require('electron'), args: [path.resolve(__dirname, '..')],
      env: { ...process.env, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: profile },
      chromiumSandbox: true, timeout: 30000
    });
    const chrome = await browser.firstWindow();
    const command = async (name, value) => {
      const result = await chrome.evaluate(([name, value]) => window.aryel.command(name, value), [name, value]);
      assert.equal(result?.ok, true, name);
      return result.value;
    };
    const open = async url => {
      assert.equal(await command('navigate.url', { url }), true);
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const view = browser.context().pages().find(page => page.url() === url);
        if (view) {
          await view.waitForLoadState('domcontentloaded');
          return view;
        }
        await delay(50);
      }
      throw new Error('Browser did not open ' + url);
    };

    const first = await open(entry);
    await browser.evaluate(({ webContents }, { entry, origin }) => {
      webContents.getAllWebContents().find(item => item.getURL() === entry).session.protocol.handle('https', request => {
        const url = new URL(request.url);
        if (url.origin !== origin && url.origin !== 'https://other.test') return new Response(null, { status: 404 });
        const icon = '<svg aria-hidden="true" width="24" height="24"><rect width="24" height="24"/></svg>';
        const control = url.pathname === '/c/link'
          ? '<a aria-label="ChatGPT logo" href="/">' + icon + '</a>'
          : url.pathname === '/c/query'
            ? '<a aria-label="New chat" href="/?noauth_recent_chat_failed=1">' + icon + '</a>'
            : '<button type="button" aria-label="Ana sayfa"' +
              (url.pathname === '/c/toggle' ? ' aria-expanded="false" aria-controls="sidebar"' : '') + '>' + icon + '</button>';
        const html = '<!doctype html><title>ChatGPT navigation fixture</title>' +
          '<nav aria-label="Sidebar shortcuts">' + control + '</nav><div id="sidebar"></div>' +
          '<dialog>Bu sayfadan çıkılsın mı?</dialog><script>' +
          'document.querySelector("nav > *").addEventListener("click", event => {' +
          'event.preventDefault(); document.body.dataset.clicked = String(event.isTrusted);' +
          'if (location.pathname === "/c/dialog") document.querySelector("dialog").showModal();' +
          'if (location.pathname === "/c/spa") history.pushState({}, "", "/");' +
          '});</script>';
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      });
    }, { entry, origin });

    async function navigate(url) {
      assert.equal(await command('navigate.url', { url }), true);
      await first.waitForURL(url, { timeout: 12000, waitUntil: 'domcontentloaded' });
      await command('navigate.focus-page');
      return first.locator('nav > *');
    }

    const button = await navigate(origin + '/c/button');
    await button.dispatchEvent('click');
    await delay(1500);
    assert.equal(first.url(), origin + '/c/button', 'Synthetic clicks must not navigate');
    await button.locator('svg').click({ modifiers: ['Control'] });
    await delay(1500);
    assert.equal(first.url(), origin + '/c/button', 'Modified clicks must not navigate');
    console.log('PASS synthetic and modified clicks do not trigger recovery');

    await button.locator('svg').click();
    await first.waitForURL(home, { timeout: 6000 });
    console.log('PASS trusted click on the Home icon recovers stalled button navigation');

    await (await navigate(origin + '/c/link')).click();
    await first.waitForURL(home, { timeout: 6000 });
    await (await navigate(origin + '/c/query')).press('Enter');
    await first.waitForURL(home + '?noauth_recent_chat_failed=1', { timeout: 6000 });
    console.log('PASS original Home links and keyboard-activated New chat links still navigate');

    const spa = await navigate(origin + '/c/spa');
    await spa.click();
    await first.waitForURL(home, { timeout: 6000 });
    await delay(1500);
    assert.equal(await first.locator('body').getAttribute('data-clicked'), 'true', 'The SPA document must survive');
    console.log('PASS healthy client-side routing keeps the original document');

    for (const url of [origin + '/c/dialog', origin + '/c/toggle', 'https://other.test/c/button']) {
      await (await navigate(url)).click();
      await delay(1500);
      assert.equal(first.url(), url, 'Recovery must preserve ' + url);
    }
    console.log('PASS dialogs, menu toggles and pages on other origins keep their own behavior');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => fixture.close(resolve));
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
