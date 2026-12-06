'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { version } = require('../package.json');

const arches = { x64: ['amd64', 62], arm64: ['arm64', 183] };
const depends = [
  'libc6', 'libgcc-s1', 'libglib2.0-0 | libglib2.0-0t64', 'libnss3', 'libnspr4',
  'libatk1.0-0 | libatk1.0-0t64', 'libatk-bridge2.0-0 | libatk-bridge2.0-0t64',
  'libatspi2.0-0 | libatspi2.0-0t64', 'libcups2 | libcups2t64', 'libdbus-1-3',
  'libgtk-3-0 | libgtk-3-0t64', 'libcairo2', 'libpango-1.0-0', 'libasound2 | libasound2t64',
  'libx11-6', 'libxcomposite1', 'libxdamage1', 'libxext6', 'libxfixes3', 'libxrandr2',
  'libgbm1', 'libxcb1', 'libxkbcommon0', 'libexpat1', 'libudev1', 'xdg-utils'
];
const desktopEntry = `[Desktop Entry]
Type=Application
Name=Aryel
GenericName=Web Browser
GenericName[tr]=Web Tarayıcısı
Exec=/opt/Aryel/aryel %U
Icon=aryel
Terminal=false
StartupWMClass=Aryel
Categories=Network;WebBrowser;
MimeType=x-scheme-handler/http;x-scheme-handler/https;text/html;application/pdf;image/avif;
`;

async function packageLinux() {
  process.umask(0o022);
  const [sourceDir, architecture, destination] = process.argv.slice(2);
  if (!sourceDir || !Object.hasOwn(arches, architecture) || !destination) {
    throw new Error('Usage: npm run dist:linux -- <packed-directory> <x64|arm64> <output-directory>');
  }
  const source = path.resolve(sourceDir);
  const output = path.resolve(destination);
  const [debianArch, machine] = arches[architecture];
  const binary = await fs.open(path.join(source, 'aryel'));
  try {
    const header = Buffer.alloc(20);
    await binary.read(header);
    assert.equal(header.subarray(0, 6).toString('hex'), '7f454c460201', '64-bit ELF');
    assert.equal(header.readUInt16LE(18), machine, 'target Linux architecture');
  } finally {
    await binary.close();
  }

  const stage = await fs.mkdtemp(path.join(path.dirname(source), 'aryel-deb-'));
  try {
    await fs.chmod(stage, 0o755);
    const app = path.join(stage, 'opt', 'Aryel');
    const apps = path.join(stage, 'usr', 'share', 'applications');
    const icons = path.join(stage, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps');
    const control = path.join(stage, 'DEBIAN');
    await Promise.all([path.dirname(app), apps, icons, control, output].map(directory => fs.mkdir(directory, { recursive: true })));
    execFileSync('cp', ['-al', source, app]);
    execFileSync('chmod', ['-R', 'a+rX', app]);
    for (const unused of ['default_app.asar', 'app-update.yml']) {
      await fs.rm(path.join(app, 'resources', unused), { force: true });
    }
    const sandbox = path.join(app, 'chrome-sandbox');
    await fs.unlink(sandbox);
    await fs.copyFile(path.join(source, 'chrome-sandbox'), sandbox);
    await fs.chmod(sandbox, 0o4755);
    await fs.copyFile(path.join(__dirname, '..', 'assets', 'icon.png'), path.join(icons, 'aryel.png'));
    await fs.chmod(path.join(icons, 'aryel.png'), 0o644);
    await fs.writeFile(path.join(apps, 'aryel.desktop'), desktopEntry);
    await fs.writeFile(path.join(control, 'control'), [
      'Package: aryel', 'Version: ' + version, 'Architecture: ' + debianArch, 'Section: web', 'Priority: optional',
      'Maintainer: Aryel <237401157+mertandoruksahinli69-ship-it@users.noreply.github.com>',
      'Depends: ' + depends.join(', '), 'Recommends: libsecret-1-0', 'Homepage: https://aryel-browser.mertandoruk2947.chatgpt.site/',
      'Description: Aryel desktop web browser', ''
    ].join('\n'));
    const artifact = path.join(output, 'Aryel-' + version + '-linux-' + architecture + '.deb');
    execFileSync('dpkg-deb', ['--root-owner-group', '--threads-max=1', '-Zxz', '-z7', '--build', stage, artifact], {
      stdio: 'inherit', env: { ...process.env, TMPDIR: path.dirname(stage) }
    });
    assert.equal(execFileSync('dpkg-deb', ['--field', artifact, 'Architecture'], { encoding: 'utf8' }).trim(), debianArch);
    console.log(artifact);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

packageLinux().catch(error => { console.error(error.message); process.exitCode = 1; });
