'use strict';

// Focused real-Electron test. Run with node test/download-consent.desktop.cjs
// in a desktop session after dependencies are installed. Only a loopback server
// and a temporary Aryel profile are used.
const assert = require('node:assert/strict');
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const payload = 'Aryel download consent fixture.\n';
const chrome = 'aryel://chrome/download-prompt.html';

async function waitFor(check, what) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error('Timed out: ' + what);
}
function attachment(response, name, contents = payload) {
  response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': Buffer.byteLength(contents),
    'Content-Disposition': 'attachment; filename="' + name + '"' });
  response.end(contents);
}
(async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-download-prompt-fixture-'));
  const data = path.join(home, 'profile');
  const downloads = path.join(home, 'downloads');
  await fs.mkdir(path.join(data, 'profiles', 'default'), { recursive: true });
  await fs.mkdir(downloads);
  await fs.writeFile(path.join(data, 'profiles', 'default', 'browser.json'), JSON.stringify({
    settings: { askDownload: false, downloadPath: downloads }
  }));
  let postCalls = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/payload') return attachment(response, 'payload.txt');
    if (request.url === '/post' && request.method === 'POST') {
      postCalls++;
      request.setEncoding('utf8');
      let body = '';
      request.on('data', part => { body += part; });
      request.on('end', () => attachment(response, 'posted.txt', body));
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<title>Aryel download fixture</title><h1>Aryel download fixture</h1>' +
      '<p><a href="/payload">Download payload</a></p>' +
      '<form method="post" action="/post"><input name="test" value="original"><button>POST download</button></form>');
  });
  let browser;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = 'http://127.0.0.1:' + server.address().port + '/';
    browser = await electron.launch({
      executablePath: require('electron'), args: [root], chromiumSandbox: true, timeout: 25000,
      env: { ...process.env, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: data }
    });
    const window = await browser.firstWindow();
    await window.locator('#address').fill(address);
    await window.locator('#address').press('Enter');
    const findSite = () => browser.context().pages().find(page => page.url() === address);
    await waitFor(findSite, 'fixture tab');
    const site = findSite();
    const open = async (role, name) => {
      const next = browser.waitForEvent('window', { timeout: 12000 });
      await site.getByRole(role, { name }).click();
      const prompt = await next;
      await prompt.waitForURL(chrome);
      await prompt.getByRole('heading', { name: 'Cihazına kaydedilsin mi?' }).waitFor();
      await waitFor(() => browser.evaluate(({ BrowserWindow }, url) =>
        BrowserWindow.getAllWindows().some(win => win.webContents.getURL() === url && win.isVisible() && win.isFocused()), chrome),
      'focused consent card');
      return prompt;
    };
    const deny = await open('link', 'Download payload');
    assert.deepEqual(await fs.readdir(downloads), []);
    await deny.getByRole('button', { name: 'Vazgeç' }).click();
    await waitFor(() => deny.isClosed(), 'consent window closes');
    assert.deepEqual(await fs.readdir(downloads), []);
    console.log('PASS consent denial leaves the download destination empty');

    const allow = await open('link', 'Download payload');
    assert.equal(await allow.locator('#filename').textContent(), 'payload.txt');
    assert.deepEqual(await fs.readdir(downloads), []);
    await allow.getByRole('button', { name: 'İndir', exact: true }).click();
    await waitFor(async () => await fs.readFile(path.join(downloads, 'payload.txt'), 'utf8').catch(() => '') === payload,
      'exact saved file bytes');
    console.log('PASS consent accepts and preserves exact download bytes');

    const post = await open('button', 'POST download');
    assert.equal(postCalls, 1);
    assert.deepEqual(await fs.readdir(downloads), ['payload.txt']);
    await post.getByRole('button', { name: 'İndir', exact: true }).click();
    await waitFor(async () => await fs.readFile(path.join(downloads, 'posted.txt'), 'utf8').catch(() => '') === 'test=original',
      'original POST response');
    assert.equal(postCalls, 1);
    console.log('PASS approved POST attachment is not replayed');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
