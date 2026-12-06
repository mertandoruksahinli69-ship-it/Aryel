'use strict';

const { randomUUID } = require('node:crypto');
const { MAX_RECENT, text, webUrl } = require('./core.cjs');

const RETENTION_MS = 30 * 60 * 1000;

class RecentTabs {
  constructor({ clock = Date.now, enabled = true } = {}) {
    this.clock = clock;
    this.enabled = enabled;
    this.items = [];
  }

  prune() {
    const now = this.clock();
    const count = this.items.length;
    this.items = this.items.filter(item => item.expiresAt > now);
    return count !== this.items.length;
  }

  remember({ url, title, pinned = false }) {
    const parsed = this.enabled && webUrl(url);
    if (!parsed) return false;
    this.prune();
    this.items.unshift({ id: randomUUID(), url: parsed.href, title: text(title) || parsed.hostname,
      pinned: pinned === true, expiresAt: this.clock() + RETENTION_MS });
    if (this.items.length > MAX_RECENT) this.items.pop();
    return true;
  }

  list() {
    this.prune();
    return this.items.map(({ expiresAt, ...item }) => item);
  }

  nextExpiry() {
    this.prune();
    return this.items.length ? Math.min(...this.items.map(item => item.expiresAt)) : null;
  }

  reopen(id, open) {
    this.prune();
    const index = id === undefined ? 0 : this.items.findIndex(item => item.id === id);
    const item = this.items[index];
    if (!item || !open(item.url, { title: item.title, pinned: item.pinned })) return false;
    this.items.splice(index, 1);
    return true;
  }

  clear() { this.items = []; }
}

module.exports = { RecentTabs, RETENTION_MS };
