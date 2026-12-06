'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { latestInstaller, checkRelease, stageInstaller } = require('../src/updates.cjs');

const data = Buffer.from('verified release fixture');
const release = {
  tag_name: 'v1.3.0',
  draft: false,
  prerelease: false,
  assets: [{
    name: 'Aryel-Setup-1.3.0-x64.exe',
    browser_download_url: 'https://github.com/mertandoruksahinli69-ship-it/Aryel/releases/download/v1.3.0/Aryel-Setup-1.3.0-x64.exe',
    size: data.length,
    digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
    state: 'uploaded'
  }]
};

test('updates require a newer stable version and a digest from the expected GitHub release', () => {
  assert.equal(latestInstaller(release, '1.2.0').version, '1.3.0');
  assert.equal(latestInstaller(release, '1.3.0'), null);
  assert.equal(latestInstaller(release, '2.0.0'), null);
  const commit = 'b'.repeat(40);
  const distribution = '<!-- aryel-distribution-v1: ' + commit + ' ' + data.length + ' ' + release.assets[0].digest + ' -->';
  assert.equal(latestInstaller({ ...release, assets: [], body: distribution }, '1.2.0').url,
    'https://raw.githubusercontent.com/mertandoruksahinli69-ship-it/Aryel/' + commit + '/' + release.assets[0].name);
  assert.equal(latestInstaller({ ...release, prerelease: true }, '1.2.0'), null);
  assert.equal(latestInstaller({ ...release, assets: [{ ...release.assets[0], digest: '' }] }, '1.2.0'), null);
  assert.equal(latestInstaller({ ...release, assets: [{ ...release.assets[0], browser_download_url: 'https://example.org/' }] }, '1.2.0'), null);
});

test('a staged update verifies bytes and rejects altered data and unexpected redirect hosts', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-update-test-'));
  const installer = latestInstaller(release, '1.2.0');
  try {
    const staging = await stageInstaller(installer, root, async () => new Response(data));
    assert.deepEqual(await fs.readFile(staging.target), data);
    await fs.rm(staging.dir, { recursive: true });
    await assert.rejects(() => stageInstaller(installer, root, async () => new Response(Buffer.alloc(data.length))), /digest/);
    await assert.rejects(() => stageInstaller(installer, root, async () =>
      new Response(null, { status: 302, headers: { location: 'https://example.org/setup.exe' } })), /download URL/);
    assert.deepEqual(await fs.readdir(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


test('the real stable-channel client distinguishes current, available, and uncertain checks', async () => {
  const request = async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/mertandoruksahinli69-ship-it/Aryel/releases/latest');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Accept, 'application/vnd.github+json');
    assert.equal(options.signal.aborted, false);
    return Response.json(release);
  };
  assert.equal((await checkRelease('1.2.0', request)).version, '1.3.0');
  assert.equal(await checkRelease('1.3.0', request), null);
  assert.equal(await checkRelease('1.6.4', request), null);

  await assert.rejects(checkRelease('1.2.0', async () => new Response('', { status: 404 })), { code: 'ARYEL_RELEASE_UNAVAILABLE' });
  await assert.rejects(checkRelease('1.2.0', async () => new Response('', { status: 503 })), { code: 'ARYEL_RELEASE_UNAVAILABLE' });
  await assert.rejects(checkRelease('1.2.0', async () => new Response('<html>oops')), { code: 'ARYEL_RELEASE_METADATA' });
  await assert.rejects(checkRelease('1.2.0', async () => Response.json({ ...release, prerelease: true })), { code: 'ARYEL_RELEASE_METADATA' });
  await assert.rejects(checkRelease('1.2.0', async () => Response.json({ ...release, draft: false, prerelease: undefined })), { code: 'ARYEL_RELEASE_METADATA' });
  await assert.rejects(checkRelease('1.2.0', async () => Response.json({ ...release, assets: [null, { ...release.assets[0], digest: '' }] })), { code: 'ARYEL_RELEASE_UNVERIFIED' });
});

test('release metadata is bounded, a duplicate marker is not trusted, and verified fallback stays compatible', async () => {
  const cap = 1024 * 1024;
  const body = (headers = {}) => new Response(' '.repeat(cap + 10), { headers });
  await assert.rejects(checkRelease('1.2.0', async () => body()), { code: 'ARYEL_RELEASE_METADATA' });
  await assert.rejects(checkRelease('1.2.0', async () => body({ 'content-length': String(cap + 10) })), { code: 'ARYEL_RELEASE_METADATA' });
  const marker = '<!-- aryel-distribution-v1: ' + 'b'.repeat(40) + ' ' + data.length + ' ' + release.assets[0].digest + ' -->';
  const newer = { ...release, assets: [], body: 'Sürüm notu\n' + marker };
  assert.equal((await checkRelease('1.2.0', async () => Response.json(newer))).version, '1.3.0');
  await assert.rejects(checkRelease('1.2.0', async () => Response.json({ ...newer, body: marker + '\n' + marker })), { code: 'ARYEL_RELEASE_UNVERIFIED' });
});

test('installer preflight and truncated or oversized traffic leave the staging directory empty', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-update-bounds-'));
  const installer = latestInstaller(release, '1.2.0');
  try {
    let netCalls = 0;
    await assert.rejects(stageInstaller({ ...installer, name: '../other.exe' }, root, async () => {
      netCalls++;
      return new Response(data);
    }), { code: 'ARYEL_RELEASE_UNVERIFIED' });
    assert.equal(netCalls, 0);
    await assert.rejects(stageInstaller(installer, root, async () => new Response(data.subarray(1))), /digest/);
    await assert.rejects(stageInstaller(installer, root, async () => new Response(Buffer.concat([data, Buffer.from([0])]))), /size/);
    await assert.rejects(stageInstaller(installer, root, async () => new Response(data, { status: 206 })), /download failed/);
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('installer staging reports progress and cancelling discards partial files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-update-progress-'));
  const installer = latestInstaller(release, '1.2.0');
  const chunks = [data.subarray(0, 5), data.subarray(5)];
  const request = async () => new Response(new ReadableStream({
    start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); }
  }));
  try {
    const hits = [];
    const ready = await stageInstaller(installer, root, request, { onProgress: (count, total) => hits.push([count, total]) });
    assert.deepEqual(hits, [[5, data.length], [data.length, data.length]]);
    assert.deepEqual(await fs.readFile(ready.target), data);
    await fs.rm(ready.dir, { recursive: true, force: true });

    const cancel = new AbortController();
    let networkSignal;
    let sourceCancelled = false;
    const hold = async (_url, { signal }) => {
      networkSignal = signal;
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(chunks[0]); },
        cancel() { sourceCancelled = true; }
      }));
    };
    await assert.rejects(stageInstaller(installer, root, hold, {
      signal: cancel.signal,
      onProgress: () => cancel.abort()
    }), { name: 'AbortError' });
    assert.equal(networkSignal.aborted, true);
    assert.equal(sourceCancelled, true);
    assert.deepEqual(await fs.readdir(root), []);
    await assert.rejects(stageInstaller(installer, root, async () => assert.fail('already cancelled'), {
      signal: cancel.signal
    }), { name: 'AbortError' });
    assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
