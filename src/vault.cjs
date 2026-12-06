'use strict';

const fs = require('node:fs/promises');
const { dirname } = require('node:path');
const { randomUUID } = require('node:crypto');
const { UUID, webUrl } = require('./core.cjs');
const { writeAtomic } = require('./store.cjs');
const { generatePassword, selectAutofillLogin } = require('./firefox-passwords.cjs');

const HEADER = Buffer.from('ARYEL-VAULT-1\n');
const MAX_FILE = 16 * 1024 * 1024;
const MAX_ENTRIES = 5000;

function credentialOrigin(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  const url = webUrl(value.includes('://') ? value : 'https://' + value);
  if (url?.protocol === 'https:' || (url?.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))) {
    return url.origin;
  }
  return null;
}

function canFillCredential(entry) {
  return credentialOrigin(entry.origin) === entry.origin && !entry.httpRealm && !entry.formActionOrigin;
}

function entryOf(value, browserData = false) {
  if (!value || typeof value.username !== 'string' || value.username.length > 400 ||
      typeof value.password !== 'string' || !value.password || value.password.length > 2048) return null;
  const origin = browserData ? webUrl(value.origin)?.origin : credentialOrigin(value.origin);
  if (!origin) return null;
  const httpRealm = value.httpRealm || '';
  const rawAction = value.formActionOrigin || '';
  if (typeof httpRealm !== 'string' || httpRealm.length > 1024 ||
    typeof rawAction !== 'string' || rawAction.length > 8192) return null;
  const action = webUrl(rawAction)?.origin || rawAction;
  const formActionOrigin = action && action !== origin ? action : '';
  if (!browserData && (httpRealm || formActionOrigin)) return null;
  return {
    origin, username: value.username, password: value.password,
    ...(httpRealm && { httpRealm }), ...(formActionOrigin && { formActionOrigin })
  };
}

const identity = item => JSON.stringify([item.origin, item.username, item.httpRealm || '', item.formActionOrigin || '']);

class PasswordVault {
  constructor(file, codec) {
    this.file = file;
    this.codec = codec;
    this.entries = null;
    this.pending = Promise.resolve();
  }

  async available() {
    if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(this.codec.getSelectedStorageBackend?.())) return false;
    return this.codec.isAsyncEncryptionAvailable().catch(() => false);
  }

  async checkDirectory() {
    const data = await fs.lstat(dirname(this.file)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (data && !data.isDirectory()) throw new Error('Invalid vault folder');
  }

  async read() {
    if (this.entries) return this.entries;
    await this.checkDirectory();
    const info = await fs.lstat(this.file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!info) return (this.entries = []);
    if (!info.isFile() || info.size > MAX_FILE) throw new Error('Invalid vault file');
    const data = await fs.readFile(this.file);
    if (!data.subarray(0, HEADER.length).equals(HEADER)) throw new Error('Invalid vault file');
    const { result, shouldReEncrypt } = await this.codec.decryptStringAsync(data.subarray(HEADER.length));
    const entries = JSON.parse(result);
    if (!Array.isArray(entries) || entries.length > MAX_ENTRIES || entries.some(entry =>
      typeof entry?.id !== 'string' || !UUID.test(entry.id) || entryOf(entry, true)?.origin !== entry.origin ||
      !Number.isSafeInteger(entry.updated))) {
      throw new Error('Invalid vault content');
    }
    if (shouldReEncrypt) await this.write(entries);
    this.entries = entries;
    return entries;
  }

  async write(entries) {
    await this.checkDirectory();
    const encrypted = await this.codec.encryptStringAsync(JSON.stringify(entries));
    const data = Buffer.concat([HEADER, encrypted]);
    if (data.length > MAX_FILE) throw new Error('Vault file too large');
    await writeAtomic(this.file, data);
  }

  run(operation) {
    const result = this.pending.then(async () => {
      if (!await this.available()) return { status: 'unavailable' };
      const entries = await this.read();
      return operation(entries);
    });
    this.pending = result.catch(() => {});
    return result;
  }

  list() {
    return this.run(entries => ({
      status: 'ok',
      entries: entries.map(item => {
        const { id, origin, username, updated } = item;
        return { id, origin, username, updated, canFill: canFillCredential(item) };
      })
    }));
  }

  access(id, use) {
    return this.run(entries => {
      const entry = entries.find(item => item.id === id);
      return entry ? use(entry) : { status: 'missing' };
    });
  }

  autofill(origin, username, hasUsername) {
    return this.run(entries => {
      const login = selectAutofillLogin(entries.filter(item => item.origin === origin && canFillCredential(item)), username, hasUsername);
      return login
        ? { status: 'ok', origin, username: login.username, password: login.password }
        : { status: 'no-match' };
    });
  }

  checkSubmitted(value) {
    return this.run(entries => {
      const clean = entryOf(value);
      if (!clean) return { status: 'invalid' };
      const current = entries.find(item => canFillCredential(item) && item.origin === clean.origin && item.username === clean.username);
      return { status: 'ok', id: current?.id, updated: current?.updated, same: current?.password === clean.password };
    });
  }

  save(value, submission) {
    return this.run(async entries => {
      const existing = value.id ? entries.find(item => item.id === value.id) : null;
      if (value.id && !existing) return { status: 'missing' };
      if (submission && existing?.updated !== submission.updated) return { status: 'changed' };
      const manualOnly = existing && !canFillCredential(existing);
      const clean = entryOf(manualOnly
        ? { ...value, origin: existing.origin, httpRealm: existing.httpRealm, formActionOrigin: existing.formActionOrigin }
        : value, manualOnly);
      if (!clean) return { status: 'invalid' };
      if (!existing && entries.length >= MAX_ENTRIES) return { status: 'full' };
      const key = identity(clean);
      if (entries.some(item => item.id !== existing?.id && identity(item) === key)) {
        return { status: 'duplicate' };
      }
      const result = { ...clean, id: existing?.id ?? randomUUID(), updated: Math.max(Date.now(), (existing?.updated || 0) + 1) };
      const next = [result, ...entries.filter(item => item.id !== result.id)];
      await this.write(next);
      this.entries = next;
      return { status: 'ok', id: result.id };
    });
  }

  importMany(values) {
    return this.run(async entries => {
      const known = new Set(entries.map(identity));
      const added = [];
      let invalid = 0;
      let duplicate = 0;
      let full = 0;
      let manual = 0;
      for (const value of values) {
        const item = entryOf(value, true);
        if (!item) { invalid++; continue; }
        const key = identity(item);
        if (known.has(key)) { duplicate++; continue; }
        if (entries.length + added.length >= MAX_ENTRIES) { full++; continue; }
        known.add(key);
        if (!canFillCredential(item)) manual++;
        added.push({ ...item, id: randomUUID(), updated: Date.now() });
      }
      if (added.length) {
        const next = [...added, ...entries];
        await this.write(next);
        this.entries = next;
      }
      return { status: 'ok', added: added.length, skipped: invalid + duplicate + full, invalid, duplicate, full, manual };
    });
  }

  remove(id) {
    return this.run(async entries => {
      const next = entries.filter(item => item.id !== id);
      if (next.length === entries.length) return { status: 'missing' };
      await this.write(next);
      this.entries = next;
      return { status: 'ok' };
    });
  }
}

function fillCredential({ origin, username, password }) {
  if (location.origin !== origin || window.top !== window) return false;
  const visible = field => !field.matches(':disabled') && !field.readOnly && !field.closest('[inert], [aria-hidden="true"]')
    && field.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const candidates = [...document.querySelectorAll('input[type="password"]')]
    .filter(field => visible(field) && !['new-password', 'one-time-code'].some(token => field.autocomplete.split(' ').includes(token)));
  const current = candidates.filter(field => field.autocomplete.split(' ').includes('current-password'));
  const target = current.length === 1 ? current[0] : candidates.length === 1 ? candidates[0] : null;
  if (!target) return false;
  const form = target.form;
  const safeForm = candidate => {
    if (!candidate) return true;
    const submitters = [...candidate.elements].filter(field => !field.matches(':disabled') &&
      field.matches('[formaction], [formmethod], [formtarget]'));
    return [null, ...submitters].every(submitter => {
      const action = submitter?.getAttribute('formaction') ?? candidate.action;
      const method = submitter?.getAttribute('formmethod') ?? candidate.method;
      const destination = submitter?.getAttribute('formtarget') ??
        (candidate.target || document.querySelector('base[target]')?.target || '');
      return method.toLowerCase() === 'post' && (!destination || destination.toLowerCase() === '_self') &&
        URL.canParse(action, location.href) && new URL(action, location.href).origin === origin;
    });
  };
  if (!safeForm(form)) return false;
  const fields = [...(form || document).querySelectorAll('input')]
    .filter(field => ['email', 'text', 'tel'].includes(field.type) && visible(field) &&
      Boolean(field.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING));
  const userField = fields.find(field => field.autocomplete.split(' ').includes('username'))
    || fields.find(field => field.type === 'email') || fields.findLast(field => /user|login|email|account/i.test(field.name || field.id))
    || fields.at(-1);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const updateField = (field, value) => {
    setter.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (userField && username) updateField(userField, username);
  if (!target.isConnected || location.origin !== origin || target.type !== 'password') return false;
  if (target.form !== form || !safeForm(form)) return false;
  updateField(target, password);
  return true;
}

module.exports = { PasswordVault, credentialOrigin, canFillCredential, generatePassword, fillCredential };
