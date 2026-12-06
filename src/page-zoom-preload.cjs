'use strict';

const { ipcRenderer } = require('electron');

if (process.isMainFrame && (location.protocol === 'https:' || location.protocol === 'http:')) {
  let last = -Infinity;
  window.addEventListener('wheel', event => {
    if (!event.isTrusted || !event.ctrlKey || event.altKey || !Number.isFinite(event.deltaY) ||
        event.deltaY === 0 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const now = performance.now();
    if (now - last < 64) return;
    last = now;
    ipcRenderer.send('aryel:page-wheel-zoom', event.deltaY < 0 ? 10 : -10);
  }, { capture: true, passive: false });
}
