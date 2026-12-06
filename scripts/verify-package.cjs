'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const asar = require('@electron/asar');
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
const { NtExecutable, NtExecutableResource, Resource } = require('resedit');
const { version: packageVersion } = require('../package.json');

const exe = path.resolve(process.argv[2] || 'release/Aryel.exe');
const inno = process.argv[3] === '--inno';
const unpack = inno ? path.resolve('release/win-unpacked') : fs.mkdtempSync(path.join(os.tmpdir(), 'aryel-verify-'));
const digest = input => createHash('sha256').update(input).digest('hex');

function inspect(file, machines) {
  const pe = NtExecutable.from(fs.readFileSync(file), { ignoreCert: true });
  assert.ok(machines.includes(pe.newHeader.fileHeader.machine), 'Windows PE machine');
  assert.equal(pe.newHeader.optionalHeader.subsystem, 2, 'Windows GUI subsystem');
  const { entries } = NtExecutableResource.from(pe);
  assert.ok(Resource.IconGroupEntry.fromEntries(entries).length > 0, 'application icon');
  const [version] = Resource.VersionInfo.fromEntries(entries);
  const metadata = version.getAllLanguagesForStringValues().map(key => version.getStringValues(key));
  assert.ok(metadata.some(value => value.ProductName?.trim() === 'Aryel'), 'product metadata');
  assert.ok(metadata.some(value => [packageVersion, packageVersion + '.0'].includes(value.ProductVersion?.trim())), 'version metadata');
  const manifest = entries.find(entry => entry.type === 24);
  assert.ok(Buffer.from(manifest?.bin || '').toString('utf8').includes('asInvoker'), 'runs at current user privilege');
  return entries;
}

async function run() {
  const { getPath7za } = require('app-builder-lib/out/toolsets/7zip');
  const path7za = await getPath7za();
  const unpackFiles = [
    'Aryel.exe', 'resources/app.asar', 'resources.pak', 'icudtl.dat', 'v8_context_snapshot.bin', 'ffmpeg.dll',
    'LICENSE.electron.txt', 'LICENSES.chromium.html'
  ];
  inspect(exe, [0x014c, 0x8664]);
  if (inno) {
    const setup = fs.readFileSync(exe);
    const payloadPath = path.resolve('release/aryel-engine-install.7z');
    const payload = fs.readFileSync(payloadPath);
    const start = setup.indexOf(payload.subarray(0, 128));
    assert.ok(start >= 0, 'embedded Inno payload');
    assert.equal(digest(setup.subarray(start, start + payload.length)), digest(payload), 'Inno embeds the expected archive');
    const verified = spawnSync(path7za, ['t', payloadPath], { encoding: 'utf8' });
    assert.equal(verified.status, 0, verified.stderr || '7z payload integrity');
  } else {
    const extracted = spawnSync(path7za, ['x', '-y', '-o' + unpack, exe, ...unpackFiles], { encoding: 'utf8' });
    assert.ok(extracted.status === 0 || extracted.status === 1, extracted.stderr || extracted.error?.message);
  }
  for (const file of unpackFiles) assert.ok(fs.statSync(path.join(unpack, file)).size > 0, 'bundled ' + file);
  const inner = path.join(unpack, 'Aryel.exe');
  const resources = inspect(inner, [0x8664]);
  const archive = path.join(unpack, 'resources/app.asar');
  const data = resources.find(entry => entry.type === 'INTEGRITY' && entry.id === 'ELECTRONASAR');
  const [integrity] = JSON.parse(Buffer.from(data.bin).toString('utf8'));
  assert.equal(integrity.value, digest(asar.getRawHeader(archive).headerString), 'ASAR header hash');
  assert.equal(integrity.file.toLowerCase().replaceAll('\\', '/'), 'resources/app.asar');
  const fuses = await getCurrentFuseWire(inner);
  for (const name of ['EnableCookieEncryption', 'EnableEmbeddedAsarIntegrityValidation', 'OnlyLoadAppFromAsar']) {
    assert.equal(fuses[FuseV1Options[name]], 49, name);
  }
  for (const name of ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments',
    'GrantFileProtocolExtraPrivileges']) {
    assert.equal(fuses[FuseV1Options[name]], 48, name);
  }
  const project = path.resolve(__dirname, '..');
  const files = [
    'src/main.cjs', 'src/surface.cjs', 'src/preload.cjs', 'src/page-password-preload.cjs', 'src/session.cjs', 'src/core.cjs',
    'src/store.cjs', 'src/bookmarks.cjs', 'src/extensions.cjs', 'src/vault.cjs', 'src/firefox-passwords.cjs', 'src/MPL-2.0.txt',
    'src/Chromium-LICENSE.txt', 'src/ui/index.html', 'src/ui/chrome.css', 'src/ui/chrome.js',
    'src/ui/icons.js', 'src/ui/dashboard.js', 'src/ui/dashboard.css', 'src/windows.cjs', 'src/migration.cjs',
    'src/extension-archive.cjs', 'src/updates.cjs', 'src/fixes.cjs', 'src/site-navigation.cjs', 'src/local-preview.cjs', 'src/context-popup.cjs',
    'src/context-preload.cjs', 'src/ui/context.html', 'src/ui/context.css', 'src/ui/context.js',
    'src/address-popup.cjs', 'src/address-popup-preload.cjs', 'src/ui/address-popup.html',
    'src/ui/address-popup.js', 'src/ui/address-suggestions.js',
    'src/aryel-extensions.cjs', 'src/adblock.cjs', 'src/filters/easylist-easyprivacy.bin.gz',
    'src/filters/NOTICE.txt', 'src/filters/CC-BY-SA-3.0.txt',
    'src/ui/motion-built.js', 'assets/icon.png', 'assets/lake.webp', 'assets/valley.webp',
    'assets/alpine-lake.webp', 'assets/forest-waterfall.webp'
  ];
  for (const file of files) assert.equal(digest(asar.extractFile(archive, file)), digest(fs.readFileSync(path.join(project, file))), file);
  const list = asar.listPackage(archive);
  assert.ok(list.includes('/node_modules/parse5/package.json'), 'bookmark import dependency');
  assert.ok(list.includes('/node_modules/yauzl/package.json'), 'extension archive dependency');
  assert.ok(list.includes('/node_modules/@ghostery/adblocker/package.json'), 'native ad blocker matcher');
  assert.ok(list.every(file => !file.startsWith('/test/')), 'development tests excluded');
  const result = {
    file: exe, size: fs.statSync(exe).size, sha256: digest(fs.readFileSync(exe)),
    verified: 'Windows GUI launcher, x64 GUI engine, icon, version, user privilege, engine files, ASAR integrity and exact source'
  };
  console.log(JSON.stringify(result, null, 2));
}

run().catch(error => { console.error(error.stack || error); process.exitCode = 1; })
  .finally(() => { if (!inno) fs.rmSync(unpack, { recursive: true, force: true }); });
