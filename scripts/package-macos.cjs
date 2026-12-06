'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const plist = require('plist');
const asar = require('@electron/asar');
const { version, build } = require('../package.json');
const { hardenExecutable } = require('./harden.cjs');

async function verifyAdHoc(bundle, executable) {
  const binary = await fs.readFile(executable);
  let offset = 32;
  let signature;
  const commands = binary.readUInt32LE(16);
  for (let index = 0; index < commands; index++) {
    if (binary.readUInt32LE(offset) === 0x1d) {
      const start = binary.readUInt32LE(offset + 8);
      signature = binary.subarray(start, start + binary.readUInt32LE(offset + 12));
      break;
    }
    offset += binary.readUInt32LE(offset + 4);
  }
  assert.equal(signature?.readUInt32BE(0), 0xfade0cc0, 'Mach-O embedded signature');
  let directory;
  for (let index = 0; index < signature.readUInt32BE(8); index++) {
    if (signature.readUInt32BE(12 + index * 8) === 0) {
      directory = signature.subarray(signature.readUInt32BE(16 + index * 8));
      break;
    }
  }
  assert.equal(directory?.readUInt32BE(0), 0xfade0c02, 'CodeDirectory');
  assert.ok(directory.readUInt32BE(12) & 2, 'ad-hoc signing flag');
  assert.equal(directory[37], 2, 'SHA-256 code hashes');
  const hashOffset = directory.readUInt32BE(16);
  const hashLength = directory[36];
  const limit = directory.readUInt32BE(32);
  const pageSize = 2 ** directory[39];
  const digest = value => createHash('sha256').update(value).digest();
  for (let page = 0; page < directory.readUInt32BE(28); page++) {
    const expected = hashOffset + hashLength * page;
    assert.deepEqual(digest(binary.subarray(page * pageSize, Math.min(limit, (page + 1) * pageSize))),
      directory.subarray(expected, expected + hashLength), 'Mach-O page ' + page);
  }
  for (const [slot, filename] of [[1, 'Info.plist'], [3, '_CodeSignature/CodeResources']]) {
    const expected = hashOffset - slot * hashLength;
    assert.deepEqual(digest(await fs.readFile(path.join(bundle, 'Contents', filename))),
      directory.subarray(expected, expected + hashLength), filename + ' signed hash');
  }
}

async function renameBundle(directory, newName, info) {
  const contents = path.join(directory, 'Contents');
  const manifest = path.join(contents, 'Info.plist');
  const original = plist.parse(await fs.readFile(manifest, 'utf8'));
  const executable = original.CFBundleExecutable || path.basename(directory, '.app');
  await fs.rename(path.join(contents, 'MacOS', executable), path.join(contents, 'MacOS', newName));
  await fs.writeFile(manifest, plist.build({
    ...original, CFBundleName: newName, CFBundleDisplayName: newName, CFBundleExecutable: newName,
    CFBundleVersion: version, CFBundleShortVersionString: version, ...info
  }));
  const bundle = path.join(path.dirname(directory), newName + '.app');
  await fs.rename(directory, bundle);
  return bundle;
}

async function packageMac() {
  process.umask(0o022);
  const [electronZip, appArchive, destination, rcodesign, architecture = 'arm64'] = process.argv.slice(2);
  assert.ok(['arm64','x64'].includes(architecture), 'known macOS target');
  if (!electronZip || !appArchive || !destination || process.platform !== 'darwin' && !rcodesign) {
    throw new Error('Usage: npm run dist:mac -- <Electron macOS ARM64 ZIP> <app.asar> <output-directory> [rcodesign]');
  }
  assert.equal(JSON.parse(asar.extractFile(appArchive, 'package.json')).version, version, 'app version');
  const output = path.resolve(destination);
  await fs.mkdir(output, { recursive: true });
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'aryel-mac-'));
  try {
    execFileSync('unzip', ['-q', path.resolve(electronZip), '-d', stage]);
    const input = path.join(stage, 'Electron.app');
    const binary = await fs.open(path.join(input, 'Contents', 'MacOS', 'Electron'));
    try {
      const header = Buffer.alloc(8);
      await binary.read(header);
      assert.equal(header.readUInt32LE(0), 0xfeedfacf, 'Mach-O 64-bit');
      assert.equal(header.readUInt32LE(4), architecture === 'arm64' ? 0x0100000c : 0x01000007, 'macOS target architecture');
    } finally {
      await binary.close();
    }

    const hash = createHash('sha256').update(asar.getRawHeader(appArchive).headerString).digest('hex');
    const bundle = await renameBundle(input, 'Aryel', {
      CFBundleIdentifier: build.appId, CFBundleIconFile: 'aryel.icns', LSApplicationCategoryType: 'public.app-category.productivity',
      CFBundleURLTypes: [{ CFBundleURLName: build.appId + '.web', CFBundleTypeRole: 'Viewer', CFBundleURLSchemes: ['http', 'https'] }],
      CFBundleDocumentTypes: [
        { CFBundleTypeName: 'HTML', CFBundleTypeExtensions: ['html', 'htm'], LSItemContentTypes: ['public.html'], CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate' },
        { CFBundleTypeName: 'PDF', CFBundleTypeExtensions: ['pdf'], LSItemContentTypes: ['com.adobe.pdf'], CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate' },
        { CFBundleTypeName: 'AVIF', CFBundleTypeExtensions: ['avif'], CFBundleTypeMIMETypes: ['image/avif'], CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate' }
      ],
      NSCameraUsageDescription: 'Aryel, izin verdiğin sitelerde kamerayı kullanır.',
      NSMicrophoneUsageDescription: 'Aryel, izin verdiğin sitelerde mikrofonu kullanır.',
      ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash } }
    });
    const contents = path.join(bundle, 'Contents');
    const frameworks = path.join(contents, 'Frameworks');
    for (const name of await fs.readdir(frameworks)) {
      if (!/^Electron Helper(?: \([A-Za-z]+\))?\.app$/.test(name)) continue;
      const suffix = name.match(/\(([A-Za-z]+)\)/)?.[1]?.toLowerCase();
      await renameBundle(path.join(frameworks, name), name.replace(/^Electron/, 'Aryel').slice(0, -4), {
        CFBundleIdentifier: build.appId + '.helper' + (suffix ? '.' + suffix : '')
      });
    }
    const resources = path.join(contents, 'Resources');
    const png = await fs.readFile(path.join(__dirname, '..', 'assets', 'icon.png'));
    const header = Buffer.alloc(16);
    header.write('icns');
    header.writeUInt32BE(16 + png.length, 4);
    header.write('ic08', 8);
    header.writeUInt32BE(8 + png.length, 12);
    await fs.writeFile(path.join(resources, 'aryel.icns'), Buffer.concat([header, png]));
    await fs.rm(path.join(resources, 'default_app.asar'), { force: true });
    await fs.copyFile(appArchive, path.join(resources, 'app.asar'));
    await fs.copyFile(path.join(stage, 'LICENSE'), path.join(resources, 'LICENSE.electron.txt'));
    await fs.copyFile(path.join(stage, 'LICENSES.chromium.html'), path.join(resources, 'LICENSES.chromium.html'));
    execFileSync('chmod', ['-R', 'a+rX', bundle]);
    const appBin = path.join(contents, 'MacOS', 'Aryel');
    await hardenExecutable(appBin, true);
    if (process.platform === 'darwin') {
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--preserve-metadata=entitlements,requirements,flags,runtime', bundle], { stdio: 'inherit' });
      execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
    } else {
      execFileSync(path.resolve(rcodesign), ['sign', bundle], { stdio: 'inherit' });
      await verifyAdHoc(bundle, appBin);
    }
    const archive = path.join(output, 'Aryel-' + version + '-macOS-' + architecture + '.tar.xz');
    execFileSync('tar', ['-cJf', archive, '-C', stage, 'Aryel.app'], {
      stdio: 'inherit', env: { ...process.env, XZ_OPT: '-8 -T2' }
    });
    console.log(archive);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

packageMac().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
