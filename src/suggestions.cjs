'use strict';

const { normalizeSearch } = require('./core.cjs');

// Keep normalized views of existing records, not duplicate history records.
// Weak keys let removed history and closed tabs go without explicit eviction.
const normalized = new WeakMap();
function fields(item) {
  const { title, url } = item;
  const entry = normalized.get(item);
  if (entry?.title === title && entry?.url === url) return entry;
  const result = { title, url, values: [normalizeSearch(title), normalizeSearch(url)] };
  normalized.set(item, result);
  return result;
}

async function findSuggestions(query, groups, { active = () => true, yieldCpu = () => new Promise(setImmediate) } = {}) {
  const words = normalizeSearch(query).split(/\s+/u).filter(Boolean);
  const used = new Set();
  const results = [];
  let scanned = 0;
  for (const [kind, items] of groups) {
    for (const item of items) {
      if (++scanned % 256 === 0) {
        await yieldCpu();
        if (!active()) return [];
      }
      if (!item || typeof item !== 'object' || used.has(item.url)) continue;
      if (words.length && !words.every(word => fields(item).values.some(value => value.includes(word)))) continue;
      used.add(item.url);
      results.push({ id: item.id, title: item.title, url: item.url, kind });
      if (results.length >= 6) return active() ? results : [];
    }
  }
  return active() ? results : [];
}

module.exports = { findSuggestions };
