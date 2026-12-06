'use strict';

const { randomUUID } = require('node:crypto');
const { parse } = require('parse5');
const { MAX_BOOKMARKS, MAX_BOOKMARK_FOLDERS, bookmarkOrder, text, bookmarkUrl, titleOf } = require('./core.cjs');

const escape = input => String(input).replace(/[&<>"']/g, match => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[match]);

function importBookmarks(html, target) {
  const document = parse(html, { scriptingEnabled: false });
  const folderByName = new Map(target.folders.map(item => [(item.parent || '') + '\n' + item.name, item.id]));
  const known = new Map();
  const seen = new Map();
  for (const item of target.bookmarks) {
    const key = item.folder + '\n' + item.url;
    known.set(key, (known.get(key) || 0) + 1);
  }
  let added = 0;
  let order = 0;
  const stack = [{ node: document, folder: '', previousFolder: '' }];
  while (stack.length) {
    const { node, folder, previousFolder } = stack.pop();
    if (node.tagName === 'a') {
      const url = bookmarkUrl(node.attrs?.find(attribute => attribute.name === 'href')?.value);
      if (!url) continue;
      const key = folder + '\n' + url;
      const count = (seen.get(key) || 0) + 1;
      seen.set(key, count);
      if (count > (known.get(key) || 0) && target.bookmarks.length < MAX_BOOKMARKS) {
        target.bookmarks.push({ id: randomUUID(), title: nodeText(node) || titleOf(url), url, folder, addedAt: Date.now(), order: order++ });
        added++;
      }
      continue;
    }
    let current = folder;
    const name = node.tagName === 'dl' && text(previousFolder, 100);
    if (name) {
      const key = folder + '\n' + name;
      if (!folderByName.has(key) && target.folders.length < MAX_BOOKMARK_FOLDERS) {
        const id = randomUUID();
        target.folders.push({ id, name, ...(folder && { parent: folder }), order: order++ });
        folderByName.set(key, id);
      }
      current = folderByName.get(key) || folder;
    }
    let pending = '';
    const traversal = [];
    for (const child of node.childNodes || []) {
      if (child.tagName === 'h3') pending = nodeText(child);
      traversal.push({ node: child, folder: current, previousFolder: pending });
      if (child.tagName === 'dl') pending = '';
    }
    for (let i = traversal.length - 1; i >= 0; i--) stack.push(traversal[i]);
  }
  return added;
}

function nodeText(node) {
  let content = '';
  const stack = [...(node.childNodes || [])].reverse();
  while (stack.length && content.length < 260) {
    const item = stack.pop();
    if (item.nodeName === '#text') content += item.value;
    else if (item.childNodes) {
      for (let i = item.childNodes.length - 1; i >= 0; i--) stack.push(item.childNodes[i]);
    }
  }
  return text(content.replace(/\s+/g, ' '));
}

function exportBookmarks(state) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Aryel yer imleri</TITLE>', '<H1>Aryel yer imleri</H1>', '<DL><p>'
  ];
  const entries = [
    ...state.bookmarks.map(bookmark => ({ ...bookmark, parent: bookmark.folder })),
    ...state.folders.map(folder => ({ ...folder, parent: folder.parent || '' }))
  ];
  const byFolder = Map.groupBy(entries.sort(bookmarkOrder), entry => entry.parent);
  const anchor = bookmark => '<DT><A HREF="' + escape(bookmark.url) + '" ADD_DATE="' +
    Math.floor((bookmark.addedAt || Date.now()) / 1000) + '">' + escape(bookmark.title) + '</A>';
  const stack = [...(byFolder.get('') || [])].reverse();
  while (stack.length) {
    const item = stack.pop();
    if (!item) lines.push('</DL><p>');
    else if (item.url) lines.push(anchor(item));
    else {
      lines.push('<DT><H3>' + escape(item.name) + '</H3>', '<DL><p>');
      stack.push(null);
      const children = byFolder.get(item.id) || [];
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    }
  }
  return lines.concat('</DL><p>', '').join('\n');
}

module.exports = { importBookmarks, exportBookmarks };
