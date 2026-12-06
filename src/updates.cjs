'use strict';

const { createHash } = require('node:crypto');
const { createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repository = 'mertandoruksahinli69-ship-it/Aryel';
const channel = 'https://api.github.com/repos/' + repository + '/releases/latest';
const downloadHosts = new Set(['github.com', 'raw.githubusercontent.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const maxSize = 512 * 1024 * 1024;
const maxReleaseMetadataBytes = 1024 * 1024;
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;

function stableVersion(release) {
  const version = typeof release?.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : '';
  return versionPattern.test(version) && release.draft === false && release.prerelease === false ? version : null;
}

function isNewer(version, current) {
  if (typeof current !== 'string' || !versionPattern.test(current)) return false;
  const installed = current.split('.').map(Number);
  return version.split('.').map((part, index) => Number(part) - installed[index]).find(part => part !== 0) > 0;
}

function latestInstaller(release, current) {
  const version = stableVersion(release);
  if (!version || !isNewer(version, current)) return null;
  const name = 'Aryel-Setup-' + version + '-x64.exe';
  const url = 'https://github.com/' + repository + '/releases/download/' + release.tag_name + '/' + name;
  const asset = Array.isArray(release.assets) && release.assets.find(item => item?.name === name &&
    item.browser_download_url === url && item.state === 'uploaded' && Number.isSafeInteger(item.size) &&
    item.size > 0 && item.size <= maxSize && /^sha256:[a-f0-9]{64}$/.test(item.digest));
  if (asset) return { version, name, url, size: asset.size, sha256: asset.digest.slice(7) };
  if (typeof release.body !== 'string') return null;
  const distributions = [...release.body.matchAll(/^<!-- aryel-distribution-v1: ([a-f0-9]{40}) ([1-9]\d{0,8}) sha256:([a-f0-9]{64}) -->$/gm)];
  if (distributions.length !== 1) return null;
  const [, commit, length, sha256] = distributions[0];
  const size = Number(length);
  if (size > maxSize) return null;
  const raw = 'https://raw.githubusercontent.com/' + repository + '/' + commit + '/' + name;
  return { version, name, url: raw, size, sha256 };
}

function channelError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function readRelease(response) {
  const invalid = () => channelError('ARYEL_RELEASE_METADATA', 'Release metadata could not be read or verified');
  const expectedBytes = Number(response.headers.get('content-length'));
  if (!response.body || expectedBytes > maxReleaseMetadataBytes) {
    await response.body?.cancel();
    throw invalid();
  }
  const chunks = [];
  let count = 0;
  for await (const chunk of response.body) {
    count += chunk.byteLength;
    if (count > maxReleaseMetadataBytes) throw invalid();
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw invalid();
  }
}

async function checkRelease(current, request = fetch) {
  if (typeof current !== 'string' || !versionPattern.test(current)) {
    throw channelError('ARYEL_RELEASE_METADATA', 'Installed version is not a valid stable version');
  }
  const response = await request(channel, {
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'error', signal: AbortSignal.timeout(12000)
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw channelError('ARYEL_RELEASE_UNAVAILABLE', 'Release channel is unavailable');
  }
  const release = await readRelease(response);
  const version = stableVersion(release);
  if (!version) throw channelError('ARYEL_RELEASE_METADATA', 'Stable release metadata is not valid');
  if (!isNewer(version, current)) return null;
  const verified = latestInstaller(release, current);
  if (!verified) throw channelError('ARYEL_RELEASE_UNVERIFIED', 'New release has no verified Windows installer');
  return verified;
}

async function getAsset(initial, request, signal) {
  let url = new URL(initial);
  for (let attempt = 0; attempt < 5; attempt++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !downloadHosts.has(url.hostname)) {
      throw new Error('Invalid release download URL');
    }
    const response = await request(url, { redirect: 'manual', signal });
    if (response.status === 200 && response.body) return response.body;
    await response.body?.cancel();
    const destination = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !destination) break;
    url = new URL(destination, url);
  }
  throw new Error('Release download failed');
}

async function stageInstaller(release, temp, request = fetch, { signal, onProgress } = {}) {
  if (typeof release?.version !== 'string' || !versionPattern.test(release.version) ||
      release.name !== 'Aryel-Setup-' + release.version + '-x64.exe' ||
      !Number.isSafeInteger(release.size) || release.size < 1 || release.size > maxSize ||
      !/^[a-f0-9]{64}$/.test(release.sha256)) {
    throw channelError('ARYEL_RELEASE_UNVERIFIED', 'Invalid update metadata');
  }
  const timeout = AbortSignal.timeout(240000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  combined.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(temp, 'aryel-update-'));
  const target = path.join(dir, release.name);
  const hash = createHash('sha256');
  let received = 0;
  const validate = new Transform({
    transform(bytes, _encoding, callback) {
      received += bytes.length;
      if (received > release.size) return callback(new Error('Invalid update size'));
      hash.update(bytes);
      onProgress?.(received, release.size);
      callback(null, bytes);
    }
  });
  try {
    const response = await getAsset(release.url, request, combined);
    await pipeline(response, validate, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal: combined });
    combined.throwIfAborted();
    if (received !== release.size || hash.digest('hex') !== release.sha256) throw new Error('Invalid update digest');
    return { target, dir };
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true });
    throw error;
  }
}

async function startInstaller(file) {
  const child = spawn(file, ['/NORESTART', '/CLOSEAPPLICATIONS', '/NORESTARTAPPLICATIONS'], {
    detached: true, stdio: 'ignore', cwd: path.dirname(file)
  });
  await once(child, 'spawn');
  child.unref();
}

const desktopChannel = 'https://api.github.com/repos/' + repository + '/releases?per_page=25';
const legacyDistribution = {
  version: '1.6.3',
  ref: '06e7d8c2d4815302be7817f0c9904f97b3868ed3',
  assets: {
    'macOS-arm64.tar.xz': '8f622ce1cc46c176de9359f2979b87cfb15c44496f3f4c2d3be1336150aef8a5',
    'linux-x64.deb': '1b9297b6abea509f1d11038cd8ce842e962509bc431886ae39822ea6b978afd1',
    'linux-arm64.deb': '129d1d3c742ec6833a854ee2e4ea22f455ff6a337fddb8a61fd9e922c004d4ec'
  }
};
function desktopError(code, message) { return Object.assign(new Error(message), { code }); }
function desktopNewer(candidate, current) {
  const installed = current.split('.').map(Number);
  return candidate.split('.').map((part, i) => Number(part) - installed[i]).find(delta => delta !== 0) > 0;
}
function desktopTarget(platform, arch) {
  if (!['x64', 'arm64'].includes(arch)) return null;
  if (platform === 'linux') return 'linux-' + arch + '.deb';
  if (platform === 'darwin') return 'macOS-' + arch + '.tar.xz';
  return null;
}
async function checkDesktopRelease(current, platform, arch, request = fetch) {
  const target = desktopTarget(platform, arch);
  if (!target || !versionPattern.test(current)) throw desktopError('ARYEL_RELEASE_METADATA', 'Unsupported desktop update target');
  const response = await request(desktopChannel, {
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'error', signal: AbortSignal.timeout(12000)
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw desktopError('ARYEL_RELEASE_UNAVAILABLE', 'Desktop release channel is unavailable');
  }
  const cap = 1024 * 1024;
  if (!response.body || Number(response.headers.get('content-length')) > cap) {
    await response.body?.cancel();
    throw desktopError('ARYEL_RELEASE_METADATA', 'Desktop release metadata exceeds bounds');
  }
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > cap) throw desktopError('ARYEL_RELEASE_METADATA', 'Desktop release metadata exceeds bounds');
    chunks.push(Buffer.from(chunk));
  }
  let releases;
  try { releases = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw desktopError('ARYEL_RELEASE_METADATA', 'Desktop release metadata is invalid JSON'); }
  if (!Array.isArray(releases) || releases.length > 25) throw desktopError('ARYEL_RELEASE_METADATA', 'Invalid desktop release list');
  let newest = null;
  for (const release of releases) {
    if (release?.draft !== false || release?.prerelease !== false || typeof release.tag_name !== 'string') continue;
    const version = release.tag_name.slice(1);
    if (!versionPattern.test(version) || release.tag_name !== 'v' + version || (newest && !desktopNewer(version, newest.version))) continue;
    const name = 'Aryel-' + version + '-' + target;
    const url = 'https://github.com/' + repository + '/releases/download/v' + version + '/' + name;
    const matches = Array.isArray(release.assets) ? release.assets.filter(asset => asset && asset.name === name) : [];
    const asset = matches.length === 1 ? matches[0] : null;
    if (asset && asset.browser_download_url === url && asset.state === 'uploaded' &&
        Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= maxSize && /^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
      newest = { version, name, url, size: asset.size, sha256: asset.digest.slice(7) };
    }
    if (version === legacyDistribution.version && !matches.length && Object.hasOwn(legacyDistribution.assets, target)) {
      newest = { version, name,
        url: 'https://raw.githubusercontent.com/' + repository + '/' + legacyDistribution.ref + '/' + name,
        sha256: legacyDistribution.assets[target] };
    }
  }
  if (!newest) throw desktopError('ARYEL_RELEASE_UNVERIFIED', 'No verified package for this desktop target');
  return desktopNewer(newest.version, current) ? newest : null;
}

module.exports = { latestInstaller, checkRelease, checkDesktopRelease, stageInstaller, startInstaller };
