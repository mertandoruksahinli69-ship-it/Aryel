'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { dialog } = require('electron');
const { text, MAX_EXTENSIONS } = require('./core.cjs');
const MAX_BYTES = 110 * 1024 * 1024;
const EXTENSION_ID = /^[a-p]{32}$/;

function extensionUrl(value, id) {
  if (!EXTENSION_ID.test(id) || typeof value !== 'string' || value.length > 8192 || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'chrome-extension:' && url.host === id && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function resourceUrl(item, kind) {
  const manifest = item.manifest;
  const route = kind === 'action'
    ? (manifest.action ?? manifest.browser_action ?? manifest.page_action)?.default_popup
    : kind === 'options' ? manifest.options_ui?.page ?? manifest.options_page : null;
  if (typeof route !== 'string' || !route || route.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(route)) return null;
  try {
    return extensionUrl(new URL(route, 'chrome-extension://' + item.id + '/').href, item.id);
  } catch {
    return null;
  }
}

async function inspect(folder) {
  const file = path.join(folder, 'manifest.json');
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error('Invalid manifest');
  const bytes = await fs.readFile(file);
  const manifest = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  if (![2, 3].includes(manifest?.manifest_version) || !text(manifest.name, 120) ||
      !/^\d+(?:\.\d+){0,3}$/.test(manifest.version || '')) throw new Error('Invalid manifest');
  const hash = value => createHash('sha256').update(value).digest('hex');
  const list = value => Array.isArray(value) ? value.filter(entry => typeof entry === 'string').map(entry => text(entry, 170)) : [];
  const hosts = (Array.isArray(manifest.content_scripts) ? manifest.content_scripts : []).flatMap(script => list(script?.matches));
  return {
    name: text(manifest.name, 120), version: manifest.version, signature: hash(bytes),
    key: typeof manifest.key === 'string' && manifest.key ? hash(Buffer.from(manifest.key, 'base64')) : '',
    permissions: [...new Set([...list(manifest.permissions), ...list(manifest.host_permissions), ...hosts,
      ...list(manifest.optional_permissions), ...list(manifest.optional_host_permissions)])]
  };
}

async function copyExtension(from, to) {
  await fs.mkdir(to, { mode: 0o700 });
  const pending = [[from, to, 0]];
  let files = 0;
  let bytes = 0;
  while (pending.length) {
    const [source, target, depth] = pending.pop();
    const entries = await fs.opendir(source);
    for await (const entry of entries) {
      if (++files > 14000 || depth > 35) throw new Error('Extension too large');
      const sourceEntry = path.join(source, entry.name);
      const targetEntry = path.join(target, entry.name);
      const info = await fs.lstat(sourceEntry);
      if (info.isDirectory()) {
        await fs.mkdir(targetEntry, { mode: 0o700 });
        pending.push([sourceEntry, targetEntry, depth + 1]);
      } else if (info.isFile()) {
        bytes += info.size;
        if (bytes > MAX_BYTES) throw new Error('Extension too large');
        await fs.copyFile(sourceEntry, targetEntry, fs.constants.COPYFILE_EXCL);
      } else {
        throw new Error('Unsupported extension entry');
      }
    }
  }
}

class ProfileExtensions {
  constructor(surface, directory) {
    this.surface = surface;
    this.directory = directory;
    this.api = surface.pageSession.extensions;
    this.loaded = new Map();
    this.errors = new Set();
    this.pending = Promise.resolve();
  }

  get records() {
    return this.surface.state.extensions;
  }

  list() {
    return this.records.map(({ id, name, version, enabled }) => {
      const engineId = this.loaded.get(id);
      const live = engineId && this.api.getExtension(engineId);
      return {
        id, name, version, enabled, failed: this.errors.has(id), active: Boolean(live),
        action: Boolean(live && resourceUrl(live, 'action')),
        options: Boolean(live && resourceUrl(live, 'options'))
      };
    });
  }

  live(id) {
    return EXTENSION_ID.test(id) && [...this.loaded.values()].includes(id) && Boolean(this.api.getExtension(id));
  }

  folder(id) {
    return path.join(this.directory, id);
  }

  async restore() {
    for (const record of this.records.filter(entry => entry.enabled)) {
      try {
        const manifest = await inspect(this.folder(record.id));
        if (manifest.signature !== record.signature) throw new Error('Extension manifest changed');
        await this.load(record);
      } catch {
        this.errors.add(record.id);
      }
    }
  }

  async load(record) {
    const live = await this.api.loadExtension(this.folder(record.id), { allowFileAccess: false });
    this.loaded.set(record.id, live.id);
    record.name = text(live.name, 120) || record.name;
    record.version = text(live.version, 35) || record.version;
    this.errors.delete(record.id);
  }

  unload(id, closeTabs = true) {
    const engineId = this.loaded.get(id);
    if (!engineId) return;
    this.loaded.delete(id);
    if (closeTabs) this.surface.closeExtensionTabs(engineId);
    if (this.api.getExtension(engineId)) this.api.removeExtension(engineId);
  }

  run(operation) {
    const result = this.pending.then(() => this.surface.closing || this.surface.closed ? false : operation());
    this.pending = result.catch(() => {});
    return result;
  }

  dispose() {
    for (const id of this.loaded.keys()) this.unload(id, false);
  }

  async install(archive = false) {
    const surface = this.surface;
    if (this.records.length >= MAX_EXTENSIONS) { surface.notify('Bu profilin eklenti sınırına ulaşıldı.'); return false; }
    const picked = await dialog.showOpenDialog(surface.win, archive ? {
      title: 'Eklenti paketi seç', properties: ['openFile'],
      filters: [{ name: 'WebExtension', extensions: ['xpi', 'zip'] }]
    } : {
      title: 'Eklenti klasörünü seç', properties: ['openDirectory']
    });
    if (picked.canceled || !picked.filePaths[0] || surface.closing) return false;
    if (!archive) return this.installFolder(picked.filePaths[0]);
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-extension-'));
    try {
      const { extractExtension } = require('./extension-archive.cjs');
      return await this.installFolder(await extractExtension(picked.filePaths[0], folder));
    } catch {
      surface.notify('Eklenti paketi açılamadı.');
      return false;
    } finally {
      await fs.rm(folder, { recursive: true, force: true });
    }
  }

  async installFolder(input) {
    const surface = this.surface;
    let source;
    let details;
    try {
      source = await fs.realpath(input);
      const relative = path.relative(source, this.directory);
      if (!relative || !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)) {
        throw new Error('Invalid source');
      }
      details = await inspect(source);
    } catch {
      surface.notify('Klasörde geçerli bir manifest.json bulunamadı.');
      return false;
    }
    if (this.records.some(item => item.signature === details.signature || details.key && item.key === details.key)) {
      surface.notify('Bu eklenti zaten bu profile ekli.');
      return false;
    }
    const shown = details.permissions.slice(0, 8).join(', ');
    const permissionText = shown ? '\n\nİzinler ve site erişimi: ' + shown +
      (details.permissions.length > 8 ? ' ve ' + (details.permissions.length - 8) + ' ek izin.' : '') : '';
    const approved = await dialog.showMessageBox(surface.win, {
      title: 'Eklentiyi yükle', type: 'warning', message: details.name + ' ' + details.version + ' yüklensin mi?',
      detail: 'Eklentiler izin verilen sitelerdeki verileri okuyabilir ve değiştirebilir.' + permissionText,
      buttons: ['Vazgeç', 'Yükle'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (approved.response !== 1 || surface.closing) return false;
    const { name, version, signature, key } = details;
    const record = { id: randomUUID(), name, version, signature, key, enabled: true };
    const target = this.folder(record.id);
    try {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      await copyExtension(source, target);
      if ((await inspect(target)).signature !== signature) throw new Error('Manifest changed during installation');
      if (surface.closing) { await fs.rm(target, { recursive: true, force: true }); return false; }
      await this.load(record);
    } catch {
      this.unload(record.id);
      await fs.rm(target, { recursive: true, force: true }).catch(() => {});
      surface.notify('Eklenti yüklenemedi. Klasördeki dosyaları ve Chromium uyumluluğunu kontrol et.');
      return false;
    }
    this.records.push(record);
    surface.changed('extensions', true);
    surface.notify(record.name + ' yüklendi. Açık sitelerde kullanmak için sayfayı yenile.');
    return true;
  }

  async toggle(id, enabled) {
    const record = this.records.find(item => item.id === id);
    if (!record || typeof enabled !== 'boolean') return false;
    if (!enabled) {
      this.unload(id);
      this.errors.delete(id);
      record.enabled = false;
      this.surface.notify('Eklenti devre dışı. Açık sayfalardaki değişiklikleri kaldırmak için sayfayı yenile.');
    } else if (!this.live(this.loaded.get(id))) {
      try {
        const manifest = await inspect(this.folder(id));
        if (manifest.signature !== record.signature) throw new Error('Extension manifest changed');
        await this.load(record);
      } catch {
        this.errors.add(id);
        this.surface.changed('extensions');
        this.surface.notify('Eklenti etkinleştirilemedi. Kaldırıp tekrar yüklemeyi dene.');
        return false;
      }
      record.enabled = true;
      this.surface.notify('Eklenti etkin. Açık sitelerde kullanmak için sayfayı yenile.');
    }
    this.surface.changed('extensions', true);
    return true;
  }

  async remove(id) {
    const record = this.records.find(item => item.id === id);
    if (!record) return false;
    const surface = this.surface;
    const approved = await dialog.showMessageBox(surface.win, {
      title: 'Eklentiyi kaldır', type: 'question', message: record.name + ' bu profilden kaldırılsın mı?',
      buttons: ['Vazgeç', 'Kaldır'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (approved.response !== 1 || surface.closing) return false;
    this.unload(id);
    await fs.rm(this.folder(id), { recursive: true, force: true }).catch(() => {
      surface.notify('Kaldırılan eklentinin klasörü silinemedi.');
    });
    surface.state.extensions = this.records.filter(item => item.id !== id);
    this.errors.delete(id);
    surface.changed('extensions', true, true);
    return true;
  }

  open(id, kind) {
    const engineId = this.loaded.get(id);
    const live = engineId && this.api.getExtension(engineId);
    const url = live && resourceUrl(live, kind);
    return Boolean(url && this.surface.addTab(url, { extensionId: engineId, title: live.name, after: this.surface.active }));
  }
}

module.exports = { ProfileExtensions, extensionUrl };
