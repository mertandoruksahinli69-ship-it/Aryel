'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { PasswordVault, credentialOrigin, generatePassword } = require('../src/vault.cjs');
const { csvCredentials } = require('../src/migration.cjs');

function cipher(key = randomBytes(32)) {
  return {
    getSelectedStorageBackend: () => 'test-aes',
    isAsyncEncryptionAvailable: async () => true,
    async encryptStringAsync(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    async decryptStringAsync(data) {
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(12, 28));
      return { result: Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8') };
    }
  };
}

test('credential origins are exact and generated passwords contain all four groups', () => {
  assert.equal(credentialOrigin('Example.com/a?query=1'), 'https://example.com');
  assert.equal(credentialOrigin('https://example.com:9443/a'), 'https://example.com:9443');
  assert.equal(credentialOrigin('http://127.0.0.1:8229/a'), 'http://127.0.0.1:8229');
  for (const url of ['http://example.com/', 'file:///dir', 'chrome-extension://fake/', 'https://id@example.com']) {
    assert.equal(credentialOrigin(url), null);
  }
  const password = generatePassword();
  assert.equal(password.length, 24);
  for (const group of [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/]) assert.match(password, group);
});

test('vault serializes concurrent saves, encrypts records and preserves the exact password', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-vault-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, '.aryel', 'passwords.aryel');
  const codec = cipher();
  const vault = new PasswordVault(file, codec);
  const first = { origin: 'https://example.com/path', username: 'test user', password: ' keep spaces 🔑 ' };
  const second = { origin: 'https://example.org', username: '', password: 'different credential' };
  const saved = await Promise.all([vault.save(first), vault.save(second)]);
  assert.ok(saved.every(entry => entry.status === 'ok'));
  const original = await fs.readFile(file);
  assert.equal(original.includes(Buffer.from(first.password)), false);
  assert.equal(original.includes(Buffer.from(first.username)), false);
  const reopened = new PasswordVault(file, codec);
  const list = await reopened.list();
  assert.equal(list.entries.length, 2);
  assert.ok(list.entries.every(item => !Object.hasOwn(item, 'password')));
  assert.equal(await reopened.access(saved[0].id, item => item.password), first.password);
  assert.equal((await reopened.save(first)).status, 'duplicate');
  const wrongUser = new PasswordVault(file, cipher());
  await assert.rejects(wrongUser.list());
  assert.deepEqual(await fs.readFile(file), original);
  assert.equal((await reopened.remove(saved[0].id)).status, 'ok');
  assert.equal((await new PasswordVault(file, codec).list()).entries.length, 1);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['passwords.aryel']);
});

test('a Firefox export preserves separate HTTP and form records while autofill uses eligible exact-site accounts', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-firefox-vault-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'passwords.aryel');
  const codec = cipher();
  const vault = new PasswordVault(file, codec);
  const rows = csvCredentials('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n' +
    '"https://example.test/","Alice","test-form-a",,"https://example.test/login","id-a","0","0","0"\r\n' +
    '"https://example.test/","Bob","test-form-b",,"https://example.test","id-b","0","0","0"\r\n' +
    '"https://example.test/","Alice","test-realm","Private Zone",,"id-c","0","0","0"\r\n' +
    '"http://legacy.test/","Old","test-old",,"http://legacy.test","id-d","0","0","0"\r\n' +
    '"https://different.test","Alice","test-other",,"https://auth.test","id-e","0","0","0"\r\n' +
    '"file:///tmp/test","Local","test-invalid",,,,,"0","0"');
  assert.deepEqual(await vault.importMany(rows), { status: 'ok', added: 5, skipped: 1, invalid: 1, duplicate: 0, full: 0, manual: 3 });
  const reopened = new PasswordVault(file, codec);
  const { entries } = await reopened.list();
  assert.equal(entries.filter(item => item.canFill === false).length, 3);
  assert.ok(entries.every(item => !Object.hasOwn(item, 'password')));
  assert.equal((await reopened.autofill('https://example.test', '', true)).status, 'no-match');
  assert.equal((await reopened.autofill('https://example.test', 'ALICE', true)).password, 'test-form-a');
  assert.equal((await reopened.autofill('https://different.test', 'Alice', true)).status, 'no-match');
  assert.equal((await reopened.autofill('http://legacy.test', 'Old', true)).status, 'no-match');
  assert.equal((await reopened.importMany(rows)).duplicate, 5);
  const candidate = { origin: 'https://example.test', username: 'Alice', password: 'offered-update' };
  const check = await reopened.checkSubmitted(candidate);
  await reopened.save({ ...candidate, id: check.id, password: 'later-edit' });
  assert.equal((await reopened.save({ ...candidate, id: check.id }, check)).status, 'changed');
});
