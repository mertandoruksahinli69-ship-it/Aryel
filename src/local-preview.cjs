'use strict';

const { BrowserWindow, Menu, session, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

const scheme = 'aryel-local';
const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.gif': 'image/gif',
  '.avif': 'image/avif', '.pdf': 'application/pdf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm'
}));
const entries = ['html', 'htm', 'css', 'js', 'mjs', 'avif', 'pdf'];
const csp = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'";

function reply(body, type, status = 200) {
  return new Response(body, { status, headers: {
    'Content-Type': type, ...(type !== 'application/pdf' && { 'Content-Security-Policy': csp }),
    'X-Content-Type-Options': 'nosniff'
  } });
}

async function launchPreview(file, owner) {
  const entry = await fs.realpath(file);
  const directory = path.dirname(entry);
  const ext = path.extname(entry).toLowerCase();
  if (!entries.includes(ext.slice(1))) return false;
  if (!(await fs.stat(entry)).isFile()) return false;
  const isolated = session.fromPartition('aryel-preview-' + randomUUID(), { cache: false });
  const origin = scheme + '://preview';
  const previewPage = '/' + randomUUID() + '.html';
  const filename = encodeURIComponent(path.basename(entry));
  const scriptPreview = ext === '.js' || ext === '.mjs';
  const renderPage = ext === '.css' || scriptPreview;
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }));
  isolated.protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const fail = (status = 404) => reply('Dosya bulunamadı.', 'text/plain; charset=utf-8', status);
    if (url.host !== 'preview' || !['GET', 'HEAD'].includes(request.method)) return fail(403);
    if (['.pdf', '.avif'].includes(ext) && url.pathname !== '/' + filename) return fail(403);
    if (renderPage && url.pathname === previewPage) {
      const resource = scriptPreview ? '<script type="module" src="./' + filename + '"></script>' :
        '<link rel="stylesheet" href="./' + filename + '">';
      return reply('<!doctype html><html lang="tr"><meta charset="utf-8"><title>Yerel önizleme</title>' +
        resource + '<main id="preview"><h1>Yerel önizleme</h1><p>HTML, CSS ve JavaScript</p><button>Örnek düğme</button></main></html>',
      'text/html; charset=utf-8');
    }
    try {
      const relative = decodeURIComponent(url.pathname).slice(1);
      if (relative.includes('\\') || relative.split('/').some(part => !part || part.startsWith('.'))) return fail(403);
      const target = await fs.realpath(path.join(directory, relative));
      const outside = path.relative(directory, target);
      if (!outside || outside === '..' || outside.startsWith('..' + path.sep) || path.isAbsolute(outside)) return fail(403);
      const mime = types.get(path.extname(target).toLowerCase());
      const info = await fs.stat(target);
      if (!mime || !info.isFile() || info.size > (mime === 'application/pdf' ? 128 : 32) * 1024 * 1024) return fail();
      return reply(request.method === 'HEAD' ? null : await fs.readFile(target), mime);
    } catch {
      return fail();
    }
  });

  const win = new BrowserWindow({
    show: false, title: 'Yerel önizleme · ' + path.basename(entry), width: 1100, height: 760,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'), parent: owner,
    webPreferences: { session: isolated, sandbox: true, nodeIntegration: false, contextIsolation: true, webviewTag: false, plugins: ext === '.pdf',
      navigateOnDragDrop: false, disableHtmlFullscreenWindowResize: true }
  });
  const contents = win.webContents;
  const stayLocal = (event, url) => { if (new URL(url).origin !== origin && !url.startsWith(origin + '/')) event.preventDefault(); };
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', stayLocal);
  contents.on('will-redirect', stayLocal);
  win.on('page-title-updated', event => event.preventDefault());
  win.once('closed', () => isolated.protocol.unhandle(scheme));
  win.setMenu(Menu.buildFromTemplate([{ label: 'Önizleme', submenu: [
    { label: 'Yenile', role: 'reload' }, { label: 'Geliştirici araçları', role: 'toggleDevTools' },
    { label: 'Kapat', role: 'close' }
  ] }]));
  try {
    await contents.loadURL(origin + (renderPage ? previewPage : '/' + filename));
    if (!win.isDestroyed()) win.show();
    return true;
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
}

async function choosePreview(owner) {
  const selection = await dialog.showOpenDialog(owner, {
    title: 'Yerel web dosyasını aç', properties: ['openFile'],
    filters: [{ name: 'Web dosyaları', extensions: entries }]
  });
  return selection.filePaths[0] ? launchPreview(selection.filePaths[0], owner) : false;
}

module.exports = { scheme, choosePreview, launchPreview };
