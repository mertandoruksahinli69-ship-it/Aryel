'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {checkDesktopRelease} = require('../src/updates.cjs');
const root = 'https://github.com/mertandoruksahinli69-ship-it/Aryel/releases/download/';
const release = (version, targets = [], overrides = {}) => ({tag_name:'v'+version, prerelease:false,draft:false,
  assets:targets.map(target=>{const name='Aryel-'+version+'-'+target; return {name, state:'uploaded',size:140,
  digest:'sha256:'+'e'.repeat(64), browser_download_url:root+'v'+version+'/'+name};}), ...overrides});
const lookup = (data) => async (url, options) => {
  assert.match(url, /releases\?per_page=25$/); assert.equal(options.redirect,'error'); return Response.json(data);
};
test('platform channel searches stable native packages without downgrading or selecting a different architecture', async()=>{
  const data = [release('1.6.6',['linux-x64.deb']),release('1.6.3'), release('1.6.4',['macOS-arm64.tar.xz','macOS-x64.tar.xz']),
    release('1.6.5',['linux-arm64.deb']),release('1.7.0',['macOS-arm64.tar.xz'],{prerelease:true})];
  assert.equal((await checkDesktopRelease('1.6.3','linux','x64',lookup(data))).version,'1.6.6');
  assert.equal((await checkDesktopRelease('1.6.3','linux','arm64',lookup(data))).version,'1.6.5');
  assert.equal((await checkDesktopRelease('1.6.3','darwin','arm64',lookup(data))).version,'1.6.4');
  assert.equal((await checkDesktopRelease('1.6.3','darwin','x64',lookup(data))).version,'1.6.4');
  assert.equal(await checkDesktopRelease('1.6.5','darwin','arm64',lookup(data)),null);
  const legacy = await checkDesktopRelease('1.6.0','darwin','arm64',lookup([release('1.6.3')]));
  assert.equal(legacy.version,'1.6.3'); assert.match(legacy.sha256,/^[a-f0-9]{64}$/);
  await assert.rejects(checkDesktopRelease('1.6.3','darwin','x64',lookup([release('1.6.3')])),{code:'ARYEL_RELEASE_UNVERIFIED'});
});
test('platform channel rejects unverified assets and draft releases', async()=>{
  const good = release('1.6.5',['linux-x64.deb']); const badDigest = release('1.6.6',['linux-x64.deb']);
  badDigest.assets[0].digest='';
  const badURL = release('1.6.7',['linux-x64.deb']); badURL.assets[0].browser_download_url='https://example.test/setup.deb';
  const duplicate = release('1.6.8',['linux-x64.deb','linux-x64.deb']);
  const draft = release('1.6.9',['linux-x64.deb'],{draft:true});
  assert.equal((await checkDesktopRelease('1.6.4','linux','x64',lookup([badURL,badDigest,draft,duplicate,good]))).version,'1.6.5');
});
