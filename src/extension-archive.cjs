'use strict';

const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const yauzl = require('yauzl');

const MAX_BYTES = 110 * 1024 * 1024;
const openZip = promisify(yauzl.open);
const components = name => name.replace(/\/$/, '').split('/');

function archivePath(name) {
  const chunks = components(name);
  if (chunks.length > 35 || chunks.some(component => !component || component === '.' || component === '..'
      || /[<>:"\\|?*\u0000-\u001f]|[ .]$/.test(component)
      || /^(?:con|prn|aux|nul|com[¹²³1-9]|lpt[¹²³1-9])(?:\.|$)/i.test(component))) {
    throw new Error('Invalid extension entry');
  }
  return chunks;
}

async function extractExtension(file, directory) {
  const info = await fs.lstat(file);
  if (!info.isFile() || info.size > MAX_BYTES || !/\.(?:xpi|zip)$/i.test(file)) throw new Error('Invalid extension archive');
  const archive = await openZip(file, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true });
  const stream = promisify(archive.openReadStream.bind(archive));
  const used = new Set();
  let size = 0;
  let entries = 0;
  try {
    await new Promise((resolve, reject) => {
      archive.once('error', reject);
      archive.once('end', resolve);
      archive.on('entry', entry => {
        (async () => {
          const chunks = archivePath(entry.fileName);
          const key = chunks.join('/').toLowerCase();
          const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (++entries > 14000 || used.has(key) || [0o120000, 0o060000, 0o020000, 0o010000].includes(mode)) {
            throw new Error('Invalid archive structure');
          }
          used.add(key);
          if ((size += entry.uncompressedSize) > MAX_BYTES) throw new Error('Extension archive too large');
          const target = path.join(directory, ...chunks);
          if (entry.fileName.endsWith('/')) await fs.mkdir(target, { recursive: true });
          else {
            await fs.mkdir(path.dirname(target), { recursive: true });
            await pipeline(await stream(entry), createWriteStream(target, { flags: 'wx', mode: 0o600 }));
          }
          archive.readEntry();
        })().catch(reject);
      });
      archive.readEntry();
    });
  } finally {
    archive.close();
  }
  if (await fs.lstat(path.join(directory, 'manifest.json')).then(item => item.isFile(), () => false)) return directory;
  const folders = (await fs.readdir(directory, { withFileTypes: true }))
    .filter(item => item.isDirectory() && item.name !== '__MACOSX');
  if (folders.length === 1) return path.join(directory, folders[0].name);
  throw new Error('Invalid archive root');
}

module.exports = { extractExtension };
