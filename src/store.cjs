'use strict';

const fs = require('node:fs/promises');
const { dirname } = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

async function replaceFile(from, to) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (attempt === 3 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      await delay(30 * (attempt + 1));
    }
  }
}

async function writeAtomic(file, data, beforeReplace) {
  await fs.mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = file + '.' + randomUUID() + '.tmp';
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(data, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await beforeReplace?.(temporary);
    await replaceFile(temporary, file);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
  }
}

class JsonStore {
  constructor(file, normalize, onFailure = () => {}) {
    this.file = file;
    this.normalize = normalize;
    this.onFailure = onFailure;
    this.queue = Promise.resolve();
    this.pending = null;
    this.timer = null;
    this.backup = file + '.bak';
    this.skipBackup = false;
    this.revision = 0;
  }

  async read() {
    for (const source of [this.file, this.backup]) {
      try {
        const info = await fs.stat(source);
        if (info.size > 128 * 1024 * 1024) throw new Error('State exceeds size limit');
        const raw = JSON.parse(await fs.readFile(source, 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid state');
        if (source === this.backup) this.onFailure('Oturum verisi yedekten yüklendi.');
        return this.normalize(raw);
      } catch (error) {
        if (source === this.file && error.code !== 'ENOENT') this.skipBackup = true;
        if (error.code && error.code !== 'ENOENT') this.onFailure('Tarayıcı verileri okunamadı.');
        if (source === this.backup && this.skipBackup) this.onFailure('Tarayıcı verileri okunamadı. Yeni oturum açıldı.');
      }
    }
    return this.normalize(null);
  }

  schedule(state, forget = false) {
    this.pending = { state, forget: forget || Boolean(this.pending?.forget), revision: ++this.revision };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 425);
    this.timer.unref();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending) return this.queue;
    const { state, forget, revision } = this.pending;
    const snapshot = JSON.stringify(state);
    this.pending = null;
    this.queue = this.queue.then(async () => {
      try {
        await this.write(snapshot, forget);
      } catch {
        this.onFailure('Tarayıcı verileri kaydedilemedi.');
        // Keep the newest unsaved state for the next change or the close-time flush.
        if (this.revision === revision) this.pending = { state: JSON.parse(snapshot), forget, revision };
      }
    });
    return this.queue;
  }

  async write(data, forget) {
    await writeAtomic(this.file, data, async temporary => {
      if (forget) {
        await fs.unlink(this.backup).catch(error => { if (error.code !== 'ENOENT') throw error; });
      } else if (!this.skipBackup) {
        const temporaryBackup = temporary + '.bak';
        try {
          await fs.copyFile(this.file, temporaryBackup);
          await replaceFile(temporaryBackup, this.backup);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        } finally {
          await fs.unlink(temporaryBackup).catch(() => {});
        }
      }
    });
    this.skipBackup = false;
  }
}

module.exports = { JsonStore, writeAtomic };
