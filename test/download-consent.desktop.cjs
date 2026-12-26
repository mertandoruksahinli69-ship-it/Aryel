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
    if (request.url.startsWith('/batch')) return attachment(response, 'batch.txt', request.url);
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
    const cloud = process.env.ARYEL_DEV_CLOUD_HEADLESS === '1' && process.platform === 'linux';
    let args = [root];
    if (cloud) {
      const entry = path.join(home, 'electron-test-entry.cjs');
      await fs.writeFile(entry, "require('electron').app.requestSingleInstanceLock=()=>true;require(" +
        JSON.stringify(path.join(root, 'src', 'main.cjs')) + ");");
      args = ['--ozone-platform=headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-proxy-server', entry];
    }
    browser = await electron.launch({
      executablePath: require('electron'), args, chromiumSandbox: !cloud, timeout: 25000,
      env: { ...process.env, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: data }
    });
    const window = await browser.firstWindow();
    await window.locator('#address').fill(address);
    await window.locator('#address').press('Enter');
    const findSite = () => browser.context().pages().find(page => page.url() === address);
    await waitFor(findSite, 'fixture tab');
    const site = findSite();
    const windowCount = () => browser.windows().length;
    const before = windowCount();
    let added = 0;
    browser.on('window', () => { added++; });
    await site.getByRole('link', { name: 'Download payload' }).click();
    await waitFor(async () => await fs.readFile(path.join(downloads, 'payload.txt'), 'utf8').catch(() => '') === payload,
      'exact saved file bytes');
    assert.equal(windowCount(), before);
    assert.equal(added, 0);
    await site.getByRole('link', { name: 'Download payload' }).click();
    await waitFor(async () => await fs.readFile(path.join(downloads, 'payload (2).txt'), 'utf8').catch(() => '') === payload,
      'collision-safe second file');
    assert.equal(await fs.readFile(path.join(downloads, 'payload.txt'), 'utf8'), payload);
    console.log('PASS ordinary downloads do not prompt, preserve bytes and avoid filename collisions');
    await site.getByRole('button', { name: 'POST download' }).click();
    await waitFor(async () => await fs.readFile(path.join(downloads, 'posted.txt'), 'utf8').catch(() => '') === 'test=original',
      'original POST response');
    assert.equal(postCalls, 1);
    const batch = lines => window.evaluate(lines => window.aryel.command('download.batch', { lines }), lines);
    assert.equal((await batch(address + 'batch0\nfile:///invalid')).value, 0);
    assert.equal((await batch(Array.from({length:11}, (_,i) => address + 'batch' + i).join('\n'))).value, 0);
    await window.locator('#downloads-button').click();
    await window.getByText('Çoklu indirme', { exact: true }).click();
    await window.getByLabel('İndirme bağlantıları').fill([1,2,1].map(i => address + 'batch' + i).join('\n'));
    await window.getByText('İndirmeleri başlat', { exact: true }).click();
    await waitFor(async () => (await fs.readdir(downloads)).includes('batch (2).txt'), 'batch downloads');
    const bytes = await Promise.all(['batch.txt', 'batch (2).txt'].map(name => fs.readFile(path.join(downloads, name), 'utf8')));
    assert.deepEqual(bytes.sort(), ['/batch1', '/batch2']);
    console.log('PASS multiple same-name downloads and batch validation');
    assert.equal(added, 0);
    console.log('PASS a POST attachment uses the original response, not a replay');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
