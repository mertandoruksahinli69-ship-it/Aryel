'use strict';

const { readdirSync, statSync, rmSync } = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getPath7za } = require('app-builder-lib/out/toolsets/7zip');

const project = path.resolve(__dirname, '..');
const source = path.join(project, 'release', 'win-unpacked');
const destination = path.join(project, 'release', 'aryel-engine-install.7z');
const supported = new Set(['en-US.pak', 'en-GB.pak', 'tr.pak']);
const excluded = readdirSync(path.join(source, 'locales')).filter(name => !supported.has(name))
  .map(name => 'locales/' + name);

function directorySize(directory, prefix = '') {
  let total = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (excluded.includes(name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) total += directorySize(file, name + '/');
    else if (entry.isFile()) total += statSync(file).size;
  }
  return total;
}

async function compress() {
  const path7za = await getPath7za();
  rmSync(destination, { force: true });
  const result = spawnSync(path7za, ['a', '-mx=9', '-mmt=3', '-mtm=off', '-mta=off', '-mtc=off', destination, '.',
    ...excluded.map(name => '-x!' + name)], { cwd: source, stdio: 'inherit' });
  if (result.status !== 0) {
    rmSync(destination, { force: true });
    throw result.error || new Error('7-Zip compression failed: ' + result.status);
  }
  console.log('Inno Setup /DPayloadBytes=' + directorySize(source));
}

compress().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
