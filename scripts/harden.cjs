'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
const { NtExecutable, NtExecutableResource, Data, Resource } = require('resedit');

module.exports = async function harden(context) {
  if (context.electronPlatformName === 'linux') {
    await hardenExecutable(path.join(context.appOutDir, 'aryel'), false);
    return;
  }
  if (context.electronPlatformName !== 'win32') return;
  const product = context.packager.appInfo.productFilename;
  const exePath = path.join(context.appOutDir, product + '.exe');
  const iconFile = Data.IconFile.from(await fs.readFile(path.join(context.packager.projectDir, 'assets', 'icon.ico')));
  const exe = NtExecutable.from(await fs.readFile(exePath), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  const iconGroups = Resource.IconGroupEntry.fromEntries(resources.entries);
  for (const group of iconGroups) {
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, iconFile.icons.map(item => item.data));
  }
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  for (const meta of versions) {
    const properties = { lang: 1033, codepage: 1200 };
    meta.setFileVersion(context.packager.appInfo.version, properties.lang);
    meta.setProductVersion(context.packager.appInfo.version, properties.lang);
    meta.setStringValues(properties, {
      ProductName: 'Aryel', FileDescription: 'Aryel Web Browser',
      CompanyName: 'Aryel', OriginalFilename: 'Aryel.exe', InternalName: 'Aryel',
      LegalCopyright: 'Copyright © 2026 Aryel'
    });
    meta.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);
  await fs.writeFile(exePath, Buffer.from(exe.generate()));
  await hardenExecutable(exePath, true);
};

async function hardenExecutable(exePath, embeddedIntegrity) {
  await flipFuses(exePath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: embeddedIntegrity,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
  });
}

module.exports.hardenExecutable = hardenExecutable;
