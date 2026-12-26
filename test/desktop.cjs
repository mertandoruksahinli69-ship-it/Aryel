'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const testOutput = process.env.ARYEL_TEST_OUTPUT || path.join(os.tmpdir(), 'aryel-test-output');
const icon = path.join(root, 'assets', 'icon.png');
const payload = 'Aryel fixture download.\n';
const timeout = 13000;
let count = 0;

async function until(test, label, deadline = timeout) {
  const start = performance.now();
  let last;
  while (performance.now() - start < deadline) {
    try {
      if ((last = await test())) return last;
    } catch (error) { last = error.message; }
    await delay(40);
  }
  throw new Error('Timed out: ' + label + ' (' + String(last) + ')');
}

function checked(label) {
  console.log('PASS ' + ++count + ' · ' + label);
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function fixtureServer() {
  const image = await fs.readFile(icon);
  const server = http.createServer((request, response) => {
    const route = new URL(request.url, 'http://test').pathname;
    if (route === '/favicon.png') {
      response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length });
      response.end(image);
      return;
    }
    if (route === '/sign-in-start') {
      response.writeHead(302, { Location: '/sign-in-return' });
      response.end();
      return;
    }
    if (route === '/upload' && request.method === 'POST') {
      const chunks = [];
      request.on('data', chunk => chunks.push(chunk));
      request.on('end', () => {
        const accepted = Buffer.concat(chunks).includes(Buffer.from(payload));
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(accepted ? '<p>Dosya alındı</p>' : '<p>Dosya alınamadı</p>');
      });
      return;
    }
    if (route === '/file') {
      response.writeHead(200, { 'Content-Disposition': 'attachment; filename="fixture.txt"', 'Content-Type': 'text/plain',
        'Content-Length': Buffer.byteLength(payload) });
      response.end(payload);
      return;
    }
    if (route === '/slow-file') {
      const chunk = Buffer.alloc(262144, 65);
      let pending = 100;
      response.writeHead(200, { 'Content-Disposition': 'attachment; filename="slow.bin"', 'Content-Type': 'application/octet-stream',
        'Content-Length': chunk.length * pending });
      response.flushHeaders();
      const write = setInterval(() => {
        if (--pending < 0) { clearInterval(write); response.end(); }
        else response.write(chunk);
      }, 80);
      response.on('close', () => clearInterval(write));
      return;
    }
    if (route === '/delay') {
      const requestTimer = setTimeout(() => response.end('Delayed'), 9000);
      response.on('close', () => clearTimeout(requestTimer));
      return;
    }
    const pages = {
      '/first': ['Aryel test first', '<p>needle needle alpha</p><a id="to-second" href="/second">Next page</a> ' +
        '<a id="popup" target="_blank" href="/popup">Open a tab</a> ' +
        '<a id="file" href="/file">Download fixture</a> <a id="slow" href="/slow-file">Start slow download</a> ' +
        '<a id="unsafe" href="aryel://chrome/index.html">Internal scheme</a> ' +
        '<button id="webfullscreen">Fullscreen fixture</button><button id="sign-in">Open sign-in window</button>' +
        '<button id="site-home">Site home</button><output id="site-home-result"></output>' +
        '<p><img id="context-image" src="/favicon.png" width="56" height="56" alt="Image fixture"></p>' +
        '<output id="sign-in-result"></output><script>document.querySelector("#webfullscreen")' +
        '.onclick=()=>document.documentElement.requestFullscreen().catch(()=>{});' +
        'document.addEventListener("keydown",e=>{if(e.key==="f"&&!e.ctrlKey&&!e.repeat)' +
        '(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>{})});' +
        'document.querySelector("#site-home").onclick=()=>document.querySelector("#site-home-result").textContent="Activated";' +
        'document.querySelector("#sign-in").onclick=()=>window.open("/sign-in-start","","width=480,height=580");' +
        'window.addEventListener("message",e=>{if(e.origin===location.origin&&e.data==="signed-in")' +
        'document.querySelector("#sign-in-result").textContent=e.data});</script>'],
      '/second': ['Aryel test second', '<p>second page</p><a href="/first">First</a>'],
      '/program-fixture': ['Ready web app fixture', '<p>Program opened in a new tab</p>'],
      '/upload': ['File upload fixture', '<form method="post" enctype="multipart/form-data" action="/upload">' +
        '<input type="file" name="file" aria-label="Dosya"><button>Yerel test sunucusuna yükle</button></form>'],
      '/popup': ['Aryel test popup', '<p>Popup arrived.</p>'],
      '/sign-in-return': ['Sign-in finished', '<script>window.opener?.postMessage("signed-in", location.origin); window.close();</script>'],
      '/secret': ['Private fixture visit', '<p>Private tab</p>'],
      '/login-fixture': ['Local login fixture', '<form action="/login-fixture" method="post"><label>Account <input name="username" ' +
        'autocomplete="username"></label><label>Password <input name="password" type="password" autocomplete="current-password"></label>' +
        '<button type="submit">Sign in</button></form>'],
      '/login-get': ['GET sign-in fixture', '<form method="get"><input autocomplete="username"><input type="password"></form>'],
      '/login-cross': ['Cross-origin sign-in fixture', '<form method="post" action="https://example.invalid/"><input autocomplete="username"><input type="password"></form>'],
      '/login-hidden': ['Hidden sign-in fixture', '<form method="post" aria-hidden="true"><input autocomplete="username"><input type="password"></form>'],
      '/login-new': ['New password fixture', '<form method="post"><input autocomplete="username"><input type="password" autocomplete="new-password"></form>'],
      '/permission': ['Permission fixture', '<button id="request">Notification permission</button><output id="result"></output>' +
        '<script>document.querySelector("#request").onclick=async()=>{document.querySelector("#result").textContent=await Notification.requestPermission()};</script>']
    };
    const [title, body] = pages[route] || ['Unknown fixture', '<p>Not found</p>'];
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><meta charset=utf-8><link rel="icon" href="/favicon.png"><title>' + title +
      '</title><main><h1>' + title + '</h1>' + body + '</main>');
  });
  const port = await listen(server);
  return { server, origin: 'http://127.0.0.1:' + port };
}

async function run() {
  await fs.mkdir(testOutput, { recursive: true });
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-desktop-'));
  const downloads = path.join(home, 'downloads');
  const unpacked = path.join(home, 'fixture-extension');
  await fs.mkdir(downloads);
  await fs.mkdir(unpacked);
  await fs.writeFile(path.join(unpacked, 'manifest.json'), JSON.stringify({
    manifest_version: 3, name: 'Aryel Test Eklentisi', version: '1.0',
    content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['page.js'] }],
    action: { default_popup: 'popup.html' }, options_ui: { page: 'options.html', open_in_tab: true }
  }));
  await fs.writeFile(path.join(unpacked, 'page.js'), 'document.documentElement.dataset.aryelExtension = "enabled";');
  await fs.writeFile(path.join(unpacked, 'popup.html'), '<title>Test Eklentisi</title><h1>Action page</h1>');
  await fs.writeFile(path.join(unpacked, 'options.html'), '<title>Test Options</title><h1>Options page</h1>');
  const profileRoot = path.join(home, 'data');
  await fs.mkdir(path.join(profileRoot, 'profiles', 'default'), { recursive: true });
  await fs.writeFile(path.join(profileRoot, 'profiles', 'default', 'browser.json'), JSON.stringify({
    settings: { askDownload: false, downloadPath: downloads }
  }));
  const { server, origin } = await fixtureServer();
  let tlsServer;
  let browser;
  let diagnosticPage;
  const consoleErrors = [];
  const appErrors = [];
  const codecKey = [...randomBytes(32)];
  const installTestCodec = () => browser.evaluate(async ({ safeStorage }, keyBytes) => {
    const secure = process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend());
    if (secure && await safeStorage.isAsyncEncryptionAvailable()) return 'OS keyring';
    const crypto = process.getBuiltinModule('node:crypto');
    const key = Buffer.from(keyBytes);
    safeStorage.getSelectedStorageBackend = () => 'test-aes-gcm';
    safeStorage.isAsyncEncryptionAvailable = async () => true;
    safeStorage.encryptStringAsync = async value => {
      const nonce = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    };
    safeStorage.decryptStringAsync = async data => {
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      cipher.setAuthTag(data.subarray(12, 28));
      return { result: Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8'), shouldReEncrypt: false };
    };
    return 'isolated test cipher';
  }, codecKey);
  const allowDialog = title => browser.evaluate(({ dialog }, title) => {
    const original = dialog.showMessageBox;
    dialog.showMessageBox = (...args) => {
      if (args[1]?.title === title) {
        dialog.showMessageBox = original;
        return Promise.resolve({ response: 1, checkboxChecked: false });
      }
      return original(...args);
    };
  }, title);
  const chooseFile = (title, selection) => browser.evaluate(({ dialog }, { title, selection }) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = (...args) => {
      if (args[1]?.title === title) {
        dialog.showOpenDialog = original;
        return Promise.resolve({ canceled: false, filePaths: Array.isArray(selection) ? selection : [selection] });
      }
      return original(...args);
    };
  }, { title, selection });

  const launch = async () => {
    const args = [root];
    const started = performance.now();
    browser = await electron.launch({
      executablePath: require('electron'),
      args,
      env: { ...process.env, ARYEL_DEV_TEST: '1', ARYEL_DEV_DATA_ROOT: profileRoot },
      chromiumSandbox: true,
      timeout: 25000
    });
    browser.process().stderr.on('data', bytes => {
      const line = String(bytes);
      if (/\[Aryel\]|UnhandledPromiseRejection|Failed to load preload/i.test(line)) appErrors.push(line.trim());
    });
    const page = await browser.firstWindow({ timeout: 18000 });
    diagnosticPage = page;
    page.setDefaultTimeout(timeout);
    page.on('pageerror', error => consoleErrors.push(error.message));
    await page.locator('#tabs [role="tab"]').first().waitFor();
    return { page, ms: Math.round(performance.now() - started) };
  };

  const command = async (page, name, value) => {
    const response = await page.evaluate(([name, value]) => window.aryel.command(name, value), [name, value]);
    assert.equal(response?.ok, true, name);
    return response.value;
  };
  const getState = page => command(page, 'snapshot');
  const physicalFullscreen = () => browser.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  const target = url => until(() => browser.context().pages().find(page => page.url() === url), 'web target ' + url);
  const readyAt = (page, url) => until(async () => {
    const { active } = await getState(page);
    return active.url === url && !active.loading && !active.error && active;
  }, 'navigate to ' + url);
  const go = async (page, url) => {
    await page.locator('#address').fill(url);
    await page.locator('#address').press('Enter');
    try { return await readyAt(page, url); }
    catch (error) {
      console.error('Navigation diagnostics', await getState(page), await page.locator('#address').inputValue());
      throw error;
    }
  };
  const clickFixture = async (url, selector) => {
    const page = await target(url);
    const rect = await page.evaluate(selector => document.querySelector(selector).getBoundingClientRect().toJSON(), selector);
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, { delay: 20 });
  };
  const closeWindow = async page => {
    const closed = page.waitForEvent('close', { timeout });
    await page.locator('#close-window').click({ noWaitAfter: true }).catch(error => {
      if (!/Target page, context or browser has been closed/.test(error.message)) throw error;
    });
    await closed;
  };
  const nativeKey = async (url, key, control = false) => {
    await browser.evaluate(({ BrowserWindow, webContents }, url) => {
      BrowserWindow.getAllWindows()[0].focus();
      webContents.getAllWebContents().find(contents => contents.getURL() === url)?.focus();
    }, url);
    await delay(110);
    if (process.platform === 'linux' && process.env.DISPLAY) {
      const code = [
        'import ctypes as c, sys',
        'x=c.CDLL("libX11.so.6"); xt=c.CDLL("libXtst.so.6")',
        'x.XOpenDisplay.restype=c.c_void_p; d=x.XOpenDisplay(None)',
        'assert d; x.XStringToKeysym.restype=c.c_ulong',
        'x.XKeysymToKeycode.argtypes=[c.c_void_p,c.c_ulong]',
        'xt.XTestFakeKeyEvent.argtypes=[c.c_void_p,c.c_uint,c.c_int,c.c_ulong]',
        'codes=[x.XKeysymToKeycode(d, x.XStringToKeysym(key.encode())) for key in sys.argv[1:]]',
        'assert all(codes); [xt.XTestFakeKeyEvent(d,key,1,0) for key in codes]',
        '[xt.XTestFakeKeyEvent(d,key,0,0) for key in reversed(codes)]',
        'x.XSync.argtypes=[c.c_void_p,c.c_int]; x.XSync(d,0)'
      ].join('\n');
      const sent = spawnSync('python3', ['-c', code, ...(control ? ['Control_L'] : []), key], { encoding: 'utf8' });
      assert.equal(sent.status, 0, sent.stderr);
    } else {
      await browser.evaluate(({ webContents }, { url, key, control }) => {
        const contents = webContents.getAllWebContents().find(item => item.getURL() === url);
        const modifiers = control ? ['control'] : [];
        contents.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers });
        contents.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers });
      }, { url, key, control });
    }
  };

  try {
    let launched = await launch();
    let page = launched.page;
    await page.getByRole('heading', { name: 'Hoş geldiniz' }).waitFor();
    await page.getByRole('button', { name: 'Hadi REA’yı Özelleştirelim' }).click();
    await page.locator('#onboarding').getByRole('button', { name: 'Claymorphism', exact: true }).click();
    await until(async () => (await getState(page)).settings.style === 'clay', 'onboarding preset saved');
    await page.locator('#onboarding').getByRole('button', { name: 'Devam et' }).click();
    const migrationPicker = page.getByLabel('Veri aktarılacak tarayıcı');
    assert.deepEqual(await migrationPicker.locator('option').allTextContents(), ['Chrome', 'Firefox', 'Opera']);
    await page.locator('#onboarding').getByRole('button', { name: 'Devam et' }).click();
    await page.getByRole('button', { name: 'Varsayılan tarayıcınız yapın' }).click();
    await page.locator('#panel-body').getByRole('button', { name: 'Varsayılan olarak ayarla' }).waitFor();
    assert.equal(await page.locator('#panel-subtitle').textContent(), 'Varsayılan tarayıcı');
    assert.equal((await getState(page)).welcomed, true);
    await page.locator('#close-panel').click();
    checked('animated first run, persistent themes, three migration sources and a direct default-browser settings handoff');
    await page.locator('#home').waitFor();
    await page.getByRole('button', { name: 'Vikipedi' }).waitFor();
    const coldMs = launched.ms;
    checked('visible desktop startup and working new-tab page (' + coldMs + ' ms)');
    await page.screenshot({ path: path.join(testOutput, 'home-dark.png'), animations: 'disabled' });
    assert.equal(await page.locator('#quick-links .quick').count(), 4);
    assert.equal(await page.locator('#world-clocks time').count(), 4);
    assert.equal(await page.locator('#timer-time').textContent(), '25:00');
    await page.getByRole('button', { name: 'Kısayol ekle' }).click();
    await page.getByLabel('Kısayol adı').fill('Profil kısayolu');
    await page.getByLabel('Kısayol adresi').fill(origin + '/quick');
    await page.locator('#shortcut-form .primary-button').click();
    await page.locator('.saved-link').waitFor();
    assert.equal((await getState(page)).settings.shortcuts[0].url, origin + '/quick');
    await page.getByRole('button', { name: 'Mola', exact: true }).click();
    assert.equal(await page.locator('#timer-time').textContent(), '05:00');
    await page.getByRole('button', { name: 'Bir dakika ekle' }).click();
    assert.equal(await page.locator('#timer-time').textContent(), '06:00');
    await page.getByRole('button', { name: 'Sayacı başlat' }).click();
    await page.getByRole('button', { name: 'Sayacı duraklat' }).click();
    await page.getByRole('button', { name: 'Sıfırla' }).click();
    await page.locator("#new-task").click();
    await page.getByRole('textbox', { name: 'Yeni görev' }).fill('Aryel görev testi');
    await page.getByRole('button', { name: 'Görev ekle' }).click();
    await page.getByRole('checkbox', { name: 'Aryel görev testi' }).check();
    await until(async () => (await getState(page)).home.tasks[0]?.done, 'persistent dashboard task');
    await page.locator("#more-tools").click();
    await page.getByRole('link', { name: 'Adam Kool · Unsplash' }).waitFor();
    await page.getByRole('button', { name: 'Sonraki doğa fotoğrafı' }).click();
    await page.getByRole('link', { name: 'Intricate Explorer · Unsplash' }).waitFor();
    await page.getByRole('button', { name: 'Sonraki doğa fotoğrafı' }).click();
    await page.getByRole('link', { name: 'Ryan Milrad · Unsplash' }).waitFor();
    await until(() => page.locator('#nature-photo').evaluate(image => image.complete && image.naturalWidth > 0), 'packaged nature photo');
    await page.getByRole('button', { name: 'Arka plan yap' }).click();
    await until(async () => (await getState(page)).settings.wallpaper === 'waterfall', 'Unsplash photo wallpaper');
    await page.locator('#home-backdrop img[src="forest-waterfall.webp"]').waitFor();
    await page.getByRole('button', { name: 'Gizle', exact: true }).click();
    await page.locator('#dashboard-tools').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Göster', exact: true }).click();
    await page.locator('#dashboard-tools').waitFor();
    checked('home shows four starting links, live clock cities, a controllable timer, durable tasks, and an applied background');

    const programs = page.locator('#home-programs');
    assert.equal(await programs.locator('.program-card:visible').count(), 9);
    await page.getByRole('button', { name: 'Tasarım', exact: true }).click();
    assert.equal(await programs.locator('.program-card:visible').count(), 4);
    const programSearch = page.getByRole('searchbox', { name: 'Program ara' });
    await programSearch.fill('gorsel psd');
    assert.equal(await programs.locator('.program-card:visible').count(), 1);
    const photoFavorite = page.getByRole('button', { name: 'Photopea favorisi' });
    await photoFavorite.click();
    await until(async () => await photoFavorite.getAttribute('aria-pressed') === 'true', 'favorite program selected');
    await page.getByRole('button', { name: 'Favoriler', exact: true }).click();
    await programSearch.fill('');
    assert.equal(await programs.locator('.program-card:visible').count(), 1);
    await page.getByRole('button', { name: /^Photopea Görsel/ }).waitFor();
    await programSearch.fill('sonuç yok');
    await page.getByRole('status').filter({ hasText: 'Eşleşen program bulunamadı.' }).waitFor();
    await programSearch.fill('');
    await page.getByRole('button', { name: 'Tümü', exact: true }).click();
    assert.deepEqual((await getState(page)).settings.programFavorites, ['photopea']);
    await programs.screenshot({ path: path.join(testOutput, 'program-catalog.png'), animations: 'disabled' });
    const enginePath = path.join(profileRoot, 'profiles', 'default', 'engine');
    const programFixture = origin + '/program-fixture';
    await browser.evaluate(({ session }, { enginePath, programFixture }) => {
      session.fromPath(enginePath).webRequest.onBeforeRequest({ urls: ['https://www.photopea.com/*'] },
        (_details, callback) => callback({ redirectURL: programFixture }));
    }, { enginePath, programFixture });
    const originalTab = (await getState(page)).active.id;
    await page.getByRole('button', { name: /^Photopea Görsel/ }).click();
    const launchedProgram = await readyAt(page, programFixture);
    assert.notEqual(launchedProgram.id, originalTab);
    await command(page, 'tab.close', { id: launchedProgram.id });
    await page.locator('#home').waitFor();
    await browser.evaluate(({ session }, enginePath) => session.fromPath(enginePath).webRequest.onBeforeRequest(null), enginePath);
    checked('ready web apps are searchable, grouped by category and can be favorited in the profile');

    const enginePicker = page.getByLabel('Adres çubuğu arama motoru');
    await page.locator('#address').fill('aryel arama denemesi');
    await enginePicker.selectOption('bing');
    assert.equal(await page.locator('#address').inputValue(), 'aryel arama denemesi');
    await until(async () => (await getState(page)).settings.search === 'bing', 'default search engine');
    await until(async () => (await page.getByLabel('Yeni sekme arama motoru').inputValue()) === 'bing', 'new-tab search picker');
    await browser.evaluate(({ session }, { enginePath, destination }) => {
      const web = session.fromPath(enginePath);
      web.webRequest.onBeforeRequest({ urls: ['https://www.bing.com/*'] }, (details, callback) => {
        const search = new URL(details.url);
        const redirectURL = search.pathname === '/search' && search.searchParams.get('q') === 'aryel arama denemesi'
          ? destination : undefined;
        callback(redirectURL ? { redirectURL } : { cancel: true });
      });
    }, { enginePath, destination: origin + '/second' });
    await page.locator('#address').press('Enter');
    await readyAt(page, origin + '/second');
    await browser.evaluate(({ session }, enginePath) => session.fromPath(enginePath).webRequest.onBeforeRequest(null), enginePath);
    await page.locator('#home-button').click();
    await page.locator('#home').waitFor();
    checked('address search keeps its draft and submits to the selected engine, with both selectors in sync');

    const oldTab = (await getState(page)).active.id;
    for (let i = 0; i < 4; i++) await command(page, 'tab.new');
    await page.locator('#tabs .tab').nth(4).waitFor();
    await delay(220);
    const motion = await page.evaluate(async () => {
      const tabs = [...document.querySelectorAll('#tabs .tab')];
      const rects = tabs.map(tab => tab.getBoundingClientRect());
      const start = performance.now();
      const samples = [];
      window.aryel.command('tab.close', { id: tabs[1].dataset.id });
      while (performance.now() - start < 320) {
        await new Promise(requestAnimationFrame);
        samples.push([tabs[0], tabs[2], tabs[3], tabs[4]].map(tab => tab.getBoundingClientRect().left));
      }
      return {
        firstMaxDelta: Math.max(...samples.map(sample => Math.abs(sample[0] - rects[0].left))),
        rightMaxJump: Math.max(...samples.map(sample => sample[1] - rects[2].left)),
        lastMove: rects[2].left - samples.at(-1)[1]
      };
    });
    assert.ok(motion.firstMaxDelta < 2, JSON.stringify(motion));
    assert.ok(motion.rightMaxJump < 2, JSON.stringify(motion));
    assert.ok(motion.lastMove > 100, JSON.stringify(motion));
    for (const tab of (await getState(page)).tabs.filter(item => item.id !== oldTab)) {
      await command(page, 'tab.close', { id: tab.id });
    }
    await page.locator('#tabs .tab[aria-current="true"][data-id="' + oldTab + '"]').waitFor();
    checked('closing a middle tab leaves earlier tabs stationary and moves later tabs left');

    const first = origin + '/first';
    const second = origin + '/second';
    const popup = origin + '/popup';
    await go(page, first);
    let web = await target(first);
    assert.equal(await web.title(), 'Aryel test first');
    assert.equal(await web.locator('h1').textContent(), 'Aryel test first');
    await until(async () => (await getState(page)).tabs.some(tab => tab.favicon.startsWith('data:image/png')), 'favicon');
    checked('real Chromium navigation, content rendering, title, and favicon');

    assert.deepEqual(await web.evaluate(() => ({ bridge: typeof window.aryel, node: typeof window.require, process: typeof window.process })),
      { bridge: 'undefined', node: 'undefined', process: 'undefined' });
    assert.equal(await browser.evaluate(({ webContents }, url) =>
      webContents.getAllWebContents().find(contents => contents.getURL() === url).getLastWebPreferences().sandbox, first), true);
    assert.equal(await browser.evaluate(({ app }) => app.commandLine.hasSwitch('no-sandbox')), false);
    await clickFixture(first, '#unsafe');
    assert.equal((await getState(page)).active.url, first);
    await page.locator('#address').fill('javascript:alert(1)');
    await page.locator('#address').press('Enter');
    await until(async () => (await page.locator('#toast').textContent()).includes('engellendi'), 'blocked URI');
    assert.equal((await getState(page)).active.url, first);
    checked('ordinary pages have no privileged bridge, and restricted navigation is blocked');

    await clickFixture(first, '#to-second');
    await readyAt(page, second);
    await page.locator('#back').click();
    await readyAt(page, first);
    await page.locator('#forward').click();
    await readyAt(page, second);
    await page.locator('#back').click();
    await readyAt(page, first);
    await page.locator('#reload').click();
    await readyAt(page, first);
    const hardReload = web.waitForEvent('domcontentloaded');
    await nativeKey(first, 'F5', true);
    await hardReload;
    await readyAt(page, first);
    const pending = origin + '/delay';
    assert.equal(await command(page, 'navigate', { value: pending }), 'web');
    await until(async () => (await getState(page)).active.loading, 'start loading');
    await page.locator('#reload').click();
    await readyAt(page, first);
    checked('back, forward, reload and stop preserve the active page');

    web = await target(first);
    await nativeKey(first, 'f', true);
    await page.locator('#find-input').waitFor();
    await page.locator('#find-input').fill('needle');
    await until(async () => (await getState(page)).find?.matches === 2, 'find matches');
    await page.locator('#find-next').click();
    await until(async () => (await getState(page)).find?.ordinal === 2, 'next find match');
    await page.locator('#find-close').click();
    await command(page, 'page.zoom', { delta: 10 });
    assert.equal((await getState(page)).active.zoom, 110);
    await command(page, 'page.zoom', { delta: 0 });
    assert.equal((await getState(page)).active.zoom, 100);
    checked('page find, next match and zoom');

    await nativeKey(first, 'F11');
    await until(async () => (await getState(page)).fullscreen, 'enter fullscreen');
    await until(physicalFullscreen, 'native fullscreen size');
    await page.locator('#chrome').waitFor();
    assert.equal((await getState(page)).pageFullscreen, false);
    assert.equal(await web.evaluate(() => Boolean(document.fullscreenElement)), false);
    await nativeKey(first, 'F11');
    await until(async () => !(await getState(page)).fullscreen, 'exit fullscreen');
    await until(async () => !await physicalFullscreen(), 'windowed native size');
    await page.locator('#chrome').waitFor();
    checked('native F11 enters and exits fullscreen');

    await clickFixture(first, '#webfullscreen');
    await until(async () => (await getState(page)).pageFullscreen && await physicalFullscreen(), 'page fullscreen');
    await page.locator('#chrome').waitFor({ state: 'hidden' });
    await until(async () => web.evaluate(() => Boolean(document.fullscreenElement)), 'page fullscreen element');
    await nativeKey(first, 'F11');
    await until(async () => !(await getState(page)).fullscreen && !await physicalFullscreen(), 'F11 leaves site fullscreen');
    await until(async () => !await web.evaluate(() => Boolean(document.fullscreenElement)), 'site element exits fullscreen');
    await nativeKey(first, 'F11');
    await until(physicalFullscreen, 'native fullscreen before address focus');
    await nativeKey(first, 'l', true);
    await page.locator('#chrome').waitFor();
    await until(() => page.locator('#address').evaluate(input => document.activeElement === input), 'address focus during fullscreen');
    assert.equal((await getState(page)).fullscreen, true);
    await nativeKey(first, 'F11');
    await until(async () => !await physicalFullscreen(), 'native fullscreen is restored');
    await command(page, 'navigate.focus-page');
    checked('F11 exits site fullscreen and keeps the native full screen address bar available');

    await clickFixture(first, '#webfullscreen');
    await until(async () => (await getState(page)).pageFullscreen && await physicalFullscreen(), 'enter video fullscreen again');
    await browser.evaluate(({ webContents }, url) => {
      const contents = webContents.getAllWebContents().find(item => item.getURL() === url);
      // Reproduce the Windows symptom where Chromium exits before Electron notifies the host.
      contents.removeAllListeners('leave-html-full-screen');
    }, first);
    await web.evaluate(() => document.exitFullscreen());
    await until(async () => !(await getState(page)).pageFullscreen && !await physicalFullscreen(), 'player exits without Electron leave callback');
    await page.locator('#address').waitFor();
    await clickFixture(first, '#webfullscreen');
    await until(async () => (await getState(page)).pageFullscreen, 'enter video fullscreen for Escape');
    await nativeKey(first, 'Escape');
    await until(async () => !(await getState(page)).pageFullscreen && !await physicalFullscreen(), 'Escape restores the browser');
    await page.locator('#address').waitFor();
    checked('player controls and Escape restore the browser chrome even when Electron omits the fullscreen exit event');

    await browser.evaluate(({ webContents }, url) => {
      const contents = webContents.getAllWebContents().find(item => item.getURL() === url);
      return contents.executeJavaScriptInIsolatedWorld(901, [{
        code: 'document.addEventListener("fullscreenchange", e => e.stopImmediatePropagation(), true); true'
      }]);
    }, first);
    await nativeKey(first, 'f');
    await until(async () => (await getState(page)).pageFullscreen && await physicalFullscreen(), 'player F enters fullscreen');
    await nativeKey(first, 'f');
    await until(async () => !(await getState(page)).pageFullscreen && !await physicalFullscreen(), 'player F exits without exit events');
    await page.locator('#address').waitFor();
    const siteButton = await web.locator('#site-home').boundingBox();
    const nativeView = () => browser.evaluate(({ BrowserWindow }, url) => {
      const parent = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'aryel://chrome/index.html');
      const view = parent.contentView.children.find(child => child.webContents?.getURL() === url && child.getVisible());
      return { parent: parent.getContentBounds(), view: view?.getBounds() };
    }, first);
    const { parent, view } = await until(async () => {
      const geometry = await nativeView();
      const top = await page.locator('#stage').evaluate(stage => stage.getBoundingClientRect().top);
      return geometry.view?.y === Math.floor(top) && top > 60 && geometry;
    }, 'native web view restores input bounds beneath toolbar');
    if (process.platform === 'linux' && process.env.DISPLAY) {
      const click = spawnSync('python3', ['-c', [
        'import ctypes as c, sys',
        'x=c.CDLL("libX11.so.6"); xt=c.CDLL("libXtst.so.6")',
        'x.XOpenDisplay.restype=c.c_void_p; d=c.c_void_p(x.XOpenDisplay(None)); assert d.value',
        'xt.XTestFakeMotionEvent(d,-1,int(sys.argv[1]),int(sys.argv[2]),0)',
        'xt.XTestFakeButtonEvent(d,1,1,0); xt.XTestFakeButtonEvent(d,1,0,0); x.XSync(d,0)'
      ].join('\n'), String(Math.round(parent.x + view.x + siteButton.x + siteButton.width / 2)),
      String(Math.round(parent.y + view.y + siteButton.y + siteButton.height / 2))], { encoding: 'utf8' });
      assert.equal(click.status, 0, click.stderr);
    } else await web.locator('#site-home').click();
    await web.getByText('Activated', { exact: true }).waitFor();
    await page.locator('#menu-button').click();
    await page.getByRole('button', { name: 'Fixler', exact: true }).click();
    await page.getByText('Site tıklama alanını yenile', { exact: true }).waitFor();
    await page.locator('.settings-card').filter({ hasText: 'Site tıklama alanını yenile' }).getByRole('button', { name: 'Uygula' }).click();
    await page.locator('#side-panel').waitFor({ state: 'hidden' });
    checked('F toggles player fullscreen, restores Chrome on silent exit, and preserves native button clicks and the fixes panel');

    await clickFixture(first, '#sign-in');
    const opener = await target(first);
    await opener.locator('#sign-in-result').getByText('signed-in').waitFor();
    await until(async () => {
      const snapshot = await getState(page);
      return snapshot.tabs.length === 1 && snapshot.active.url === first;
    }, 'sign-in popup closes and selects its opener');
    assert.ok(!(await getState(page)).recent.some(item => item.url === origin + '/sign-in-return'));
    checked('redirected sign-in popup supplies the result to the opener, closes itself and keeps Aryel responsive');

    await clickFixture(first, '#popup');
    await readyAt(page, popup);
    assert.equal((await getState(page)).tabs.length, 2);
    const tabId = (await getState(page)).active.id;
    await command(page, 'tab.pin', { id: tabId });
    assert.equal((await getState(page)).tabs[0].id, tabId);
    await command(page, 'tab.duplicate', { id: tabId });
    assert.equal((await getState(page)).tabs.length, 3);
    const duplicateId = (await getState(page)).active.id;
    await page.locator('#new-tab').click();
    const homeId = (await getState(page)).active.id;
    await command(page, 'tab.move', { id: homeId, target: duplicateId });
    assert.ok((await getState(page)).tabs.findIndex(entry => entry.id === homeId) <
      (await getState(page)).tabs.findIndex(entry => entry.id === duplicateId));
    await command(page, 'tab.close', { id: duplicateId });
    await command(page, 'tab.reopen');
    assert.equal((await getState(page)).active.url, popup);
    checked('real target=_blank popup, new tabs, pin, reorder, duplicate, close, and reopen');

    const firstId = (await getState(page)).tabs.find(entry => entry.title === 'Aryel test first').id;
    await command(page, 'tab.select', { id: firstId });
    await readyAt(page, first);
    await page.locator('#star').click();
    await until(async () => (await getState(page)).active.bookmark, 'bookmark saved on page');
    assert.equal(await page.locator('#side-panel').isHidden(), true);
    await page.locator('#bookmark-bar .home-bookmark img').waitFor();
    await page.locator('#bookmark-bar').getByRole('button', { name: 'Yer imleri' }).click();
    const bookmarked = await command(page, 'library.list', { section: 'bookmarks' });
    assert.equal(bookmarked.entries[0].url, first);
    assert.match(bookmarked.entries[0].icon, /^data:image\/png/);
    await page.locator('.bookmark-list .bookmark-icon img').waitFor();
    await page.locator('.bookmark-list').getByRole('button', { name: 'Düzenle', exact: true }).click();
    await page.locator('.editor').waitFor();
    await page.locator('.editor').getByRole('textbox', { name: 'Ad', exact: true }).fill('Fixture bookmark');
    await page.locator('.editor').getByRole('button', { name: 'Kaydet' }).click();
    await until(async () => (await command(page, 'library.list', { section: 'bookmarks' })).entries[0]?.title === 'Fixture bookmark', 'edited bookmark');
    await page.locator('#close-panel').click();
    await page.locator('#bookmark-bar').getByRole('button', { name: 'Fixture bookmark' }).waitFor();
    await page.locator('#site-pin').click();
    await page.locator('#panel-title').getByText('Sabit siteler').waitFor();
    const pinned = (await getState(page)).pins;
    assert.equal(pinned[0].url, first);
    await page.locator('#close-panel').click();
    checked('one-click bookmark saves in place, with its logo in the bar and library');
    await command(page, 'split.set', { mode: 'equal' });
    await until(async () => (await getState(page)).split?.slots.filter(Boolean).length === 2, 'two split web pages');
    await page.locator('#split-region [data-pane-tab]').first().waitFor();
    await until(() => browser.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.filter(view => view.webContents && view.getVisible()).length >= 2), 'two visible site views');
    await command(page, 'split.set', { mode: 'off' });
    await page.locator('#split-region').waitFor({ state: 'hidden' });
    checked('split tabs display multiple live web contents and can return to the normal view');
    const stageGeometry = () => page.locator('#stage').evaluate(element => element.getBoundingClientRect().toJSON());
    const address = page.locator('#address');
    const overlayBookmark = await command(page, 'bookmarks.save', {
      title: 'Address overlay destination', url: origin + '/first?address-overlay'
    });
    await page.locator('#side-panel').waitFor({ state: 'hidden' });
    const webLayout = await stageGeometry();
    await address.fill('Address overlay destination');
    const suggestionOverlay = await target('aryel://chrome/address-popup.html');
    const overlayOption = suggestionOverlay.getByRole('option', { name: /Address overlay destination/ });
    await overlayOption.waitFor();
    const popupBounds = () => browser.evaluate(({ BrowserWindow }) => {
      const popup = BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === 'aryel://chrome/address-popup.html');
      return popup?.isVisible() ? popup.getContentBounds() : null;
    });
    const overlayBounds = await until(popupBounds, 'visible suggestion popup above the website');
    assert.deepEqual(await stageGeometry(), webLayout);
    assert.equal(await address.evaluate(input => document.activeElement === input && document.hasFocus()), true);
    await address.press('ArrowDown');
    await until(async () => await overlayOption.getAttribute('aria-selected') === 'true', 'keyboard selection in suggestion overlay');
    await address.press('Escape');
    await until(async () => !await popupBounds(), 'Escape dismisses the suggestion popup');
    assert.deepEqual(await stageGeometry(), webLayout);
    await address.fill('Address overlay destination');
    await until(popupBounds, 'suggestion popup opens again');
    if (process.platform === 'linux' && process.env.DISPLAY) {
      const nativeClick = spawnSync('python3', ['-c', [
        'import ctypes as c, sys',
        'x=c.CDLL("libX11.so.6"); xt=c.CDLL("libXtst.so.6")',
        'x.XOpenDisplay.restype=c.c_void_p; d=c.c_void_p(x.XOpenDisplay(None)); assert d.value',
        'xt.XTestFakeMotionEvent(d, -1, int(sys.argv[1]), int(sys.argv[2]), 0)',
        'xt.XTestFakeButtonEvent(d, 1, 1, 0); xt.XTestFakeButtonEvent(d, 1, 0, 0); x.XSync(d, 0)'
      ].join('\n'), String(overlayBounds.x + 30), String(overlayBounds.y + 16)], { encoding: 'utf8' });
      assert.equal(nativeClick.status, 0, nativeClick.stderr);
    } else {
      await overlayOption.click();
    }
    await readyAt(page, origin + '/first?address-overlay');
    await until(async () => !await popupBounds(), 'suggestion click closes the overlay');
    await page.locator('#new-tab').click();
    await page.locator('#home').waitFor();
    const homeTab = (await getState(page)).active.id;
    const homeLayout = await stageGeometry();
    const dashboard = page.locator('.dashboard');
    const homeTop = await dashboard.evaluate(element => element.getBoundingClientRect().top);
    await address.fill('Fixture book');
    await page.getByRole('option', { name: /Fixture bookmark/ }).waitFor();
    assert.deepEqual(await stageGeometry(), homeLayout);
    assert.equal(await dashboard.evaluate(element => element.getBoundingClientRect().top), homeTop);
    await address.press('ArrowDown');
    assert.equal(await address.getAttribute('aria-activedescendant'), 'suggestion-0');
    await address.press('Enter');
    await readyAt(page, first);
    await command(page, 'tab.close', { id: homeTab });
    await go(page, first);
    await command(page, 'bookmarks.delete', { id: overlayBookmark.id });
    checked('address suggestions overlay home and live pages without moving them and accept mouse and keyboard selection');
    await page.locator('#menu-button').click();
    await page.locator('#panel-body').getByRole('button', { name: /^Geçmiş/ }).click();
    await page.getByRole('searchbox', { name: 'Geçmişte ara' }).fill('test second');
    await page.locator('#panel-body .row-title').filter({ hasText: 'Aryel test second' }).first().waitFor();
    assert.ok((await command(page, 'library.list', { section: 'history', query: 'test second', range: 'today' })).total >= 1);
    const history = await command(page, 'library.list', { section: 'history', query: 'test second' });
    await command(page, 'history.delete', { id: history.entries[0].id });
    assert.equal((await command(page, 'library.list', { section: 'history', query: 'test second' })).total, history.total - 1);
    await page.locator('#close-panel').click();
    checked('bookmarks and edits, local suggestions, history search, date filter and removal');

    const downloadWindows = browser.windows().length;
    await clickFixture(first, '#file');
    await page.locator('#downloads-button').click();
    await page.locator('#panel-body').getByText('fixture.txt', { exact: true }).waitFor();
    await until(async () => (await command(page, 'library.list', { section: 'downloads' })).entries[0]?.status === 'completed', 'completed download');
    assert.equal(await fs.readFile(path.join(downloads, 'fixture.txt'), 'utf8'), payload);
    assert.equal(browser.windows().length, downloadWindows);
    await page.locator('#close-panel').click();
    await clickFixture(first, '#slow');
    await page.locator('#downloads-button').click();
    await page.locator('#panel-body').getByRole('button', { name: 'İndirmeyi iptal et' }).waitFor();
    await until(async () => (await command(page, 'library.list', { section: 'downloads' })).entries[0]?.received > 0, 'bytes in progress');
    await page.locator('#panel-body').getByRole('button', { name: 'İndirmeyi iptal et' }).click();
    await until(async () => (await command(page, 'library.list', { section: 'downloads' })).entries[0]?.status === 'cancelled', 'cancelled download');
    assert.deepEqual(await fs.readdir(downloads), ['fixture.txt']);
    await page.locator('#close-panel').click();
    checked('download saves without a storage prompt and preserves progress and cancellation');

    await page.locator('#menu-button').click();
    await page.locator('#panel-body').getByRole('button', { name: 'Ayarlar' }).click();
    await page.getByLabel('Tema', { exact: true }).selectOption('light');
    await page.getByLabel('Hareket', { exact: true }).selectOption('reduced');
    await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'light' &&
      document.documentElement.dataset.motion === 'reduced'), 'theme and motion');
    const themedSite = await target(first);
    await themedSite.emulateMedia({ colorScheme: null });
    await themedSite.waitForFunction(() => matchMedia('(prefers-color-scheme: light)').matches);
    await page.getByLabel('Tema', { exact: true }).selectOption('dark');
    await themedSite.waitForFunction(() => matchMedia('(prefers-color-scheme: dark)').matches);
    await page.getByLabel('Tema', { exact: true }).selectOption('light');
    await page.screenshot({ path: path.join(testOutput, 'settings-light.png'), animations: 'disabled' });
    await page.getByRole('button', { name: 'Şeffaf', exact: true }).click();
    await until(async () => (await getState(page)).settings.style === 'transparent', 'transparent theme selection');
    const supportsBackdrop = (await getState(page)).desktopBackdropSupported;
    assert.equal((await getState(page)).desktopBackdrop, supportsBackdrop);
    await page.waitForFunction(supported => document.documentElement.dataset.desktopBackdrop === String(supported), supportsBackdrop);
    assert.match(await page.locator('#stage').evaluate(el => getComputedStyle(el).backgroundColor), /rgb\(255, 255, 255\)/);
    await page.getByRole('button', { name: 'Claymorphism', exact: true }).click();
    await until(async () => !(await getState(page)).desktopBackdrop && (await getState(page)).settings.style === 'clay', 'leave desktop backdrop');
    await page.locator('#close-panel').click();
    assert.equal((await getState(page)).settings.motion, 'reduced');
    checked('light and dark theme reach loaded sites, and reduced motion is saved in settings');

    await browser.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = (...args) => {
        if (args[1]?.title === 'Eklenti klasörünü seç') {
          dialog.showOpenDialog = original;
          return Promise.resolve({ canceled: false, filePaths: [folder] });
        }
        return original(...args);
      };
    }, unpacked);
    await allowDialog('Eklentiyi yükle');
    await page.locator('#extensions-button').click();
    await page.locator('.extension-card').first().waitFor();
    assert.ok(await page.evaluate(() => document.querySelector('.extension-card').getBoundingClientRect().top -
      document.querySelector('.extensions-content > button').getBoundingClientRect().bottom >= 10));
    await page.getByRole('button', { name: 'Klasörden yükle' }).click();
    const installed = await until(async () => (await command(page, 'extensions.list'))
      .find(entry => entry.name === 'Aryel Test Eklentisi' && entry.active), 'extension installed');
    assert.equal(installed.name, 'Aryel Test Eklentisi');
    assert.equal(installed.options, true);
    await page.getByRole('button', { name: 'Eklentiyi aç', exact: true }).click();
    const extensionTab = await until(async () => {
      const active = (await getState(page)).active;
      return active.url.startsWith('chrome-extension://') && !active.loading && !active.error && active;
    }, 'open extension action page');
    const extensionWeb = await target(extensionTab.url);
    assert.equal(await extensionWeb.locator('h1').textContent(), 'Action page');
    assert.deepEqual(await extensionWeb.evaluate(() => ({ bridge: typeof window.aryel, node: typeof window.require,
      runtime: typeof chrome.runtime.id })), { bridge: 'undefined', node: 'undefined', runtime: 'string' });
    await command(page, 'tab.close', { id: extensionTab.id });
    await readyAt(page, first);
    await command(page, 'navigate.reload');
    web = await target(first);
    await until(async () => (await web.evaluate(() => document.documentElement.dataset.aryelExtension)) === 'enabled', 'content script');
    await page.locator('#extensions-button').click();
    const fixtureExtension = page.locator('.extension-card').filter({ hasText: 'Aryel Test Eklentisi' });
    await fixtureExtension.getByRole('button', { name: 'Devre dışı bırak', exact: true }).click();
    await until(async () => (await command(page, 'extensions.list')).find(entry => entry.id === installed.id)?.enabled === false, 'extension disabled');
    await command(page, 'navigate.reload');
    await readyAt(page, first);
    await until(async () => !await web.evaluate(() => document.documentElement.dataset.aryelExtension), 'content script removed');
    await fixtureExtension.getByRole('button', { name: 'Etkinleştir', exact: true }).click();
    await until(async () => (await command(page, 'extensions.list')).find(entry => entry.id === installed.id)?.active, 'extension reenabled');
    await page.locator('#close-panel').click();
    await fs.rm(unpacked, { recursive: true });
    checked('local extension installs, injects an actual content script, opens a sandboxed action, disables and re-enables');

    const vaultMode = await installTestCodec();
    const login = origin + '/login-fixture';
    const dummyPassword = 'Fixture-only••Password_739';
    const updatedFixturePassword = 'New-only-test-Password_942!';
    await go(page, login);
    await page.locator('#menu-button').click();
    await page.getByRole('button', { name: 'Şifre yöneticisi', exact: true }).click();
    await page.getByRole('button', { name: 'Şifre ekle' }).click();
    const entryForm = page.locator('.editor');
    await entryForm.getByLabel('Kullanıcı adı').fill('fixture@example.invalid');
    await entryForm.getByLabel('Şifre', { exact: true }).fill(dummyPassword);
    await entryForm.getByRole('button', { name: 'Kaydet' }).click();
    const vault = await until(async () => {
      const result = await command(page, 'passwords.list');
      return result?.entries?.length ? result.entries[0] : false;
    }, 'password saved');
    assert.equal(vault.origin, origin);
    assert.equal(Object.hasOwn(vault, 'password'), false);
    const vaultPath = path.join(profileRoot, 'test-documents', '.aryel', 'passwords.aryel');
    const ciphertext = await fs.readFile(vaultPath);
    assert.ok(ciphertext.subarray(0, 14).toString().startsWith('ARYEL-VAULT-1'));
    assert.ok(!ciphertext.includes(Buffer.from(dummyPassword)));
    assert.ok(!ciphertext.includes(Buffer.from('fixture@example.invalid')));
    await page.getByRole('button', { name: 'Bu siteye doldur' }).click();
    const loginPage = await target(login);
    await until(async () => (await loginPage.locator('input[name="password"]').inputValue()) === dummyPassword, 'origin-locked fill');
    assert.equal(await loginPage.locator('input[name="username"]').inputValue(), 'fixture@example.invalid');
    await allowDialog('Şifreyi güncelle');
    await loginPage.locator('input[name="password"]').fill('');
    await loginPage.locator('input[name="password"]').pressSequentially(updatedFixturePassword);
    await loginPage.getByRole('button', { name: 'Sign in' }).click();
    await until(async () => (await command(page, 'passwords.reveal', { id: vault.id })).password === updatedFixturePassword,
      'signed-in password is updated after user confirmation');
    await readyAt(page, login);
    await page.getByRole('button', { name: 'Bu sitenin şifreleri' }).click();
    await page.getByRole('button', { name: 'Bu siteye doldur' }).click();
    await until(async () => await loginPage.locator('input[name="password"]').inputValue() === updatedFixturePassword,
      'address bar password chooser fills the saved login');
    await allowDialog('Şifreyi kaydet');
    await loginPage.locator('input[name="username"]').fill('another@example.invalid');
    await loginPage.locator('input[name="password"]').fill('');
    await loginPage.locator('input[name="password"]').pressSequentially('New-sign-in-test-482');
    await loginPage.getByRole('button', { name: 'Sign in' }).click();
    const addedLogin = await until(async () => (await command(page, 'passwords.list')).entries
      .find(item => item.username === 'another@example.invalid'), 'new sign-in is saved after user confirmation');
    await allowDialog('Şifreyi sil');
    await command(page, 'passwords.delete', { id: addedLogin.id });
    await go(page, first);
    await go(page, login);
    const automatic = await target(login);
    await until(async () => await automatic.locator('input[name="password"]').inputValue() === updatedFixturePassword,
      'automatic fill on the matching foreground page');
    await automatic.locator('input[name="password"]').fill('');
    await automatic.locator('input[name="password"]').pressSequentially('manual-local-value');
    await delay(260);
    assert.equal(await automatic.locator('input[name="password"]').inputValue(), 'manual-local-value');
    for (const suffix of ['get', 'cross', 'hidden', 'new']) {
      const blocked = origin + '/login-' + suffix;
      await go(page, blocked);
      const form = await target(blocked);
      await delay(240);
      assert.equal(await form.locator('input[type="password"]').inputValue(), '', suffix);
    }
    const other = await command(page, 'passwords.save', { origin, username: 'other-account', password: 'Second-fixture-only' });
    await go(page, login);
    await delay(240);
    const multiple = await target(login);
    assert.equal(await multiple.locator('input[name="password"]').inputValue(), '');
    await multiple.locator('input[name="username"]').pressSequentially('OTHER-ACCOUNT');
    await until(async () => await multiple.locator('input[name="password"]').inputValue() === 'Second-fixture-only',
      'automatic fill chooses the account specified in the form');
    await allowDialog('Şifreyi sil');
    await command(page, 'passwords.delete', { id: other.id });
    await command(page, 'settings.update', { key: 'autofillPasswords', value: false });
    await go(page, first);
    await go(page, login);
    await delay(240);
    assert.equal(await (await target(login)).locator('input[name="password"]').inputValue(), '');
    await command(page, 'settings.update', { key: 'autofillPasswords', value: true });
    await go(page, 'about:blank');
    assert.equal((await command(page, 'passwords.fill', { id: vault.id })).status, 'wrong-site');
    await go(page, first);
    checked('password manager writes an encrypted .aryel file, keeps secrets out of list replies, fills only the matching site (' + vaultMode + ')');
    checked('submitted sign-ins prompt for saving and updating, and the address-bar chooser fills the site-specific login');
    checked('autofill matches one account, honors privacy settings and leaves hidden, cross-origin, GET and new-password forms untouched');

    const cookieName = 'aryel_persistence_fixture';
    await browser.evaluate(({ session }, { enginePath, cookieName }) => session.fromPath(enginePath).cookies.set({
      url: 'https://accounts.google.com/', name: cookieName, value: 'fixture', domain: '.google.com',
      path: '/', httpOnly: true, secure: true, sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + 3600
    }), { enginePath, cookieName });
    web = await target(first);
    await web.evaluate(() => { localStorage.setItem('scope', 'normal'); document.cookie = 'scope=normal; path=/'; });
    const privateEvent = browser.waitForEvent('window', { timeout: timeout });
    await command(page, 'window.private');
    const privatePage = await privateEvent;
    privatePage.setDefaultTimeout(timeout);
    await privatePage.locator('#private-badge').waitFor();
    await go(privatePage, origin + '/secret');
    const privateWeb = await target(origin + '/secret');
    assert.equal(await privateWeb.evaluate(() => localStorage.getItem('scope')), null);
    assert.equal(await privateWeb.evaluate(() => document.cookie), '');
    assert.equal(await privateWeb.evaluate(() => document.documentElement.dataset.aryelExtension), undefined);
    assert.equal((await command(privatePage, 'passwords.list')).status, 'unavailable');
    const privateGoogle = await browser.evaluate(({ webContents }, name) => {
      const view = webContents.getAllWebContents().find(contents => contents.getURL().endsWith('/secret'));
      return view.session.cookies.get({ url: 'https://accounts.google.com/', name });
    }, cookieName);
    assert.deepEqual(privateGoogle, []);
    await privateWeb.evaluate(() => { localStorage.setItem('scope', 'private'); document.cookie = 'scope=private; path=/'; });
    assert.equal(await web.evaluate(() => localStorage.getItem('scope')), 'normal');
    assert.equal((await command(page, 'library.list', { section: 'history', query: '/secret' })).total, 0);
    assert.equal((await command(privatePage, 'library.list', { section: 'history', query: '/secret' })).total, 1);
    await closeWindow(privatePage);
    checked('private window uses separate cookies and storage and keeps history out of the normal profile');

    const profileEvent = browser.waitForEvent('window', { timeout });
    await command(page, 'profile.create', { name: 'Test profili' });
    const profilePage = await profileEvent;
    profilePage.setDefaultTimeout(timeout);
    await profilePage.getByRole('button', { name: 'Şimdilik atla' }).click();
    await profilePage.locator('#home').waitFor();
    assert.equal((await getState(profilePage)).settings.shortcuts.length, 0);
    await go(profilePage, origin + '/secret');
    const profileWeb = await target(origin + '/secret');
    assert.equal(await profileWeb.evaluate(() => localStorage.getItem('scope')), null);
    assert.equal(await profileWeb.evaluate(() => document.cookie), '');
    assert.equal((await command(profilePage, 'library.list', { section: 'bookmarks' })).total, 0);
    await closeWindow(profilePage);
    await command(page, 'profile.open', { id: 'default' });
    checked('persistent profiles have separate cookies, local storage and bookmarks');

    await go(page, 'https://example.com/');
    const publicPage = await target('https://example.com/');
    assert.match(await publicPage.title(), /Example Domain/);
    assert.equal((await getState(page)).active.encrypted, true);
    checked('public HTTPS site loads with a verified connection');

    const permissionUrl = origin + '/permission';
    await go(page, permissionUrl);
    await command(page, 'settings.update', { key: 'permissionMode', value: 'block' });
    await clickFixture(permissionUrl, '#request');
    let permissionPage = await target(permissionUrl);
    await until(async () => (await permissionPage.locator('#result').textContent()) === 'denied', 'global permission block');
    await command(page, 'settings.update', { key: 'permissionMode', value: 'ask' });
    await command(page, 'navigate.reload');
    await readyAt(page, permissionUrl);
    await browser.evaluate(({ dialog }) => {
      const original = dialog.showMessageBox;
      dialog.showMessageBox = (...args) => {
        if (args[1]?.title === 'Site izni') {
          dialog.showMessageBox = original;
          return Promise.resolve({ response: 2, checkboxChecked: false });
        }
        return original(...args);
      };
    });
    await clickFixture(permissionUrl, '#request');
    permissionPage = await target(permissionUrl);
    await until(async () => (await permissionPage.locator('#result').textContent()) === 'granted', 'site permission approval');
    const recorded = await command(page, 'library.list', { section: 'permissions', origin });
    assert.deepEqual(recorded.entries, [{ origin, kind: 'notifications', decision: 'allow' }]);
    await command(page, 'permission.remove', recorded.entries[0]);
    assert.deepEqual((await command(page, 'library.list', { section: 'permissions', origin })).entries, []);
    checked('site notification permission can be blocked, granted and revoked');

    const privateKey = path.join(home, 'fixture.key');
    const certificate = path.join(home, 'fixture.crt');
    const openssl = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', privateKey,
      '-out', certificate, '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-days', '1'],
      { encoding: 'utf8' });
    assert.equal(openssl.status, 0, openssl.error?.message);
    tlsServer = https.createServer({ key: await fs.readFile(privateKey), cert: await fs.readFile(certificate) },
      (_request, response) => response.end('This is not a trusted certificate'));
    const tlsPort = await listen(tlsServer);
    const tlsUrl = 'https://127.0.0.1:' + tlsPort + '/';
    await command(page, 'navigate', { value: tlsUrl });
    await until(async () => (await getState(page)).active.error?.code?.includes('CERT'), 'untrusted certificate');
    assert.equal((await getState(page)).active.encrypted, false);
    await page.getByRole('heading', { name: 'Güvenli bağlantı kurulamadı', exact: true }).waitFor();
    const refused = http.createServer();
    const refusedPort = await listen(refused);
    await new Promise(resolve => refused.close(resolve));
    await command(page, 'navigate', { value: 'http://127.0.0.1:' + refusedPort + '/' });
    await until(async () => (await getState(page)).active.error?.code === 'ERR_CONNECTION_REFUSED', 'connection failure');
    await page.locator('#error-page').waitFor();
    checked('invalid TLS is rejected and an unreachable server displays a useful error page');

    await go(page, first);
    await browser.evaluate(({ webContents }, url) =>
      webContents.getAllWebContents().find(contents => contents.getURL() === url).forcefullyCrashRenderer(), first);
    await until(async () => (await getState(page)).active.error?.code === 'ERR_RENDERER_CLOSED', 'renderer crash recovery state');
    await page.getByRole('button', { name: 'Yeniden dene' }).click();
    await readyAt(page, first);
    checked('a terminated page renderer can be reloaded from the error screen');

    const before = await getState(page);
    assert.equal(before.settings.theme, 'light');
    const metrics = await browser.evaluate(({ app }) => app.getAppMetrics().map(item => ({
      type: item.type, workingSetKiB: item.memory.workingSetSize, cpu: item.cpu.percentCPUUsage
    })));
    console.log('METRICS active browser processes', JSON.stringify(metrics));
    const ended = browser.waitForEvent('close', { timeout });
    await closeWindow(page);
    await ended;
    browser = null;

    const persisted = JSON.parse(await fs.readFile(path.join(profileRoot, 'profiles', 'default', 'browser.json'), 'utf8'));
    assert.ok(persisted.tabs.some(tab => tab.pinned));
    assert.ok(!persisted.history.some(entry => entry.url.endsWith('/secret')));
    assert.equal(persisted.bookmarks[0].title, 'Fixture bookmark');
    launched = await launch();
    page = launched.page;
    const restored = await readyAt(page, first);
    assert.equal(restored.title, 'Aryel test first');
    const after = await getState(page);
    assert.equal(after.tabs.length, before.tabs.length);
    assert.equal(after.settings.shortcuts[0].url, origin + '/quick');
    assert.equal(after.settings.theme, 'light');
    assert.equal(after.settings.motion, 'reduced');
    assert.equal(after.settings.search, 'bing');
    assert.equal(after.settings.style, 'clay');
    assert.equal(after.settings.wallpaper, 'waterfall');
    assert.deepEqual(after.settings.programFavorites, ['photopea']);
    assert.equal(after.pins[0].url, first);
    assert.equal((await command(page, 'library.list', { section: 'bookmarks' })).entries[0].title, 'Fixture bookmark');
    assert.equal((await command(page, 'library.list', { section: 'downloads' })).entries.find(item => item.name === 'fixture.txt').status, 'completed');
    const restoredContents = await browser.evaluate(({ webContents }) =>
      webContents.getAllWebContents().filter(contents => !contents.getURL().startsWith('aryel:')).length);
    assert.equal(restoredContents, 1);
    checked('restart restores pinned tabs, selected page, settings, bookmarks, and downloads, and initializes only the selected tab');

    const google = await browser.evaluate(({ session }, { enginePath, cookieName }) =>
      session.fromPath(enginePath).cookies.get({ url: 'https://accounts.google.com/', name: cookieName }),
    { enginePath, cookieName });
    assert.equal(google[0]?.value, 'fixture');
    assert.equal(google[0]?.httpOnly, true);
    assert.equal(google[0]?.secure, true);
    await installTestCodec();
    assert.equal((await command(page, 'passwords.reveal', { id: vault.id })).password, updatedFixturePassword);
    assert.ok((await command(page, 'extensions.list')).find(entry => entry.id === installed.id)?.active);
    web = await target(first);
    await until(async () => await web.evaluate(() => document.documentElement.dataset.aryelExtension), 'restored extension script');
    await allowDialog('Eklentiyi kaldır');
    await command(page, 'extensions.remove', { id: installed.id });
    assert.deepEqual((await command(page, 'extensions.list')).filter(entry => !entry.builtin), []);
    checked('restart retains a persistent Google cookie, reopens the encrypted vault and reloads managed extensions from disk');

    const firefoxExtension = path.join(home, 'firefox-ext');
    await fs.mkdir(firefoxExtension);
    await fs.writeFile(path.join(firefoxExtension, 'manifest.json'), JSON.stringify({
      manifest_version: 3, name: 'XPI Compatibility Fixture', version: '1.0',
      browser_specific_settings: { gecko: { id: 'fixture@example.invalid' } },
      content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['mark.js'] }]
    }));
    await fs.writeFile(path.join(firefoxExtension, 'mark.js'), 'document.documentElement.dataset.aryelXpi = "yes";');
    const xpi = path.join(home, 'fixture.xpi');
    assert.equal(spawnSync('zip', ['-q', xpi, 'manifest.json', 'mark.js'], { cwd: firefoxExtension }).status, 0);
    await chooseFile('Eklenti paketi seç', xpi);
    await allowDialog('Eklentiyi yükle');
    await page.locator('#extensions-button').click();
    await page.getByRole('button', { name: 'Chrome Web Store' }).waitFor();
    await page.getByRole('button', { name: 'Firefox Eklentileri' }).waitFor();
    await page.getByRole('button', { name: 'ZIP veya XPI' }).click();
    await until(async () => (await command(page, 'extensions.list')).find(entry => entry.name === 'XPI Compatibility Fixture')?.active, 'Firefox XPI loaded');
    await command(page, 'navigate.reload');
    await readyAt(page, first);
    web = await target(first);
    await until(async () => (await web.evaluate(() => document.documentElement.dataset.aryelXpi)) === 'yes', 'Firefox XPI content');
    await page.locator('#close-panel').click();
    checked('a compatible Firefox XPI installs in Chromium and injects code, and both store links are available');

    const sourceProfile = path.join(home, 'chrome-import');
    await fs.mkdir(sourceProfile);
    await fs.writeFile(path.join(sourceProfile, 'Bookmarks'), JSON.stringify({
      roots: { bookmark_bar: { type: 'folder', name: 'Chrome folder', children: [
        { type: 'url', name: 'Taşınan yer imi', url: origin + '/second' }
      ] } }
    }));
    const exportDir = path.join(home, 'password-exports');
    await fs.mkdir(exportDir);
    const credentialsFile = path.join(exportDir, 'firefox.csv');
    await fs.writeFile(credentialsFile,
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n' +
      '"https://example.org/","fixture-import","fixture-import-pw",,"https://example.org","fixture","0","0","0"\r\n');
    const secondExport = path.join(exportDir, 'other.csv');
    await fs.writeFile(secondExport, 'url,username,password\nhttps://example.net/,fixture-second,test-secret\n');
    await fs.writeFile(path.join(exportDir, 'unrelated.csv'), 'day,time\nMonday,06:00\n');
    await page.locator('#menu-button').click();
    await page.locator('#panel-body').getByRole('button', { name: 'Ayarlar' }).click();
    await page.locator('#panel-tools').getByRole('button', { name: 'Veri aktarımı' }).click();
    await page.getByRole('combobox', { name: 'Veri aktarılacak tarayıcı' }).selectOption('chrome');
    await chooseFile('Chrome profil klasörünü seç', sourceProfile);
    await page.getByRole('button', { name: 'Profilden aktar' }).click();
    await until(async () => (await command(page, 'library.list', { section: 'bookmarks' })).entries
      .some(item => item.title === 'Taşınan yer imi'), 'profile import bookmark');
    await page.getByRole('combobox', { name: 'Veri aktarılacak tarayıcı' }).selectOption('firefox');
    await page.getByText(/Firefox’ta about:logins/).waitFor();
    await chooseFile('Dışa aktarılan şifre CSV dosyalarını seç', [credentialsFile, secondExport]);
    await page.getByRole('button', { name: 'Şifre CSV dosyalarını seç' }).click();
    await until(async () => (await command(page, 'passwords.list')).entries.length === 3, 'encrypted password import from two CSVs');
    await page.getByRole('status').filter({ hasText: '2 şifre eklendi' }).waitFor();
    await chooseFile('Dışa aktarılan şifre CSV klasörünü seç', exportDir);
    await page.getByRole('button', { name: 'Şifre CSV klasörünü tara' }).click();
    await page.getByRole('status').filter({ hasText: '1 CSV dosyası atlandı' }).waitFor();
    assert.match(await page.getByRole('status').filter({ hasText: '2 CSV okundu' }).textContent(), /2 kayıt zaten kasada/);
    await page.locator('#close-panel').click();
    await page.locator('#home-button').click();
    await page.locator('#home').waitFor();
    await page.getByRole('button', { name: 'Özelleştir', exact: true }).click();
    await chooseFile('Arka plan görseli seç', path.join(root, 'assets', 'lake.webp'));
    await page.locator('#panel-body').getByRole('button', { name: 'Kendi görselim', exact: true }).click();
    await until(async () => (await getState(page)).settings.wallpaper === 'custom', 'custom image preference');
    await page.locator('#close-panel').click();
    await until(async () => (await page.locator('#home-backdrop img').getAttribute('src'))?.startsWith('data:image/webp'), 'custom wallpaper loaded');
    assert.equal(await page.getByRole('checkbox', { name: 'Aryel görev testi' }).isChecked(), true);
    checked('migration UI saves imported bookmarks and encrypted passwords, and custom wallpaper and tasks work');

    await command(page, 'settings.update', { key: 'motion', value: 'system' });
    const frames = await page.evaluate(async () => {
      const tab = document.querySelector('.tab:not(.closing)');
      const animation = tab.animate([{ opacity: 1 }, { opacity: 0.5 }, { opacity: 1 }], { duration: 450 });
      const values = [];
      let previous = performance.now();
      while (animation.playState !== 'finished') {
        const now = await new Promise(requestAnimationFrame);
        values.push(now - previous);
        previous = now;
      }
      values.shift();
      values.sort((a, b) => a - b);
      return { samples: values.length, medianMs: values[Math.floor(values.length / 2)] };
    });
    assert.ok(frames.samples >= 10);
    console.log('METRICS development Linux startup ms', { initial: coldMs, restored: launched.ms, animation: frames });
    const previewDir = path.join(home, 'preview-fixture');
    await fs.mkdir(previewDir);
    const htmlFile = path.join(previewDir, 'index.html');
    await fs.writeFile(htmlFile, '<link rel="stylesheet" href="./style.css"><main id="local">Hazır</main><script src="./app.js"></script>');
    await fs.writeFile(path.join(previewDir, 'style.css'), '#local { color: rgb(3, 81, 131); }');
    await fs.writeFile(path.join(previewDir, 'app.js'), 'document.querySelector("#local").textContent = "JavaScript çalıştı";');
    await chooseFile('Yerel web dosyasını aç', htmlFile);
    const previewWait = browser.waitForEvent('window');
    assert.equal(await command(page, 'local.open'), true);
    const preview = await previewWait;
    await preview.getByText('JavaScript çalıştı').waitFor();
    assert.equal(await preview.locator('#local').evaluate(element => getComputedStyle(element).color), 'rgb(3, 81, 131)');
    assert.equal(await preview.evaluate(() => typeof window.aryel), 'undefined');
    await preview.close();
    checked('isolated local preview loads the selected HTML and sibling CSS and JavaScript');

    await command(page, 'navigate.url', { url: origin + '/upload' });
    await readyAt(page, origin + '/upload');
    const upload = await target(origin + '/upload');
    const uploadFile = path.join(home, 'upload-fixture.txt');
    await fs.writeFile(uploadFile, payload);
    await upload.getByRole('button', { name: 'Yerel test sunucusuna yükle' }).waitFor();
    await upload.locator('input[type=file]').setInputFiles(uploadFile);
    const posted = upload.waitForResponse(response => response.url() === origin + '/upload' &&
      response.request().method() === 'POST', { timeout });
    await upload.getByRole('button', { name: 'Yerel test sunucusuna yükle' }).click();
    assert.match(await (await posted).text(), /Dosya alındı/);
    checked('a website file picker uploads the user-selected file to the local fixture');

    await command(page, 'navigate.url', { url: first });
    await readyAt(page, first);
    const tabBeforeDetach = (await getState(page)).active.id;
    const webBeforeDetach = await target(first);
    const contextWait = browser.waitForEvent('window', { timeout });
    await webBeforeDetach.locator('#to-second').click({ button: 'right' });
    const contextPage = await contextWait;
    await contextPage.getByRole('menuitem', { name: 'Bağlantıyı yeni sekmede aç' }).waitFor();
    await contextPage.getByRole('menuitem', { name: 'Bağlantıyı arka planda aç' }).waitFor();
    await contextPage.getByRole('menuitem', { name: 'Sayfayı farklı kaydet…' }).waitFor();
    assert.equal(await contextPage.locator('html').getAttribute('data-theme'), await page.locator('html').getAttribute('data-theme'));
    await contextPage.getByRole('menuitem', { name: 'Bağlantı adresini kopyala' }).click().catch(error => {
      if (!contextPage.isClosed()) throw error;
    });
    await until(() => contextPage.isClosed(), 'link menu closes on selection');
    await until(async () => await browser.evaluate(({ clipboard }) => clipboard.readText()) === origin + '/second',
      'right-click copies link text');
    await browser.evaluate(({ clipboard }) => clipboard.clear());
    const imageContext = browser.waitForEvent('window', { timeout });
    await webBeforeDetach.locator('#context-image').click({ button: 'right' });
    const imageMenu = await imageContext;
    await imageMenu.getByRole('menuitem', { name: 'Görseli kopyala', exact: true }).waitFor();
    await imageMenu.screenshot({ path: path.join(testOutput, 'image-menu.png'), animations: 'disabled' });
    await imageMenu.getByRole('menuitem', { name: 'Görseli kopyala', exact: true }).click().catch(error => {
      if (!imageMenu.isClosed()) throw error;
    });
    await until(() => browser.evaluate(({ clipboard }) => clipboard.has('image/png')), 'right-click copies rendered image bytes');
    await until(() => imageMenu.isClosed(), 'image menu closes on selection');
    checked('right click matches the browser theme and copies link text or actual image bytes to the clipboard');

    await command(page, 'bookmarks.folder', { name: 'Overflow fixture folder' });
    const folder = (await command(page, 'bookmarks.branch')).entries.find(item => item.title === 'Overflow fixture folder');
    await command(page, 'bookmarks.save', { title: 'Inside overflow folder', url: origin + '/second', folder: folder.id });
    for (let i = 0; i < 18; i++) await command(page, 'bookmarks.save', {
      title: 'Overflow bookmark fixture ' + i, url: origin + '/first?fixture=' + i
    });
    const overflowButton = page.getByRole('button', { name: 'Diğer yer imleri', exact: true });
    await overflowButton.waitFor();
    const geometry = () => page.locator('#stage').evaluate(element => element.getBoundingClientRect().toJSON());
    const beforeMenu = await geometry();
    const overlayReady = browser.waitForEvent('window', { timeout });
    await overflowButton.click();
    const overlay = await overlayReady;
    await overlay.getByRole('menuitem', { name: 'Overflow fixture folder' }).press('ArrowRight');
    await overlay.getByRole('menuitem', { name: 'Inside overflow folder' }).waitFor();
    await command(page, 'bookmarks.save', { title: 'Bookmark changes while the folder is open', url: origin + '/second?refresh=1' });
    await overlay.getByRole('menuitem', { name: 'Inside overflow folder' }).press('ArrowLeft');
    await overlay.getByRole('menuitem', { name: 'Overflow fixture folder' }).waitFor();
    assert.equal(await overflowButton.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await geometry(), beforeMenu);
    assert.equal((await getState(page)).active.url, first);
    await overlay.getByRole('menuitem', { name: 'Overflow fixture folder' }).press('Escape').catch(error => {
      if (!overlay.isClosed()) throw error;
    });
    await until(() => overlay.isClosed(), 'bookmark overlay closes with Escape');
    await until(async () => await overflowButton.getAttribute('aria-expanded') === 'false', 'bookmark control resets');
    assert.deepEqual(await geometry(), beforeMenu);
    await page.locator('#new-tab').click();
    await page.locator('#home').waitFor();
    const homeIdForMenu = (await getState(page)).active.id;
    const homeBefore = await geometry();
    const homeOverlayReady = browser.waitForEvent('window', { timeout });
    await overflowButton.click();
    const homeOverlay = await homeOverlayReady;
    await homeOverlay.getByRole('heading', { name: 'Diğer yer imleri' }).waitFor();
    assert.deepEqual(await geometry(), homeBefore);
    await homeOverlay.close();
    await command(page, 'tab.close', { id: homeIdForMenu });
    checked('bookmark overflow stays available during bookmark updates and supports nested folders, keyboard and Escape without shifting the page');

    await webBeforeDetach.evaluate(() => { document.body.dataset.retained = 'alive'; });
    const detachedWindow = browser.waitForEvent('window');
    assert.equal(await command(page, 'tab.detach', { id: tabBeforeDetach }), true);
    const detached = await detachedWindow;
    assert.equal((await getState(page)).tabs.some(tab => tab.id === tabBeforeDetach), false);
    assert.equal(await webBeforeDetach.evaluate(() => document.body.dataset.retained), 'alive');
    await detached.close();
    checked('a separate window reuses the live webpage and removes it from the strip');

    const chatOrigin = 'https://chatgpt.com';
    const addressFixture = first + '?before-route';
    await go(page, addressFixture);
    const addressBefore = await target(addressFixture);
    await page.locator('#address').fill('Fixture book');
    await until(popupBounds, 'address popup opens on an active website');
    await addressBefore.evaluate(() => history.pushState({}, '', '/first?new-route'));
    await readyAt(page, origin + '/first?new-route');
    await until(async () => !await popupBounds(), 'site navigation removes the address overlay without moving focus');
    await browser.evaluate(({ webContents }, { fixtureUrl, chatOrigin }) => {
      const browsing = webContents.getAllWebContents().find(contents => contents.getURL() === fixtureUrl).session;
      browsing.protocol.handle('https', request => {
        const url = new URL(request.url);
        const type = { 'Content-Type': 'text/html; charset=utf-8' };
        if (url.hostname === 'www.youtube.com' && url.pathname === '/watch') return new Response(
          '<!doctype html><title>YouTube player fixture</title>' +
          '<div id="movie_player"><button class="ytp-ad-skip-button-modern" onclick="this.parentElement.classList.remove(\'ad-showing\');document.body.dataset.skipped=\'yes\'">Skip ad</button></div>',
          { headers: type });
        if (['www.youtube.com', 'www.google-analytics.com', 'googleads.g.doubleclick.net'].includes(url.hostname)) {
          return new Response('browser fixture', { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
        }
        if (url.hostname === 'example.test') return new Response('<!doctype html><title>News fixture</title>', { headers: type });
        if (url.origin !== chatOrigin) return new Response(null, { status: 404 });
        const action = url.pathname === '/c/dialog' ? 'document.querySelector("dialog").showModal()' :
          url.pathname === '/c/spa' ? 'history.pushState({}, "", "/")' : '';
        const markup = '<!doctype html><title>ChatGPT home test</title>' +
          '<nav><button type="button" data-slate-sidebar-toggle aria-label="Open sidebar" aria-expanded="false" aria-controls="sidebar"><span>Menu</span></button>' +
          '<a aria-label="ChatGPT logosu" href="/"><span>Ana sayfa</span></a></nav>' +
          '<aside id="sidebar" hidden>Conversation list</aside>' +
          '<dialog>Leave this page?</dialog><script>window.fixture = true;' +
          'document.querySelector("[data-slate-sidebar-toggle]").addEventListener("click", event => {' +
          'const button = event.currentTarget; const sidebar = document.getElementById(button.getAttribute("aria-controls"));' +
          'sidebar.hidden = !sidebar.hidden; button.setAttribute("aria-expanded", String(!sidebar.hidden)); });' +
          'document.querySelector("a").addEventListener("click", event => { event.preventDefault(); ' + action + ' });</script>';
        return new Response(markup, { headers: type });
      });
    }, { fixtureUrl: origin + '/first?new-route', chatOrigin });
    const chat = async path => {
      await go(page, chatOrigin + path);
      const web = await target(chatOrigin + path);
      await command(page, 'navigate.focus-page');
      return web;
    };
    const stalledChat = await chat('/c/stalled');
    const chatLogo = stalledChat.getByRole('link', { name: 'ChatGPT logosu' });
    await chatLogo.dispatchEvent('click');
    await new Promise(resolve => setTimeout(resolve, 1300));
    assert.equal(stalledChat.url(), chatOrigin + '/c/stalled');
    await chatLogo.click();
    await readyAt(page, chatOrigin + '/');

    const healthyChat = await chat('/c/spa');
    await healthyChat.evaluate(() => { window.fixture = 'same document'; });
    await healthyChat.getByRole('link', { name: 'ChatGPT logosu' }).click();
    await readyAt(page, chatOrigin + '/');
    assert.equal(await healthyChat.evaluate(() => window.fixture), 'same document');

    const modalChat = await chat('/c/dialog');
    await modalChat.getByRole('link', { name: 'ChatGPT logosu' }).click();
    await modalChat.locator('dialog[open]').waitFor();
    await new Promise(resolve => setTimeout(resolve, 1300));
    assert.equal(modalChat.url(), chatOrigin + '/c/dialog');
    checked('navigation dismisses stale overlays and ChatGPT Home recovers without interrupting normal SPA navigation or dialogs');

    const playerUrl = 'https://www.youtube.com/watch?v=fixture';
    const adUrl = 'https://googleads.g.doubleclick.net/pagead/id';
    const videoUrl = 'https://www.youtube.com/youtubei/v1/player';
    const trackerUrl = 'https://www.google-analytics.com/collect?v=1';
    const canLoad = (site, url) => site.evaluate(url => fetch(url).then(response => response.ok, () => false), url);
    await go(page, playerUrl);
    const player = await target(playerUrl);
    await command(page, 'settings.update', { key: 'adBlock', value: false });
    assert.equal(await canLoad(player, adUrl), true);
    await page.locator('#extensions-button').click();
    const adBlocker = page.locator('.extension-card').filter({ hasText: 'Aryel Reklam Engelleyici' });
    await adBlocker.getByRole('button', { name: 'Etkinleştir' }).click();
    await adBlocker.getByRole('button', { name: 'Devre dışı bırak' }).waitFor();
    assert.equal(await adBlocker.getByRole('button', { name: 'Eklentiyi kaldır' }).count(), 0);
    assert.equal((await getState(page)).settings.adBlock, true);
    assert.equal(await command(page, 'extensions.pause-tab', {
      id: (await getState(page)).active.id, origin: 'https://example.test', pause: true
    }), false);
    await adBlocker.getByText('Bu sekmede duraklat', { exact: true }).click();
    await adBlocker.getByText('Korumayı sürdür', { exact: true }).waitFor();
    assert.equal(await canLoad(player, adUrl), true);
    assert.equal((await getState(page)).settings.adBlock, true);
    await adBlocker.getByText('Korumayı sürdür', { exact: true }).click();
    await until(async () => !(await getState(page)).active.protectionPaused, 'protection restored');
    await page.locator('#close-panel').click();
    assert.equal(await canLoad(player, adUrl), false);
    assert.equal(await canLoad(player, videoUrl), true);
    assert.equal(await player.evaluate(() => document.body.dataset.skipped), undefined);
    await player.evaluate(() => document.querySelector('#movie_player').classList.add('ad-showing'));
    assert.equal(await player.evaluate(() => document.body.dataset.skipped), undefined);
    await go(page, 'https://example.test/');
    const article = await target('https://example.test/');
    assert.equal(await canLoad(article, trackerUrl), false);
    await command(page, 'settings.update', { key: 'adBlock', value: false });
    assert.equal(await canLoad(article, trackerUrl), true);
    assert.equal((await command(page, 'extensions.list')).find(entry => entry.id === 'aryel-ad-blocker')?.active, false);
    checked('the native blocker filters YouTube ad traffic and other trackers, preserves video requests and honors the privacy toggle');

    assert.deepEqual(consoleErrors, []);
    assert.deepEqual(appErrors, []);
    console.log('RESULT ' + count + ' desktop scenarios passed');
  } catch (error) {
    console.error('App errors', appErrors, 'renderer errors', consoleErrors);
    if (diagnosticPage && !diagnosticPage.isClosed()) {
      const snapshot = await getState(diagnosticPage).catch(() => null);
      console.error('Active state', snapshot?.active, snapshot?.tabs.map(({ id, title, pinned }) => ({ id, title, pinned })));
      console.error('Toast', await diagnosticPage.locator('#toast').textContent().catch(() => ''));
    }
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.closeAllConnections();
    server.close();
    tlsServer?.closeAllConnections();
    tlsServer?.close();
    await fs.rm(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}

run().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
