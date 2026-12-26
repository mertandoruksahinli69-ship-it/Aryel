'use strict';

const { webUrl } = require('./core.cjs');
const { AdBlocker } = require('./adblock.cjs');

const catalog = [
  {
    id: 'aryel-ad-blocker', setting: 'adBlock', name: 'Aryel Reklam Engelleyici',
    description: 'EasyList, EasyPrivacy ve Aryel kurallarıyla reklam ve takip isteklerini yüklenmeden engeller. Bu sayı, durdurulan ağ isteklerini gösterir.',
    Extension: AdBlocker
  }
];

class AryelExtensions {
  constructor(owner) {
    this.owner = owner;
    this.paused = new WeakMap();
    this.entries = catalog.map(entry => ({ ...entry, runtime: new entry.Extension(), blockedRequests: 0 }));
  }

  list() {
    return this.entries.map(({ id, name, description, setting, blockedRequests }) => ({
      id, name, description, builtin: true, active: this.owner.state.settings[setting] === true, blockedRequests
    }));
  }

  settingFor(id) {
    return this.entries.find(entry => entry.id === id)?.setting;
  }

  // A temporary exception belongs to one live tab and its top-level origin.
  // Never use a subframe or a Referer header to grant the exception.
  isPaused(contents) {
    const origin = this.paused.get(contents);
    if (!origin) return false;
    if (!contents.isDestroyed() && webUrl(contents.getURL())?.origin === origin) return true;
    this.paused.delete(contents);
    return false;
  }

  pauseForTab(contents, origin, pause) {
    if (!contents || contents.isDestroyed() || !origin || typeof pause !== 'boolean' ||
        !this.owner.state.settings.adBlock || webUrl(contents.getURL())?.origin !== origin) return false;
    if (pause) this.paused.set(contents, origin);
    else this.paused.delete(contents);
    this.documentReady(contents);
    return true;
  }

  blocks(details) {
    if (this.isPaused(details.webContents)) return false;
    for (const entry of this.entries) {
      if (this.owner.state.settings[entry.setting] !== true || !entry.runtime.blocks?.(details)) continue;
      entry.blockedRequests++;
      return true;
    }
    return false;
  }

  documentReady(contents) {
    for (const { setting, runtime } of this.entries) {
      runtime.documentReady?.(contents, this.owner.state.settings[setting] === true && !this.isPaused(contents));
    }
  }

  refresh() {
    if (!this.owner.state.settings.adBlock) this.paused = new WeakMap();
    for (const tab of this.owner.tabs) {
      const contents = tab.view?.webContents;
      if (contents && !contents.isDestroyed()) this.documentReady(contents);
    }
  }
}

module.exports = { AryelExtensions };
