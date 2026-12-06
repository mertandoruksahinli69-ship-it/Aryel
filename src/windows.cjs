'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { app, shell } = require('electron');
const { siteShortcut, downloadName } = require('./core.cjs');

const execute = promisify(execFile);
const APP_ID = 'app.aryel.browser';
const CLASS = 'Aryel.Url';
const CAPABILITIES = 'Software\\Clients\\StartMenuInternet\\Aryel\\Capabilities';
const FILE_TYPES = Object.freeze({
  '.avif': ['Aryel.AVIF', 'AVIF görseli'],
  '.htm': ['Aryel.HTML', 'HTML belgesi'],
  '.html': ['Aryel.HTML', 'HTML belgesi'],
  '.pdf': ['Aryel.PDF', 'PDF belgesi']
});

function windowsQuote(value) {
  return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&') + '"';
}

function registryEntries(executable) {
  const rows = [
    ['Software\\Classes\\' + CLASS, '', 'Aryel İnternet bağlantısı'],
    ['Software\\Classes\\' + CLASS, 'URL Protocol', ''],
    ['Software\\Classes\\' + CLASS + '\\DefaultIcon', '', windowsQuote(executable) + ',0'],
    ['Software\\Classes\\' + CLASS + '\\shell\\open\\command', '', windowsQuote(executable) + ' "%1"'],
    [CAPABILITIES, 'ApplicationName', 'Aryel'],
    [CAPABILITIES, 'ApplicationDescription', 'Aryel Web Browser'],
    [CAPABILITIES, 'ApplicationIcon', windowsQuote(executable) + ',0'],
    [CAPABILITIES + '\\URLAssociations', 'http', CLASS],
    [CAPABILITIES + '\\URLAssociations', 'https', CLASS],
    ['Software\\RegisteredApplications', 'Aryel', CAPABILITIES]
  ];
  const registered = new Set();
  for (const [extension, [id, label]] of Object.entries(FILE_TYPES)) {
    rows.push([CAPABILITIES + '\\FileAssociations', extension, id],
      ['Software\\Classes\\' + extension + '\\OpenWithProgids', id, '']);
    if (registered.has(id)) continue;
    registered.add(id);
    const key = 'Software\\Classes\\' + id;
    rows.push([key, '', label], [key + '\\DefaultIcon', '', windowsQuote(executable) + ',0'],
      [key + '\\shell\\open\\command', '', windowsQuote(executable) + ' --open-file "%1"']);
  }
  return rows;
}

function launcherPath() {
  if (process.platform !== 'win32' || !app.isPackaged) return null;
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (!path.isAbsolute(portable || '') || !/\.exe$/i.test(portable)) return process.execPath;
  const directory = process.env.LOCALAPPDATA;
  const installed = path.isAbsolute(directory || '') && path.join(directory, 'Programs', 'Aryel', 'Aryel.exe');
  return installed && existsSync(installed) ? installed : portable;
}

function regExe() {
  const root = process.env.SystemRoot && path.isAbsolute(process.env.SystemRoot) ? process.env.SystemRoot : 'C:\\Windows';
  return path.join(root, 'System32', 'reg.exe');
}

function defaultStatus() {
  const executable = launcherPath();
  if (!executable) return { supported: false, selected: false };
  return {
    supported: true,
    selected: ['http', 'https'].every(protocol => app.isDefaultProtocolClient(protocol, executable, []))
  };
}

async function defaultFileStatus() {
  const status = defaultStatus();
  if (!status.supported) return status;
  const files = await Promise.all(Object.entries(FILE_TYPES).map(async ([extension, [id, label]]) => {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\' + extension + '\\UserChoice';
    const result = await execute(regExe(), ['query', key, '/v', 'ProgId'], { windowsHide: true, timeout: 3500 })
      .catch(() => null);
    const progId = result?.stdout.match(/ProgId\s+REG_SZ\s+([^\r\n]+)/i)?.[1]?.trim();
    return { extension, label, selected: progId?.toLowerCase() === id.toLowerCase() };
  }));
  return { ...status, files };
}

async function openDefaultSettings() {
  const executable = launcherPath();
  if (!executable) return false;
  await fs.access(executable);
  for (const [key, name, data] of registryEntries(executable)) {
    await execute(regExe(),
      ['add', 'HKCU\\' + key, ...(name ? ['/v', name] : ['/ve']), '/t', 'REG_SZ', '/d', data, '/f'],
      { windowsHide: true, timeout: 6500 });
  }
  await shell.openExternal('ms-settings:defaultapps?registeredAppUser=Aryel')
    .catch(() => shell.openExternal('ms-settings:defaultapps'));
  return true;
}

function refreshTaskbar(pins) {
  const executable = launcherPath();
  if (!executable) return false;
  if (!pins.length) return app.setJumpList(null) === 'ok';
  const removed = new Set(app.getJumpListSettings().removedItems.map(item => item.args));
  const items = pins.flatMap(item => {
    const url = siteShortcut(item.url);
    if (!url) return [];
    const args = windowsQuote(url);
    if (removed.has(args)) return [];
    return [{
      type: 'task', program: executable, args, title: item.title, description: url,
      iconPath: executable, iconIndex: 0
    }];
  });
  return app.setJumpList(items.length ? [{ type: 'custom', name: 'Sabit siteler', items }] : null) === 'ok';
}

function siteDetails(item) {
  const executable = launcherPath();
  const url = siteShortcut(item.url);
  if (!executable || !url) return null;
  const suffix = createHash('sha256').update(url).digest('hex').slice(0, 10);
  const iconFile = path.join(app.getPath('userData'), 'site-icons', suffix + '.ico');
  const args = '--site-window ' + windowsQuote(url);
  return {
    executable, suffix, iconFile, args,
    appId: APP_ID + '.site.' + suffix,
    appIconPath: existsSync(iconFile) ? iconFile : executable,
    relaunchCommand: windowsQuote(executable) + ' ' + args,
    relaunchDisplayName: item.title
  };
}

function siteIconData(value) {
  if (typeof value !== 'string' || value.length > 28000 || !/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(value)) return null;
  const png = Buffer.from(value.slice('data:image/png;base64,'.length), 'base64');
  if (png.length < 32 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== 64 || png.readUInt32BE(20) !== 64) return null;
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = 64;
  header[7] = 64;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

async function createSiteLauncher(item, png) {
  const details = siteDetails(item);
  const appData = process.env.APPDATA;
  if (!details || !appData || !path.isAbsolute(appData)) return null;
  const directory = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Aryel');
  await fs.mkdir(directory, { recursive: true });
  const icon = siteIconData(png);
  if (icon) {
    await fs.mkdir(path.dirname(details.iconFile), { recursive: true });
    await fs.writeFile(details.iconFile, icon);
    details.appIconPath = details.iconFile;
  }
  const file = path.join(directory, downloadName(item.title).slice(0, 45) + ' (' + details.suffix + ').lnk');
  const written = shell.writeShortcutLink(file, 'create', {
    target: details.executable, args: details.args, cwd: path.dirname(details.executable), description: item.url,
    icon: details.appIconPath, iconIndex: 0, appUserModelId: details.appId
  });
  return written ? details : null;
}

module.exports = { APP_ID, defaultStatus, defaultFileStatus, openDefaultSettings, refreshTaskbar, createSiteLauncher, siteDetails, siteIconData, registryEntries, windowsQuote };
