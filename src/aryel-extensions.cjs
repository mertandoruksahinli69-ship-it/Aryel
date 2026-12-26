'use strict';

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

  blocks(details) {
    for (const entry of this.entries) {
      if (this.owner.state.settings[entry.setting] !== true || !entry.runtime.blocks?.(details)) continue;
      entry.blockedRequests++;
      return true;
    }
    return false;
  }

  documentReady(contents) {
    for (const { setting, runtime } of this.entries) {
      runtime.documentReady?.(contents, this.owner.state.settings[setting] === true);
    }
  }

  refresh() {
    for (const tab of this.owner.tabs) {
      const contents = tab.view?.webContents;
      if (contents && !contents.isDestroyed()) this.documentReady(contents);
    }
  }
}

module.exports = { AryelExtensions };
