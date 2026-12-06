'use strict';

const glyphs = {
  split: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.4"/><path d="m4 17 4.8-4.3 3.1 2.8 3.4-3.6 5 4.6"/>',
  puzzle: '<path d="M8.5 5.5H5v5h2a2 2 0 1 1 0 4H5V19h5v-2a2 2 0 1 1 4 0v2h5v-5h-2a2 2 0 1 1 0-4h2V5.5h-4.5V4a1.5 1.5 0 1 0-3 0v1.5z"/>',
  key: '<circle cx="8.5" cy="9" r="4.5"/><path d="m12 12.5 7 7m-4-4 2-2m0 4 2-2"/>',
  eye: '<path d="M2.5 12s3.4-5.5 9.5-5.5 9.5 5.5 9.5 5.5-3.4 5.5-9.5 5.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.2"/>',
  eyeOff: '<path d="m4 4 16 16M3 12s1.6-2.6 4.6-4.2M11 6.6l1-.1c6.1 0 9.5 5.5 9.5 5.5a13.7 13.7 0 0 1-3 3.1M14.5 17.1a11 11 0 0 1-2.5.4C6 17.5 2.5 12 2.5 12"/>',
  left: '<path d="m11 6-6 6 6 6M5 12h14"/>',
  right: '<path d="m13 6 6 6-6 6m6-6H5"/>',
  up: '<path d="m6 14 6-6 6 6"/>',
  down: '<path d="m6 10 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  minimize: '<path d="M6 16h12"/>',
  maximize: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  restore: '<path d="M8.5 7V5.5h10v10H17"/><rect x="5" y="8.5" width="10" height="10" rx=".6"/>',
  reload: '<path d="M20 7v5h-5m4.5 0a7.5 7.5 0 1 0-2.2 5.3"/>',
  home: '<path d="m3.5 10 8.5-6.5 8.5 6.5v8.1a1.4 1.4 0 0 1-1.4 1.4H4.9a1.4 1.4 0 0 1-1.4-1.4z"/><path d="M9.5 19v-6h5v6"/>',
  search: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15.2 15.2 4.3 4.3"/>',
  'undo-tab': '<path d="m9 6-5 5 5 5M4 11h10a6 6 0 0 1 6 6v1"/>',
  bookmark: '<path d="M6 6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14l-6-4.4L6 20z"/>',
  star: '<path d="m12 3.8 2.5 5.25 5.8.8-4.2 4.06.98 5.74-5.08-2.74-5.08 2.74.98-5.74-4.2-4.06 5.8-.8z"/>',
  download: '<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 16.5v3h14v-3"/>',
  menu: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  lock: '<rect x="6" y="10" width="12" height="10" rx="2"/><path d="M8.5 10V7a3.5 3.5 0 0 1 7 0v3m-3.5 5v2"/>',
  unlock: '<rect x="6" y="10" width="12" height="10" rx="2"/><path d="M8.5 10V7a3.5 3.5 0 0 1 6.4-2m-2.9 10v2"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.7 12h16.6M12 3.5c5 4.4 5 12.6 0 17-5-4.4-5-12.6 0-17Z"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-8h.01"/>',
  warning: '<path d="M10.4 5.2 3.5 17.4a1.6 1.6 0 0 0 1.4 2.4h14.2a1.6 1.6 0 0 0 1.4-2.4L13.6 5.2a1.8 1.8 0 0 0-3.2 0Z"/><path d="M12 9v4.4m0 3.2h.01"/>',
  history: '<path d="M4 11a8 8 0 1 1 2 6.8M4 7v4h4m4-4v5l3 2"/>',
  sliders: '<path d="M5 5v14M12 5v14M19 5v14M3 9h4m3 6h4m3-7h4"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2h4.7l2 2h6.3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  trash: '<path d="M4.5 7h15M9 7V4.5h6V7m3 0-.8 12a1 1 0 0 1-1 1H7.8a1 1 0 0 1-1-1L6 7m4 4v5m4-5v5"/>',
  edit: '<path d="m14.7 6.2 3.1 3.1M5 19l3.7-.8L19 7.9a2.2 2.2 0 0 0-3.1-3.1L5.8 15.2z"/>',
  external: '<path d="M13 5h6v6m0-6-8.6 8.6m7 0v4.9H5.5V6.7h5"/>',
  fullscreen: '<path d="M8.5 5H5v3.5m10.5-3.5H19v3.5M5 15.5V19h3.5m10.5-3.5V19h-3.5"/>',
  incognito: '<path d="m6 10 1.8-5.5L12 6l4.2-1.5L18 10M4 10h16m-4.7 6.1c-1.5-1.2-2.3-1.2-3.3-.3-1-.9-1.8-.9-3.3.3"/><circle cx="7.6" cy="16.4" r="2.6"/><circle cx="16.4" cy="16.4" r="2.6"/>',
  shield: '<path d="M12 3.5 19 6v5.5c0 4.2-3.1 7.6-7 9-3.9-1.4-7-4.8-7-9V6z"/><path d="m9.1 12.1 2.1 2.1 4-4.2"/>',
  user: '<circle cx="12" cy="8" r="3.4"/><path d="M5.7 19v-1.4a6.3 6.3 0 0 1 12.6 0V19"/>',
  performance: '<path d="m13 3-7 10h5l-1 8 8-11h-5z"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3.5-12-1 14"/>',
  play: '<path d="m9 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M9 6v12m6-12v12" stroke-width="2.5"/>',
  tab: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4.5 9h15"/>',
  duplicate: '<rect x="8" y="8" width="11" height="11" rx="1.5"/><path d="M15.5 8V5H5v10.5h3"/>',
  check: '<path d="m5.5 12 4.3 4.3 8.7-9"/>',
  keyboard: '<rect x="3.5" y="6.5" width="17" height="11" rx="2"/><path d="M7 10h.01m3 0h.01m4 0h.01m3 0h.01M7 13.5h.01m3 0h4m3 0h.01"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="1.5"/><path d="M15.5 8V5H5v10.5h3"/>',
  undo: '<path d="m9 7-5 5 5 5m-5-5h10a5 5 0 0 1 5 5"/>',
  redo: '<path d="m15 7 5 5-5 5m5-5H10a5 5 0 0 0-5 5"/>',
  scissors: '<circle cx="6" cy="7" r="2.4"/><circle cx="6" cy="17" r="2.4"/><path d="m8 8.6 12 9m-12-2.2 12-9"/>',
  clipboard: '<path d="M9 6H6v14h12V6h-3"/><rect x="9" y="4" width="6" height="4" rx="1"/><path d="M9 12h6m-6 4h4"/>',
  select: '<path d="M8 4H4v4m12-4h4v4m0 8v4h-4M8 20H4v-4M8 12h8"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 4v5m8-5v5M4 11h16m-12 4h2m4 0h2"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 4v16m5-10v10m-5-5h10"/>',
  layers: '<path d="m12 4 8 4-8 4-8-4 8-4Zm-8 8 8 4 8-4m-16 4 8 4 8-4"/>',
  volume: '<path d="M4 9.5h3L12 5v14l-5-4.5H4zM15 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  sleep: '<path d="M16.5 16.5a7.8 7.8 0 0 1-9-9A7.8 7.8 0 1 0 16.5 16.5ZM15 5h4l-4 4h4"/>',
  file: '<path d="M6 4h7l5 5v11H6zM13 4v5h5m-9 4h6m-6 3h5"/>',
  pin: '<path d="m8 3.5 8 0-1 6 3 3.5H6l3-3.5zm4 9.5v7.5"/>',
  moon: '<path d="M20 15a8.5 8.5 0 0 1-11-11A8.5 8.5 0 1 0 20 15Z"/>'
};

function makeIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = glyphs[name] || glyphs.globe;
  return svg;
}

function setIcon(element, name) {
  if (element.dataset.currentIcon === name) return;
  element.querySelector(':scope > svg')?.remove();
  element.prepend(makeIcon(name));
  element.dataset.currentIcon = name;
}
