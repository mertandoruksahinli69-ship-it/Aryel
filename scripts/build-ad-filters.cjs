'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');
const { FiltersEngine } = require('@ghostery/adblocker');

const [easyList, easyPrivacy] = process.argv.slice(2);
if (!easyList || !easyPrivacy) throw new Error('Usage: node scripts/build-ad-filters.cjs <EasyList.txt> <EasyPrivacy.txt>');
const source = [easyList, easyPrivacy].map(file => readFileSync(file, 'utf8'));
if (source.some(list => !list.startsWith('[Adblock Plus') || list.length < 100000)) {
  throw new Error('Expected complete EasyList and EasyPrivacy lists');
}
const engine = FiltersEngine.parse(source.join('\n'), {
  loadExtendedSelectors: false, loadPreprocessors: false, loadCSPFilters: false, enableHtmlFiltering: false
});
const output = join(__dirname, '..', 'src', 'filters', 'easylist-easyprivacy.bin.gz');
writeFileSync(output, gzipSync(engine.serialize(), { level: 9 }));
