'use strict';
const { test } = require('node:test');
const { newState, settingsOf } = require('../src/core.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { setTimeout: sleep } = require('node:timers/promises');

async function ready(guard) {
  for (let i = 0; i < 100; i++) {
    if (await guard()) return;
    await sleep(12);
  }
  assert.fail('Timed out waiting for the local fixture');
}

async function fixture(t, settings = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'aryel-consent-test-'));
  t.after(async () => { await fsp.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
  const destination = path.join(root, 'Downloads');
  const opened = [];
  const warnings = [];
  const window = { isDestroyed: () => false, isFocused: () => true };
  const contents = Object.assign(new EventEmitter(), {
    location: 'https://example.test/watch?private=hide', getURL() { return this.location; }, isDestroyed: () => false
  });
  const tab = { view: { webContents: contents } };
  const messages = [];
  const owner = {
    tabs: [tab], win: window, isForeground: () => true, tabWindow: () => window, manager: { chromeSession: {} },
    state: { settings: { ...newState().settings, ...settings }, downloads: [] },
    changed() {}, notify: line => messages.push(line)
  };
  fs.mkdirSync(destination);
  const source = path.join(__dirname, '..', 'src', 'session.cjs');
  const moduleStub = { exports: {} };
  const real = createRequire(source);
  const picker = { calls: 0, result: { canceled: true }, pending: null, response: 0 };
  vm.runInNewContext(fs.readFileSync(source, 'utf8'), {
    module: moduleStub,
    process,
    require(id) {
      if (id === 'electron') return {
        app: { getPath: name => name === 'temp' ? root : destination },
        shell: { openPath: async value => { opened.push(value); return ''; } },
        dialog: {
          showSaveDialog: async () => { picker.calls++; return picker.pending || picker.result; },
          showMessageBox: async (_win, options) => { warnings.push(options); return { response: picker.response }; }
        }
      };
      if (id === './download-prompt.cjs') assert.fail('Legacy storage prompt must not open');
      if (id === './aryel-extensions.cjs') return {};
      return real(id);
    }
  }, { filename: source });
  const session = Object.assign(Object.create(moduleStub.exports.SiteSession.prototype), {
    owner, downloads: new Map(), reservedPaths: new Set(), pendingDownload: null
  });
  class Download extends EventEmitter {
    constructor(name = 'fixture.txt') { super(); this.name = name; this.url = 'https://cdn.example.test/item'; }
    getFilename() { return this.name; }
    getURL() { return this.url; }
    getTotalBytes() { return 4; }
    getReceivedBytes() { return this.received || 0; }
    isPaused() { return this.paused; }
    setSavePath(path) { this.target = path; }
    pause() { this.paused = true; }
    resume() { this.paused = false; this.resumed = true; }
    finish() {
      assert.ok(!this.paused && !this.cancelled);
      fs.writeFileSync(this.target, 'data');
      this.received = 4;
      this.emit('done', {}, 'completed');
    }
    cancel() { this.cancelled = true; this.emit('done', {}, 'cancelled'); }
  }
  const start = name => {
    const download = new Download(name);
    const event = { preventDefault() { this.prevented = true; } };
    session.onDownload(event, download, contents);
    return { download, event };
  };
  return { root, destination, session, owner, contents, start, messages, picker, opened, warnings };
}

test('fresh settings do not open Save As; the saved user preference remains honored', () => {
  assert.equal(newState().settings.askDownload, false);
  assert.equal(settingsOf({ downloadPath: '/custom' }).askDownload, false);
  assert.equal(settingsOf({ askDownload: true }).askDownload, true);
});

test('ordinary download starts without either dialog and publishes exact bytes', async t => {
  const f = await fixture(t);
  const { download, event } = f.start();
  assert.equal(event.prevented, undefined);
  assert.equal(download.paused, undefined);
  assert.equal(f.picker.calls, 0);
  assert.equal(f.owner.state.downloads[0]?.status, 'progress');
  assert.deepEqual(fs.readdirSync(f.destination), []);
  download.finish();
  await ready(() => f.owner.state.downloads[0]?.status === 'completed');
  assert.equal(fs.readFileSync(path.join(f.destination, 'fixture.txt'), 'utf8'), 'data');
  assert.equal(fs.existsSync(path.dirname(download.target)), false);
  assert.equal(f.session.downloads.size, 0);
});

test('custom destination and competing file never overwrite an existing file', async t => {
  const f = await fixture(t);
  const custom = path.join(f.root, 'custom');
  f.owner.state.settings.downloadPath = custom;
  const { download: first } = f.start();
  const { download: second } = f.start();
  fs.writeFileSync(path.join(custom, 'fixture.txt'), 'other app data');
  first.finish();
  second.finish();
  await ready(() => f.owner.state.downloads.every(entry => entry.status === 'completed'));
  assert.deepEqual(fs.readdirSync(custom).sort(), ['fixture (2).txt', 'fixture (3).txt', 'fixture.txt']);
  assert.equal(fs.readFileSync(path.join(custom, 'fixture.txt'), 'utf8'), 'other app data');
  for (const record of f.owner.state.downloads) assert.equal(fs.readFileSync(record.path, 'utf8'), 'data');
  assert.deepEqual(fs.readdirSync(f.destination), []);
});

test('an explicit Save As pauses, can cancel or select a target, and needs no additional prompt', async t => {
  const f = await fixture(t, { askDownload: true });
  const first = f.start().download;
  assert.equal(first.paused, true);
  assert.equal(f.picker.calls, 1);
  await ready(() => first.cancelled && !fs.existsSync(path.dirname(first.target)));
  assert.equal(f.owner.state.downloads.length, 0);
  const target = path.join(f.destination, 'chosen.txt');
  fs.writeFileSync(target, 'replace only when explicitly chosen');
  f.picker.result = { canceled: false, filePath: target };
  const second = f.start().download;
  await ready(() => second.resumed);
  second.finish();
  await ready(() => f.owner.state.downloads[0]?.status === 'completed');
  assert.equal(fs.readFileSync(target, 'utf8'), 'data');
});

test('navigation invalidates pending Save As and leaves no staged bytes', async t => {
  const f = await fixture(t, { askDownload: true });
  let decide;
  f.picker.pending = new Promise(resolve => { decide = resolve; });
  const download = f.start().download;
  fs.writeFileSync(download.target, 'partial');
  f.contents.emit('did-start-navigation', { isMainFrame: false, url: 'https://frame.test/' });
  assert.equal(download.cancelled, undefined);
  f.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://example.test/next' });
  assert.equal(download.cancelled, true);
  decide({ canceled: false, filePath: path.join(f.destination, 'should-not-exist.txt') });
  await ready(() => !fs.existsSync(path.dirname(download.target)));
  assert.equal(f.session.pendingDownload, null);
  assert.equal(f.contents.listenerCount('did-start-navigation'), 0);
  assert.equal(f.owner.state.downloads.length, 0);
  assert.deepEqual(fs.readdirSync(f.destination), []);
});

test('direct download can be cancelled and opening executable still warns', async t => {
  const f = await fixture(t);
  const cancelled = f.start().download;
  fs.writeFileSync(cancelled.target, 'partial');
  await f.session.downloadAction(f.owner.state.downloads[0].id, 'cancel');
  await ready(() => f.owner.state.downloads[0]?.status === 'cancelled');
  assert.deepEqual(fs.readdirSync(f.destination), []);
  const risky = f.start('fixture.exe').download;
  risky.finish();
  await ready(() => f.owner.state.downloads[0]?.status === 'completed');
  const id = f.owner.state.downloads[0].id;
  await f.session.downloadAction(id, 'open');
  assert.equal(f.warnings[0]?.type, 'warning');
  assert.deepEqual(f.opened, []);
  f.picker.response = 1;
  await f.session.downloadAction(id, 'open');
  assert.deepEqual(f.opened, [path.join(f.destination, 'fixture.exe')]);
});

test('Save As prompts are serialized and cancelling the first keeps the next download', async t => {
  const f = await fixture(t, { askDownload: true });
  let decide;
  f.picker.pending = new Promise(resolve => { decide = resolve; });
  const first = f.start().download;
  const second = f.start().download;
  assert.equal(f.picker.calls, 1);
  assert.equal(second.paused, true);
  f.picker.pending = null;
  f.picker.result = { canceled: false, filePath: path.join(f.destination, 'second.txt') };
  decide({ canceled: true });
  await ready(() => second.resumed);
  assert.ok(first.cancelled);
  second.finish();
  await ready(() => f.owner.state.downloads[0]?.status === 'completed');
  assert.equal(f.picker.calls, 2);
});
