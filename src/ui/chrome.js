'use strict';

const $ = selector => document.querySelector(selector);
const els = {
  tabs: $('#tabs'), address: $('#address'), addressForm: $('#address-form'), star: $('#star'),
  site: $('#site-button'), stage: $('#stage'), home: $('#home'), homeQuery: $('#home-query'),
  suggestions: $('#suggestions'), suggestionsWrapper: $('#suggestions-wrapper'),
  find: $('#find-bar'), findInput: $('#find-input'), sidePanel: $('#side-panel'),
  panelBody: $('#panel-body'), panelTools: $('#panel-tools'), toast: $('#toast'),
  error: $('#error-page'), closePanel: $('#close-panel')
};
const systemTheme = matchMedia('(prefers-color-scheme: light)');
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
const permissionNames = {
  camera: 'Kamera', microphone: 'Mikrofon', geolocation: 'Konum',
  notifications: 'Bildirimler', fullscreen: 'Tam ekran', 'clipboard-read': 'Pano okuma'
};
const panels = {
  menu: ['Aryel menüsü', 'menu'], history: ['Geçmiş', 'history'], bookmarks: ['Yer imleri', 'bookmark'],
  downloads: ['İndirmeler', 'download'], settings: ['Ayarlar', 'sliders'], site: ['Site bilgileri', 'shield'],
  shortcuts: ['Klavye kısayolları', 'keyboard'], extensions: ['Eklentiler', 'puzzle'], passwords: ['Şifre yöneticisi', 'key'],
  pins: ['Sabit siteler', 'pin'], split: ['Bölünmüş görünüm', 'split'], fixes: ['Fixler', 'shield']
};
const settingsPages = {
  appearance: 'Görünüm', startup: 'Başlangıç', privacy: 'Gizlilik', downloads: 'İndirmeler',
  profiles: 'Profiller', performance: 'Performans', 'default-browser': 'Varsayılan tarayıcı',
  migration: 'Veri aktarımı', about: 'Hakkında'
};
const splitModes = [
  ['equal', 'Eşit iki bölme', 2], ['wide-left', 'Sol geniş', 2], ['wide-right', 'Sağ geniş', 2],
  ['three', 'Üç bölme', 3], ['grid', 'Dört bölme', 4]
];
const shortcutPairs = [
  ['Bölünmüş görünüm', 'Ctrl+Shift+S'], ['Sekmeyi ayrı pencereye taşı', 'Ctrl+Shift+M'], ['Eklentiler', 'Ctrl+Shift+E'],
  ['Yerel web dosyası aç', 'Ctrl+O'], ['Siteye dosya seç', 'Ctrl+Shift+U'],
  ['Yeni sekme', 'Ctrl+T'], ['Sekmeyi kapat', 'Ctrl+W'], ['Kapanan sekmeyi aç', 'Ctrl+Shift+T'],
  ['Sekmeler arasında geç', 'Ctrl+Tab'], ['Bir sekmeye geç', 'Ctrl+1…8'], ['Son sekmeye geç', 'Ctrl+9'],
  ['Adres çubuğuna geç', 'Ctrl+L'], ['Geri / ileri', 'Alt+← / Alt+→'], ['Sayfayı yenile', 'Ctrl+R'],
  ['Önbelleği kullanmadan yenile', 'Ctrl+Shift+R / Ctrl+F5'],
  ['Sayfada bul', 'Ctrl+F'], ['Yakınlaştır / uzaklaştır', 'Ctrl++ / Ctrl+− / Ctrl+Fare tekerleği'], ['Yakınlaştırmayı sıfırla', 'Ctrl+0'],
  ['Yer imi ekle', 'Ctrl+D'], ['Yer imleri', 'Ctrl+Shift+B'], ['Geçmiş', 'Ctrl+H'], ['İndirmeler', 'Ctrl+J'],
  ['Gizli pencere', 'Ctrl+Shift+N'], ['Tam ekran', 'F11']
];
const tabs = new Map();
const tabExitMotions = new Set();
const dateClock = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' });
const dateLong = new Intl.DateTimeFormat('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const panel = { kind: '', page: '', query: '', range: 'all', folder: undefined, offset: 0, editor: null, list: null, key: '', token: 0 };
let state;
let orderedTabs = [];
let stripMotion;
const tabMoveTiming = { duration: 260, easing: 'cubic-bezier(.35,.1,.35,1)', fill: 'backwards' };
let draggingTab = null;
let addressEdited = false;
let suggestionList = [];
let suggestionIndex = -1;
let suggestionJob = 0;
let suggestionTimer;
let suggestionPopup = '';
let layoutFrame = 0;
let layoutSignature = '';
let sidebarFrame = 0;
let sidebarWidth = 0;
let splitSignature = '';
const workspace = $('#workspace');
let toastTimer;
let listTimer;
let findTimer;
let findOpen = false;
const enginePickers = [...document.querySelectorAll('[data-engine-picker]')];
let engineOptions;
let passwordRevealTimer;

function node(tag, classes, textValue) {
  const element = document.createElement(tag);
  if (classes) element.className = classes;
  if (textValue !== undefined) element.textContent = textValue;
  return element;
}

function button(label, icon, handler, classes = 'soft-button', onlyIcon = false) {
  const control = node('button', classes, onlyIcon ? undefined : label);
  control.type = 'button';
  if (icon) control.prepend(makeIcon(icon));
  if (onlyIcon) {
    control.title = label;
    control.setAttribute('aria-label', label);
  }
  if (handler) control.addEventListener('click', handler);
  return control;
}

function titled(element, label) {
  const localized = shortcutLabel(label);
  element.title = localized;
  element.setAttribute('aria-label', localized);
}

function shortcutLabel(label) {
  return state?.versions.platform === 'darwin' ? label.replace(/Ctrl\+Tab|Ctrl\+/g,
    shortcut => shortcut === 'Ctrl+Tab' ? shortcut : '⌘+') : label;
}

function inputField(value, placeholder, label, max = 240) {
  const input = node('input', 'input');
  input.value = value || '';
  input.placeholder = placeholder || '';
  input.setAttribute('aria-label', label);
  input.maxLength = max;
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

function selectField(options, value, label) {
  const select = node('select', 'select');
  select.setAttribute('aria-label', label);
  for (const [key, title] of options) {
    const option = node('option', '', title);
    option.value = key;
    select.append(option);
  }
  select.value = value;
  return select;
}

async function command(name, value) {
  const result = await window.aryel.command(name, value).catch(() => null);
  return result?.ok ? result.value : undefined;
}

function sendLayout() {
  positionSuggestions();
  const rect = els.stage.getBoundingClientRect();
  const result = {
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    pageFullscreen: state?.pageFullscreen === true,
    panes: [...document.querySelectorAll('#split-region:not([hidden]) [data-pane-tab]')].map(element => {
      const pane = element.getBoundingClientRect();
      return { id: element.dataset.paneTab, x: pane.x, y: pane.y, width: pane.width, height: pane.height };
    }),
    radius: sidebarRadius(), visible: Boolean(state?.active && !state.active.home && !state.active.error && rect.width && rect.height)
  };
  const next = JSON.stringify(result);
  if (next === layoutSignature) return;
  layoutSignature = next;
  command('layout', result);
}

function updateLayout() {
  if (layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0;
    sendLayout();
  });
}

function sidebarTarget() {
  return Math.round(Math.min(428, Math.max(320, window.innerWidth * 0.32), window.innerWidth * 0.59));
}

function sidebarRadius() {
  return Math.round(Math.min(1, sidebarWidth / 130) * 15);
}

function setSidebarWidth(width) {
  sidebarWidth = width;
  workspace.style.setProperty('--sidebar-width', Math.round(width) + 'px');
  const radius = sidebarRadius();
  workspace.style.setProperty('--browser-radius', radius + 'px');
  workspace.style.setProperty('--browser-gap', Math.round(radius * 0.6) + 'px');
  sendLayout();
}

function animateSidebar(open, immediately = false) {
  cancelAnimationFrame(sidebarFrame);
  sidebarFrame = 0;
  const start = sidebarWidth;
  const target = open ? sidebarTarget() : 0;
  workspace.style.setProperty('--sidebar-inner', (open ? target : Math.max(start, sidebarTarget())) + 'px');
  if (open) {
    els.sidePanel.hidden = false;
    els.sidePanel.inert = false;
  } else els.sidePanel.inert = true;
  const finish = () => {
    sidebarFrame = 0;
    setSidebarWidth(target);
    if (!open) els.sidePanel.hidden = true;
  };
  if (immediately || systemMotion.matches || state?.settings.motion === 'reduced' || start === target) {
    finish();
    return;
  }
  const now = performance.now();
  const step = timestamp => {
    const progress = Math.min(1, (timestamp - now) / (open ? 290 : 240));
    if (progress >= 1) finish();
    else {
      setSidebarWidth(window.AryelMotion.slide(progress, start, target));
      sidebarFrame = requestAnimationFrame(step);
    }
  };
  sidebarFrame = requestAnimationFrame(step);
}

window.addEventListener('resize', () => {
  if (panel.kind) animateSidebar(true, true);
  else updateLayout();
});

function applyTheme() {
  if (!state) return;
  const { theme, motion } = state.settings;
  document.documentElement.dataset.theme = theme === 'system' ? systemTheme.matches ? 'light' : 'dark' : theme;
  document.documentElement.dataset.motion = motion;
}

function renderSearchEngines() {
  if (!engineOptions) {
    engineOptions = new Map(state.engines);
    for (const select of enginePickers) {
      for (const [key, label] of engineOptions) {
        const option = node('option', '', label);
        option.value = key;
        select.append(option);
      }
    }
  }
  for (const select of enginePickers) {
    select.value = state.settings.search;
    select.parentElement.dataset.engine = select.value;
    els.homeQuery.placeholder = engineOptions.get(select.value) + ' ile arama yapın veya adres yazın';
    els.address.placeholder = els.homeQuery.placeholder;
    select.parentElement.title = 'Arama motoru · ' + engineOptions.get(select.value);
  }
}

function reducedMotion() {
  return state?.settings.motion === 'reduced' || systemMotion.matches;
}

function stopChromeMotion() {
  stripMotion?.cancel();
  for (const tab of tabs.values()) {
    tab.motion?.cancel();
    tab.element.classList.remove('opening');
  }
  for (const motion of tabExitMotions) motion.cancel();
  if (sidebarFrame) animateSidebar(Boolean(panel.kind), true);
}

function newTabNode(tab) {
  const element = node('div', reducedMotion() ? 'tab' : 'tab opening');
  element.dataset.id = tab.id;
  const go = button(tab.title, null, () => command('tab.select', { id: tab.id }), 'tab-go');
  go.replaceChildren();
  go.setAttribute('role', 'tab');
  go.setAttribute('aria-controls', 'stage');
  const icon = node('span', 'tab-icon');
  const title = node('span', 'tab-label');
  const status = node('span', 'tab-state');
  go.append(icon, title, status);
  const close = button('Sekmeyi kapat', 'close', () => command('tab.close', { id: tab.id }), 'tab-close', true);
  element.append(go, close);
  element.addEventListener('animationend', () => element.classList.remove('opening'), { once: true });
  element.draggable = true;
  element.addEventListener('contextmenu', event => {
    event.preventDefault();
    command('tab.context', { id: tab.id });
  });
  element.addEventListener('auxclick', event => {
    if (event.button === 1) command('tab.close', { id: tab.id });
  });
  element.addEventListener('dragstart', event => {
    draggingTab = tab.id;
    event.dataTransfer.setData('text/x-aryel-tab', tab.id);
    event.dataTransfer.effectAllowed = 'move';
    element.classList.add('dragging');
  });
  element.addEventListener('dragover', event => {
    if (!draggingTab || draggingTab === tab.id) return;
    if (tabs.get(draggingTab)?.element.classList.contains('pinned') !== element.classList.contains('pinned')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = element.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    element.classList.toggle('drop-before', !after);
    element.classList.toggle('drop-after', after);
  });
  element.addEventListener('dragleave', event => {
    if (!element.contains(event.relatedTarget)) element.classList.remove('drop-before', 'drop-after');
  });
  element.addEventListener('drop', event => {
    event.preventDefault();
    if (draggingTab) command('tab.move', { id: draggingTab, target: tab.id, after: element.classList.contains('drop-after') });
    finishDrag();
  });
  element.addEventListener('dragend', finishDrag);
  return { element, go, icon, title, status, close, favicon: '', visual: '' };
}

function finishDrag() {
  draggingTab = null;
  for (const { element } of tabs.values()) element.classList.remove('dragging', 'drop-before', 'drop-after');
}

function animateTabExit(element, rect, viewport) {
  if (rect.right <= viewport.left || rect.left >= viewport.right || !rect.width) return;
  const layer = $('#tab-exits');
  const bounds = layer.getBoundingClientRect();
  const ghost = element.cloneNode(true);
  ghost.classList.remove('opening', 'dragging', 'drop-before', 'drop-after');
  ghost.draggable = false;
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('data-id');
  ghost.style.left = rect.left - bounds.left + 'px';
  ghost.style.top = rect.top - bounds.top + 'px';
  ghost.style.width = rect.width + 'px';
  ghost.style.height = rect.height + 'px';
  ghost.style.clipPath = 'inset(0 ' + Math.max(0, rect.right - viewport.right) + 'px 0 ' +
    Math.max(0, viewport.left - rect.left) + 'px)';
  layer.append(ghost);
  const animation = ghost.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(2px)' }], {
    duration: 112, easing: 'ease-out'
  });
  tabExitMotions.add(animation);
  animation.finished.catch(() => {}).then(() => {
    tabExitMotions.delete(animation);
    ghost.remove();
  });
}

function revealTab(element) {
  const rect = element.getBoundingClientRect();
  const region = els.tabs.getBoundingClientRect();
  if (rect.left < region.left) els.tabs.scrollLeft += rect.left - region.left - 1;
  else if (rect.right > region.right) els.tabs.scrollLeft += rect.right - region.right + 1;
}

function renderTabs(items, switched) {
  const ids = items.map(tab => tab.id);
  const live = new Set(ids);
  const reordered = ids.length !== orderedTabs.length || ids.some((id, index) => id !== orderedTabs[index])
    || items.some(tab => tabs.get(tab.id)?.pinned !== Boolean(tab.pinned));
  const animate = reordered && !reducedMotion();
  const before = animate ? new Map([...tabs].map(([id, tab]) => [id, tab.element.getBoundingClientRect()])) : null;
  const viewport = animate ? els.tabs.getBoundingClientRect() : null;
  if (reordered || reducedMotion()) {
    stripMotion?.cancel();
    for (const tab of tabs.values()) {
      tab.motion?.cancel();
      if (reordered) tab.element.classList.remove('opening');
    }
  }
  let restoreTabFocus = false;
  for (const [id, tab] of tabs) {
    if (live.has(id)) continue;
    if (tab.element.contains(document.activeElement)) restoreTabFocus = true;
    if (before) animateTabExit(tab.element, before.get(id), viewport);
    tab.element.remove();
    tabs.delete(id);
  }
  for (const [index, item] of items.entries()) {
    const tab = tabs.get(item.id) || newTabNode(item);
    tabs.set(item.id, tab);
    if (reordered) {
      const anchor = els.tabs.children[index] || null;
      if (anchor !== tab.element) els.tabs.insertBefore(tab.element, anchor);
    }
    if (tab.pinned !== Boolean(item.pinned)) {
      tab.pinned = Boolean(item.pinned);
      tab.element.classList.toggle('pinned', tab.pinned);
    }
    if (tab.active !== Boolean(item.active)) {
      tab.active = Boolean(item.active);
      tab.element.setAttribute('aria-current', String(tab.active));
      tab.go.setAttribute('aria-selected', String(tab.active));
      tab.go.tabIndex = tab.active ? 0 : -1;
      tab.close.tabIndex = tab.active ? 0 : -1;
    }
    if (tab.label !== item.title) {
      tab.label = item.title;
      tab.go.title = item.title;
      tab.go.setAttribute('aria-label', item.title);
      tab.title.textContent = item.title;
      tab.close.setAttribute('aria-label', item.title + ' sekmesini kapat');
    }
    if (typeof item.favicon === 'string' && tab.rawFavicon !== item.favicon) {
      tab.rawFavicon = item.favicon;
      tab.favicon = /^data:image\/(?:png|x-icon|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(item.favicon) ? item.favicon : '';
    }
    const favicon = tab.favicon;
    const visual = item.loading ? 'loading' : favicon || 'globe';
    if (visual !== tab.visual) {
      tab.visual = visual;
      if (item.loading) tab.icon.replaceChildren(node('span', 'spinner'));
      else if (favicon) {
        const image = node('img');
        image.src = favicon;
        image.alt = '';
        image.draggable = false;
        tab.icon.replaceChildren(image);
      } else tab.icon.replaceChildren(makeIcon('globe'));
    }
    const status = item.audible ? 'volume' : item.sleeping ? 'sleep' : '';
    if (status !== tab.status.dataset.currentIcon) {
      if (status) setIcon(tab.status, status);
      else { tab.status.replaceChildren(); tab.status.dataset.currentIcon = ''; }
    }
  }
  if (switched || restoreTabFocus) {
    const selected = tabs.get(items.find(tab => tab.active)?.id);
    if (selected) {
      revealTab(selected.element);
      if (restoreTabFocus) selected.go.focus({ preventScroll: true });
    }
  }
  if (before) {
    const positions = [...tabs].map(([id, tab]) => [id, tab, tab.element.getBoundingClientRect()]);
    // The scrollport would otherwise clip the last surviving tab at its old
    // position. Reserve the lost width without stretching the final flex items.
    // This also keeps the adjacent new-tab button in step with the strip.
    const lostWidth = viewport.width - els.tabs.getBoundingClientRect().width;
    if (lostWidth > .5) {
      const padding = parseFloat(getComputedStyle(els.tabs).paddingRight);
      stripMotion = els.tabs.animate([
        { paddingRight: padding + lostWidth + 'px' },
        { paddingRight: padding + 'px' }
      ], tabMoveTiming);
      stripMotion.currentTime = 0;
    }
    for (const [id, tab, final] of positions) {
      const initial = before.get(id);
      if (!initial?.width || !final.width) continue;
      const dx = initial.left - final.left;
      const dy = initial.top - final.top;
      const scale = initial.width / final.width;
      if (Math.abs(dx) < .6 && Math.abs(dy) < .6 && Math.abs(scale - 1) < .01) continue;
      tab.motion = tab.element.animate([
        { transform: 'translate(' + dx + 'px,' + dy + 'px) scaleX(' + scale + ')', transformOrigin: 'left center' },
        { transform: 'none', transformOrigin: 'left center' }
      ], tabMoveTiming);
      // Paint the previous visual position even before the animation's first frame.
      tab.motion.currentTime = 0;
    }
  }
  orderedTabs = ids;
}

function renderQuickLinks(items) {
  const saved = state.settings.shortcuts || [];
  const links = [...saved, ...items.filter(item => !saved.some(s => s.url === item.url))].slice(0, 8);
  const host = els.home.querySelector('#quick-links');
  host.replaceChildren(...links.map(item => {
    const control = button(item.title, null, () => visit(item.url), 'quick');
    const letter = item.letter || (!item.icon ? Array.from(item.title)[0]?.toLocaleUpperCase('tr-TR') : undefined);
    const badge = node('span', 'quick-icon', letter);
    badge.dataset.color = item.color || 'stone';
    const image = { 'https://tr.wikipedia.org/': 'wiki', 'https://www.youtube.com/': 'youtube',
      'https://www.reddit.com/': 'reddit', 'https://www.google.com/': 'google',
      'https://duckduckgo.com/': 'duckduckgo', 'https://aryel-browser.mertandoruk2947.chatgpt.site/eklentiler/': 'icon' }[item.url];
    if (image) {
      const logo = node('img');
      logo.alt = '';
      logo.src = image + '.png';
      badge.replaceChildren(logo);
    } else if (item.icon) badge.append(makeIcon(item.icon));
    control.replaceChildren(badge, node('span', 'quick-label', item.title));
    if (!saved.includes(item)) return control;
    const wrapper = node('div', 'saved-link');
    wrapper.append(control, button('Kısayolu kaldır · ' + item.title, 'close', () =>
      command('settings.update', { key: 'shortcuts', value: saved.filter(s => s !== item) }), 'icon-button', true));
    return wrapper;
  }));
  if (saved.length < 8) host.append(button('Kısayol ekle', 'plus', () => {
    $('#shortcut-form').hidden = false;
    $('#shortcut-form input').focus();
  }, 'icon-button add-shortcut', true));
}

function renderSplit() {
  const container = $('#split-region');
  const split = state.pageFullscreen ? null : state.split;
  container.hidden = !split;
  const signature = JSON.stringify(split);
  if (signature === splitSignature) return;
  splitSignature = signature;
  if (!split) {
    container.replaceChildren();
    return;
  }
  container.dataset.mode = split.mode;
  const previous = [...container.children];
  container.replaceChildren(...split.slots.map((tab, index) => {
    if (!tab && previous[index]?.classList.contains('split-empty')) return previous[index];
    const pane = node('section', 'split-pane' + (tab?.active ? ' active' : ''));
    if (!tab) {
      pane.classList.add('split-empty');
      const form = node('form', 'split-form');
      const input = inputField('', 'Adres veya arama', 'Bölme ' + (index + 1) + ' için adres');
      const open = button('Web sayfası aç', 'right', null, 'primary-button');
      open.type = 'submit';
      input.required = true;
      form.append(node('strong', '', 'Web sayfası ekle'), input, open);
      form.addEventListener('submit', event => {
        event.preventDefault();
        command('split.open', { index, query: input.value });
      });
      pane.append(form);
      return pane;
    }
    const header = node('header', 'split-header');
    const focus = button(tab.title, 'globe', () => command('tab.select', { id: tab.id }), 'split-title');
    focus.title = tab.title;
    header.append(focus,
      button('Ayrı pencereye taşı', 'external', () => command('tab.detach', { id: tab.id }), 'icon-button', true),
      button('Sekmeyi kapat', 'close', () => command('tab.close', { id: tab.id }), 'icon-button', true));
    const region = node('div', 'split-page', tab.error);
    region.dataset.paneTab = tab.id;
    pane.append(header, region);
    return pane;
  }));
}

function renderSplitSettings() {
  const layouts = node('div', 'split-layouts');
  for (const [mode, label, size] of splitModes) {
    const control = button('', null, () => command('split.set', { mode }), 'split-choice');
    control.setAttribute('aria-pressed', String(state.split?.mode === mode));
    const picture = node('span', 'split-diagram');
    picture.dataset.mode = mode;
    picture.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < size; index++) picture.append(node('span'));
    control.append(picture, node('span', '', label));
    layouts.append(control);
  }
  const actions = node('div', 'panel-controls');
  const detach = button('Ayrı pencereye taşı', 'external', () => command('tab.detach'));
  detach.disabled = !/^https?:/.test(state.active.url);
  actions.append(detach);
  if (state.split) actions.append(button('Bölünmüş görünümü kapat', 'close', () => command('split.set', { mode: 'off' })));
  els.panelBody.replaceChildren(card('Sekmeleri yan yana aç', null, layouts, actions));
}

function update(next) {
  const previous = state?.active;
  const wasReduced = reducedMotion();
  const switched = previous?.id !== next.active?.id;
  const urlChanged = previous?.url !== next.active?.url;
  state = next;
  if (!wasReduced && reducedMotion()) stopChromeMotion();
  if (state.versions.platform === 'darwin' && !document.documentElement.dataset.mac) {
    document.documentElement.dataset.mac = 'true';
    for (const control of document.querySelectorAll('[title*="Ctrl+"]')) control.title = shortcutLabel(control.title);
  }
  const active = state.active;
  applyTheme();
  renderSearchEngines();
  document.body.dataset.private = String(state.private);
  document.body.dataset.fullscreen = String(state.pageFullscreen);
  $('#private-badge').hidden = !state.private;
  $('#private-note').hidden = !state.private;
  $('#home-title').textContent = state.private ? 'Gizli pencere' : 'Aryel';
  if (state.pageFullscreen && panel.kind) closePanel();
  if (switched) {
    addressEdited = false;
    hideSuggestions();
    closeFind(false);
  }
  if (!active) return;
  const shield = $('#protection');
  const paused = active.protectionPaused || !state.settings.adBlock;
  shield.classList.toggle('off', paused);
  titled(shield, active.protectionPaused ? 'Bu sekmede reklam koruması duraklatıldı' :
    paused ? 'Reklam koruması kapalı' : 'Reklam koruması');
  renderTabs(state.tabs, switched);
  if (!addressEdited && (urlChanged || switched || document.activeElement !== els.address)) {
    els.address.value = active.home ? '' : active.url;
  }
  if (!active.home && urlChanged) els.homeQuery.value = '';
  const isSite = active.protocol === 'https:' || active.protocol === 'http:';
  els.stage.classList.toggle('showing-site', !active.home && !active.error && !(state.split && !state.pageFullscreen));
  renderDashboard(state);
  renderSplit();
  els.error.hidden = !active.error || Boolean(state.split && !state.pageFullscreen);
  if (active.error) {
    $('#error-title').textContent = active.error.title;
    $('#error-message').textContent = active.error.message;
    $('#error-code').textContent = active.error.code;
  }
  $('#back').disabled = !active.back;
  $('#reopen-tab').disabled = !state.recent.length;
  $('#reopen-tab').hidden = state.private;
  $('#forward').disabled = !active.forward;
  const reload = $('#reload');
  reload.disabled = active.home;
  reload.dataset.command = active.loading ? 'navigate.stop' : 'navigate.reload';
  setIcon(reload, active.loading ? 'close' : 'reload');
  titled(reload, active.loading ? 'Yüklemeyi durdur' : 'Yenile (Ctrl+R)');
  $('#load-progress').hidden = !active.loading;
  els.star.disabled = !isSite || active.loading || Boolean(active.error);
  els.star.setAttribute('aria-pressed', String(Boolean(active.bookmark)));
  titled(els.star, (active.bookmark ? 'Yer imi eklendi' : 'Yer imi ekle') + ' (Ctrl+D)');
  const pin = $('#site-pin');
  pin.disabled = !isSite || active.loading || Boolean(active.error) || state.private;
  pin.setAttribute('aria-pressed', String(Boolean(active.pinnedSite)));
  titled(pin, active.pinnedSite ? 'Sabit siteleri yönet' : 'Siteyi görev çubuğuna ekle');
  $('#site-passwords').hidden = state.private || !activeCredentialOrigin();
  els.site.disabled = !isSite;
  els.site.classList.toggle('encrypted', active.encrypted);
  els.site.classList.toggle('insecure', active.protocol === 'http:' || Boolean(active.error));
  setIcon(els.site, active.encrypted ? 'lock' : active.error ? 'warning' : isSite ? 'globe' :
    active.protocol === 'chrome-extension:' ? 'puzzle' : 'search');
  titled(els.site, active.encrypted ? 'Site bilgileri · HTTPS' : isSite ? 'Site bilgileri' : 'Adres veya arama');
  setIcon($('#maximize'), state.maximized ? 'restore' : 'maximize');
  titled($('#maximize'), state.maximized ? 'Önceki boyuta dön' : 'Büyüt');
  const count = $('#downloads-count');
  count.hidden = state.downloads === 0;
  count.textContent = state.downloads > 9 ? '9+' : String(state.downloads || '');
  $('#profile-letter').textContent = Array.from(state.profile.name)[0]?.toLocaleUpperCase('tr-TR') || '?';
  titled($('#profile-button'), 'Profiller · ' + state.profile.name);
  $('#find-count').textContent = state.find ? state.find.ordinal + ' / ' + state.find.matches : '';
  if (findOpen && (active.error || active.home)) closeFind(false);
  if (panel.kind) refreshPanel();
  updateLayout();
}

function hideSuggestions() {
  clearTimeout(suggestionTimer);
  suggestionJob++;
  suggestionList = [];
  suggestionIndex = -1;
  els.suggestionsWrapper.hidden = true;
  els.address.setAttribute('aria-expanded', 'false');
  els.address.removeAttribute('aria-activedescendant');
  closeSuggestionPopup();
}

function closeSuggestionPopup() {
  els.suggestionsWrapper.removeAttribute('data-native');
  if (!suggestionPopup) return;
  suggestionPopup = '';
  command('suggestions.popup');
}

function positionSuggestions() {
  if (els.suggestionsWrapper.hidden) return;
  const address = els.addressForm.getBoundingClientRect();
  els.suggestionsWrapper.style.left = Math.round(address.left) + 'px';
  els.suggestionsWrapper.style.width = Math.round(address.width) + 'px';
  if (!state?.split && (state?.active?.home || state?.active?.error)) {
    closeSuggestionPopup();
    return;
  }
  const rect = els.suggestionsWrapper.getBoundingClientRect();
  const root = document.documentElement;
  const popup = {
    request: suggestionJob, selected: suggestionIndex, items: suggestionList,
    x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.ceil(rect.height),
    theme: root.dataset.theme, style: root.dataset.style
  };
  const signature = JSON.stringify(popup);
  if (signature === suggestionPopup || !popup.width || !popup.height) return;
  suggestionPopup = signature;
  els.suggestionsWrapper.setAttribute('data-native', '');
  command('suggestions.popup', popup);
}

function renderSuggestions() {
  renderAddressSuggestions(els.suggestions, suggestionList, suggestionIndex,
    index => chooseSuggestion(suggestionList[index]));
  els.suggestionsWrapper.hidden = !suggestionList.length;
  els.address.setAttribute('aria-expanded', String(suggestionList.length > 0));
  if (suggestionIndex !== -1) els.address.setAttribute('aria-activedescendant', 'suggestion-' + suggestionIndex);
  else els.address.removeAttribute('aria-activedescendant');
  if (suggestionList.length) positionSuggestions();
  else closeSuggestionPopup();
}

function suggest() {
  clearTimeout(suggestionTimer);
  const request = ++suggestionJob;
  const query = els.address.value;
  if (!query.trim() || state?.private) { hideSuggestions(); return; }
  suggestionTimer = setTimeout(async () => {
    const results = await command('suggest', { query });
    if (request !== suggestionJob || document.activeElement !== els.address) return;
    suggestionList = results || [];
    suggestionIndex = -1;
    renderSuggestions();
  }, 55);
}

function chooseSuggestion(item) {
  hideSuggestions();
  addressEdited = false;
  if (item.kind === 'tab') command('tab.select', { id: item.id });
  else visit(item.url);
}

async function visit(url, newTab = false) {
  addressEdited = false;
  hideSuggestions();
  if (panel.kind && ['history', 'bookmarks'].includes(panel.kind)) closePanel();
  await command('navigate.url', { url, newTab });
  command('navigate.focus-page');
}

async function submitNavigation(raw) {
  const value = raw.trim();
  if (!value) return;
  hideSuggestions();
  const result = await command('navigate', { value });
  if (result === 'web' || result === 'blank') {
    addressEdited = false;
    els.address.blur();
    els.homeQuery.blur();
    command('navigate.focus-page');
  }
}

function focusAddress() {
  els.address.focus();
  els.address.select();
}

function openFind() {
  if (!state?.active || state.active.home || state.active.error) return;
  findOpen = true;
  els.find.hidden = false;
  els.findInput.focus();
  els.findInput.select();
  updateLayout();
}

function closeFind(focusPage = true) {
  if (!findOpen) return;
  findOpen = false;
  clearTimeout(findTimer);
  els.find.hidden = true;
  els.findInput.value = '';
  command('page.find-close');
  updateLayout();
  if (focusPage) command('navigate.focus-page');
}

function findMatches(next, forward = true) {
  if (!findOpen) return;
  clearTimeout(findTimer);
  command('page.find', { query: els.findInput.value, next, forward });
}

function showToast(message) {
  clearTimeout(toastTimer);
  els.toast.querySelector('span').textContent = message;
  els.toast.classList.toggle('in-toolbar', Boolean(state?.active && !state.active.home && !panel.kind));
  els.toast.hidden = false;
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3800);
}

function openPanel(kind, page, toggle = false) {
  if (!Object.hasOwn(panels, kind) || !state) return;
  if (toggle && panel.kind === kind && (!page || page === panel.page)) { closePanel(); return; }
  const alreadyOpen = Boolean(panel.kind);
  clearTimeout(passwordRevealTimer);
  Object.assign(panel, { kind, page: page || (kind === 'settings' ? 'appearance' : ''), query: '', range: 'all',
    folder: undefined, offset: 0, list: null, editor: null, key: '' });
  $('#panel-title').textContent = panels[kind][0];
  setIcon($('#panel-glyph'), panels[kind][1]);
  for (const element of document.querySelectorAll('#toolbar [data-panel]')) {
    const selected = element.dataset.panel === kind && (!element.dataset.page || element.dataset.page === page);
    element.classList.toggle('selected', selected);
    element.setAttribute('aria-expanded', String(selected));
  }
  setupPanelTools();
  els.panelBody.replaceChildren();
  if (!alreadyOpen) animateSidebar(true);
  else animatePanelContent();
  refreshPanel(true);
  if (toggle || alreadyOpen) els.closePanel.focus({ preventScroll: true });
  updateLayout();
}

function closePanel(focusPage = false) {
  if (!panel.kind) return;
  if (panel.kind === 'passwords') {
    clearTimeout(passwordRevealTimer);
    panel.editor = null;
    panel.list = null;
    els.panelBody.replaceChildren();
  }
  panel.kind = '';
  panel.token++;
  panel.key = '';
  animateSidebar(false, Boolean(state?.pageFullscreen));
  for (const element of document.querySelectorAll('#toolbar [data-panel]')) {
    element.classList.remove('selected');
    element.setAttribute('aria-expanded', 'false');
  }
  updateLayout();
  if (focusPage) {
    if (state?.active?.home) els.homeQuery.focus();
    else setTimeout(() => command('navigate.focus-page'), 0);
  }
}

function animatePanelContent() {
  els.panelBody.classList.remove('change');
  requestAnimationFrame(() => {
    els.panelBody.classList.add('change');
    setTimeout(() => els.panelBody.classList.remove('change'), 185);
  });
}

function setupPanelTools() {
  els.panelTools.replaceChildren();
  if (['bookmarks', 'history', 'downloads'].includes(panel.kind)) {
    const placeholder = { bookmarks: 'Yer imlerinde ara', history: 'Geçmişte ara', downloads: 'İndirmelerde ara' }[panel.kind];
    const search = inputField(panel.query, placeholder, placeholder);
    search.classList.add('panel-search');
    search.type = 'search';
    search.addEventListener('input', () => {
      panel.query = search.value;
      panel.offset = 0;
      clearTimeout(listTimer);
      const kind = panel.kind;
      listTimer = setTimeout(() => { if (panel.kind === kind) refreshPanel(true); }, 85);
    });
    els.panelTools.append(search);
  }
  if (panel.kind === 'downloads') {
    const form = node('form', 'batch-form');
    const lines = node('textarea', 'input');
    lines.maxLength = 24000;
    lines.placeholder = 'Her satıra bir HTTP veya HTTPS bağlantısı (en fazla 10)';
    lines.setAttribute('aria-label', 'İndirme bağlantıları');
    const send = button('İndirmeleri başlat', 'download', null, 'primary-button');
    send.type = 'submit';
    form.hidden = true;
    form.append(lines, send);
    form.onsubmit = async event => {
      event.preventDefault();
      const count = await runBusy(send, 'download.batch', { lines: lines.value });
      if (!count) return showToast('1–10 geçerli HTTP veya HTTPS bağlantısı girin.');
      form.reset();
      form.hidden = true;
      showToast(count + ' dosya istendi.');
    };
    els.panelTools.append(button('Çoklu indirme', 'plus', () => {
      form.hidden = !form.hidden;
      if (!form.hidden) lines.focus();
    }), form);
  }
  if (panel.kind === 'history') {
    const filters = [['all', 'Tüm zamanlar'], ['hour', 'Son bir saat'], ['today', 'Bugün'], ['week', 'Son 7 gün'], ['month', 'Son 30 gün']];
    const select = selectField(filters, panel.range, 'Geçmiş tarih aralığı');
    select.addEventListener('change', () => { panel.range = select.value; panel.offset = 0; refreshPanel(true); });
    const clear = button('Temizle', 'trash', () => command('history.clear', { range: panel.range }), 'danger-button');
    clear.id = 'clear-history';
    const options = node('div', 'panel-controls');
    options.append(select, clear);
    els.panelTools.append(options);
  }
  if (panel.kind === 'bookmarks') {
    const options = node('div', 'panel-controls');
    options.append(
      button('Yer imi ekle', 'plus', () => edit({ type: 'bookmark', draft: { folder: panel.folder } }), 'primary-button'),
      button('Klasör', 'folder', () => edit({ type: 'folder', draft: { parent: panel.folder } })),
      button('İçe aktar', 'down', () => command('bookmarks.import')),
      button('Dışa aktar', 'up', () => command('bookmarks.export'))
    );
    els.panelTools.append(options);
  }
  if (panel.kind === 'settings') {
    const nav = node('nav', 'settings-nav');
    nav.setAttribute('aria-label', 'Ayar sayfaları');
    for (const [key, label] of Object.entries(settingsPages)) {
      const entry = button(label, null, () => {
        if (panel.page === key) return;
        panel.page = key;
        panel.editor = null;
        setupPanelTools();
        els.panelBody.scrollTop = 0;
        animatePanelContent();
        refreshPanel(true);
        els.panelTools.querySelector('[data-page="' + key + '"]')?.focus();
      }, '');
      entry.dataset.page = key;
      entry.setAttribute('aria-pressed', String(panel.page === key));
      nav.append(entry);
    }
    els.panelTools.append(nav);
  }
  if (panel.kind === 'site') {
    const controls = node('div', 'panel-controls');
    controls.append(button('Adresi kopyala', 'copy', () => command('page.copy-url')),
      button('Şifre yöneticisi', 'key', () => openPanel('passwords')),
      button('Gizlilik ayarları', 'sliders', () => openPanel('settings', 'privacy')));
    els.panelTools.append(controls);
  }
  if (panel.kind === 'extensions') {
    const controls = node('div', 'panel-controls');
    if (!state.private) {
      const install = button('Klasörden yükle', 'plus', () => runBusy(install, 'extensions.install'), 'primary-button');
      const archive = button('ZIP veya XPI', 'folder', () => runBusy(archive, 'extensions.archive'));
      controls.append(install, archive);
    }
    for (const [browser, label] of [['chrome', 'Chrome Web Store'], ['firefox', 'Firefox Eklentileri']]) {
      controls.append(button(label, 'external', async () => {
        if (await command('extensions.store', { browser })) closePanel();
      }));
    }
    els.panelTools.append(controls);
  }
}

function setPanelSubtitle(message = '') {
  const subtitle = $('#panel-subtitle');
  subtitle.textContent = message;
  subtitle.hidden = !message;
  subtitle.title = message;
}

function panelKey() {
  const { kind, page, query, range, folder, offset } = panel;
  const active = state.active;
  const selected = panel.editor ? 'editor:' + (panel.editor.draft.id || 'new') + ':' + panel.editor.type : '';
  if (kind === 'history') return [kind, state.revision.history, state.recent.map(tab => tab.id).join(','), query, range, offset, selected].join('|');
  if (kind === 'bookmarks' || kind === 'downloads') return [kind, state.revision[kind], query, folder, offset, selected].join('|');
  if (kind === 'extensions') return [kind, active?.id, active?.url, active?.protectionPaused, state.revision.extensions].join('|');
  if (kind === 'pins') return kind + '|' + state.revision.pins;
  if (kind === 'split') return JSON.stringify([kind, state.active?.id, state.split?.mode]);
  if (kind === 'passwords') return [kind, state.revision.passwords, selected, active?.url, active?.loading, active?.error?.code].join('|');
  if (kind === 'settings') return JSON.stringify([kind, page, state.settings, state.profile, state.profiles, state.revision.permissions, selected]);
  if (kind === 'menu') return [kind, active?.id, active?.home, active?.zoom, active?.error?.code, state.recent.length, state.downloads].join('|');
  if (kind === 'site') return [kind, active?.url, active?.encrypted, active?.error?.code, state.revision.permissions].join('|');
  return kind;
}

async function refreshPanel(force = false) {
  if (!panel.kind || !state) return;
  const key = panelKey();
  if (!force && panel.key === key) return;
  panel.key = key;
  const token = ++panel.token;
  const { kind, page, query, range, folder, offset } = panel;
  let list;
  if (['bookmarks', 'history', 'downloads'].includes(kind)) {
    list = await command('library.list', { section: kind, query, range, folder, offset });
  }
  if (kind === 'settings' && page === 'privacy' || kind === 'site') {
    let origin;
    try { if (kind === 'site') origin = new URL(state.active?.url).origin; } catch {}
    list = await command('library.list', { section: 'permissions', origin });
  }
  if (kind === 'extensions') list = await command('extensions.list');
  if (kind === 'fixes') list = await command('fixes.list');
  if (kind === 'settings' && page === 'performance') list = await command('settings.gpu');
  if (kind === 'settings' && page === 'default-browser') list = await command('settings.default-status');
  if (kind === 'passwords' && !state.private) list = await command('passwords.list', { site: page === 'site' });
  if (token !== panel.token || key !== panel.key) return;
  panel.list = list;
  const focused = document.activeElement?.dataset?.focusKey;
  const scroll = els.panelBody.scrollTop;
  if (kind === 'menu') renderMenu();
  if (kind === 'settings') renderSettings(page);
  if (kind === 'site') renderSite();
  if (kind === 'shortcuts') renderShortcuts();
  if (kind === 'bookmarks') renderBookmarks(list || { entries: [], folders: [], total: 0 });
  if (kind === 'history') renderHistory(list || { entries: [], total: 0 });
  if (kind === 'downloads') renderDownloads(list || { entries: [], total: 0 });
  if (kind === 'extensions') renderExtensions(list || []);
  if (kind === 'fixes') renderFixes(list || [], page);
  if (kind === 'pins') renderPins();
  if (kind === 'split') renderSplitSettings();
  if (kind === 'passwords') renderPasswords(list, page === 'site');
  els.panelBody.scrollTop = scroll;
  if (focused) {
    for (const element of els.panelBody.querySelectorAll('[data-focus-key]')) {
      if (element.dataset.focusKey === focused) { element.focus({ preventScroll: true }); break; }
    }
  }
}

function menuButton(label, icon, shortcut, handler, enabled = true) {
  const control = button('', icon, handler, 'menu-row');
  control.disabled = !enabled;
  control.append(node('span', '', label));
  if (shortcut) control.append(node('kbd', '', shortcutLabel(shortcut)));
  return control;
}

function renderMenu() {
  setPanelSubtitle();
  const separator = () => node('div', 'menu-divider');
  const closeThen = (name, value) => () => { closePanel(false); command(name, value); };
  const reopen = menuButton('Son kapanan sekmeyi aç', 'history', 'Ctrl+Shift+T', closeThen('tab.reopen'));
  reopen.disabled = !state.recent.length;
  const find = menuButton('Sayfada bul', 'search', 'Ctrl+F', () => { closePanel(); openFind(); });
  find.disabled = !state.active || state.active.home || Boolean(state.active.error);
  const zoom = node('div', 'zoom-controls');
  zoom.append(node('span', '', 'Yakınlaştırma'));
  for (const [label, icon, delta] of [['Uzaklaştır', 'minus', -10], ['%' + state.active.zoom, null, 0], ['Yakınlaştır', 'plus', 10]]) {
    const control = button(label, icon, () => command('page.zoom', { delta }), 'soft-button', Boolean(icon));
    control.disabled = state.active.home || Boolean(state.active.error);
    if (!delta) control.title = 'Yakınlaştırmayı sıfırla';
    zoom.append(control);
  }
  els.panelBody.replaceChildren(
    menuButton('Yeni sekme', 'plus', 'Ctrl+T', closeThen('tab.new')),
    menuButton('Gizli pencere', 'incognito', 'Ctrl+Shift+N', closeThen('window.private')),
    reopen, separator(), menuButton('Geçmiş', 'history', 'Ctrl+H', () => openPanel('history')),
    menuButton('Yer imleri', 'bookmark', 'Ctrl+Shift+B', () => openPanel('bookmarks')),
    menuButton('İndirmeler', 'download', 'Ctrl+J', () => openPanel('downloads')),
    menuButton('Eklentiler', 'puzzle', 'Ctrl+Shift+E', () => openPanel('extensions')),
    menuButton('Bölünmüş görünüm', 'split', 'Ctrl+Shift+S', () => openPanel('split')),
    menuButton('Ayrı pencereye taşı', 'external', 'Ctrl+Shift+M', closeThen('tab.detach')),
    menuButton('Sabit siteler', 'pin', null, () => openPanel('pins')),
    menuButton('Fixler', 'shield', null, () => openPanel('fixes')),
    menuButton('Şifre yöneticisi', 'key', null, () => openPanel('passwords')),
    separator(), find, zoom,
    menuButton('Tam ekran', 'fullscreen', 'F11', closeThen('window.fullscreen')),
    separator(), menuButton('Ayarlar', 'sliders', null, () => openPanel('settings', 'appearance')),
    menuButton('Yerel web dosyası aç', 'folder', 'Ctrl+O', closeThen('local.open')),
    menuButton('Siteye dosya seç', 'up', 'Ctrl+Shift+U', closeThen('page.upload'), !state.active.home),
    menuButton('Sistem tarayıcısında aç', 'external', null, closeThen('page.system-browser'), /^https?:/.test(state.active.url)),
    menuButton('Klavye kısayolları', 'keyboard', null, () => openPanel('shortcuts'))
  );
}

function bookmarkIcon(item) {
  const badge = node('span', 'bookmark-icon');
  const host = new URL(item.url).hostname.replace(/^www\./i, '');
  badge.textContent = (host[0] || item.title[0] || '?').toLocaleUpperCase('tr-TR');
  badge.setAttribute('aria-hidden', 'true');
  if (item.icon && /^data:image\/(?:png|x-icon|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(item.icon)) {
    const image = node('img');
    image.src = item.icon;
    image.alt = '';
    image.addEventListener('error', () => image.remove());
    badge.append(image);
  }
  return badge;
}

function listRow(title, secondary, icon, open, actions = []) {
  const row = node('div', 'list-row');
  const main = open ? button('', null, open, 'row-main') : node('div', 'row-main static');
  main.title = secondary || title;
  const glyph = node('span', 'row-icon');
  glyph.append(typeof icon === 'string' ? makeIcon(icon) : icon);
  const details = node('span', 'row-text');
  details.append(node('span', 'row-title', title));
  if (secondary) details.append(node('span', 'row-secondary', secondary));
  main.append(glyph, details);
  const rowActions = node('div', 'row-actions');
  for (const [label, actionIcon, handler, warning = false, id = ''] of actions) {
    const control = button(label, actionIcon, handler, 'icon-button' + (warning ? ' warning-action' : ''), true);
    if (id) control.dataset.focusKey = id;
    rowActions.append(control);
  }
  row.append(main, rowActions);
  return row;
}

function empty(icon, title, detail) {
  const content = node('div', 'empty-state');
  content.append(makeIcon(icon), node('strong', '', title));
  if (detail) content.append(node('p', '', detail));
  return content;
}

function pageControls(total, count) {
  const page = node('div', 'panel-controls list-footer');
  if (panel.offset) page.append(button('Önceki', 'left', () => { panel.offset = Math.max(0, panel.offset - 125); refreshPanel(true); els.panelBody.scrollTop = 0; }));
  if (panel.offset + count < total) page.append(button('Sonraki', 'right', () => { panel.offset += 125; refreshPanel(true); els.panelBody.scrollTop = 0; }));
  return page;
}

function renderHistory({ entries, total }) {
  setPanelSubtitle(total ? total.toLocaleString('tr-TR') + ' ziyaret' : '');
  $('#clear-history').disabled = !total && !state.recent.length;
  const list = node('div', 'list');
  let lastDay = '';
  for (const item of entries) {
    const day = dateLong.format(item.at);
    if (day !== lastDay) {
      list.append(node('h3', 'result-group', day));
      lastDay = day;
    }
    list.append(listRow(item.title, dateClock.format(item.at) + '  ·  ' + item.url, 'globe', () => visit(item.url), [
      ['Yeni sekmede aç', 'external', () => visit(item.url, true)],
      ['Geçmişten kaldır', 'trash', () => command('history.delete', { id: item.id }), true, item.id + '-remove']
    ]));
  }
  if (!entries.length) list.append(empty('history', panel.query ? 'Eşleşen ziyaret yok' : 'Henüz ziyaret yok',
    panel.query ? 'Başka bir sözcükle ara.' : 'Ziyaret ettiğin sayfalar burada görünür.'));
  if (state.recent.length && !panel.query && panel.range === 'all' && panel.offset === 0) {
    const recently = node('div', 'list');
    recently.append(node('h3', 'result-group', 'Kapanan sekmeler'));
    state.recent.slice(0, 5).forEach(tab => recently.append(listRow(tab.title, tab.url, 'tab', () => {
      closePanel();
      command('tab.reopen', { id: tab.id });
    })));
    list.append(recently);
  }
  els.panelBody.replaceChildren(list, pageControls(total, entries.length));
}

function optionLabel(title, control) {
  const label = node('label', 'field-label', title);
  label.append(control);
  return label;
}

function edit(editor) {
  panel.editor = editor;
  refreshPanel(true);
  setTimeout(() => els.panelBody.querySelector('.editor input')?.focus(), 90);
}

function editBookmark(item) {
  if (panel.kind !== 'bookmarks') openPanel('bookmarks');
  edit({ type: 'bookmark', draft: { ...item } });
}

function editorPane(folders = []) {
  const { editor } = panel;
  if (!editor) return null;
  const { type, draft } = editor;
  const labels = {
    bookmark: draft.id ? 'Yer imini düzenle' : 'Yer imi ekle',
    folder: draft.id ? 'Klasörü düzenle' : 'Klasör ekle',
    profile: draft.id ? 'Profil adını değiştir' : 'Profil oluştur'
  };
  const form = node('form', 'editor');
  form.append(node('h3', '', labels[type]));
  const name = inputField(draft.title || draft.name, type === 'bookmark' ? 'Sayfa adı' : 'Ad', 'Ad', type === 'profile' ? 45 : 240);
  name.required = type !== 'bookmark';
  name.dataset.focusKey = 'editor-name';
  name.addEventListener('input', () => { if (type === 'bookmark') draft.title = name.value; else draft.name = name.value; });
  form.append(optionLabel(type === 'bookmark' ? 'Başlık' : 'Ad', name));
  if (type === 'bookmark') {
    const url = inputField(draft.url, 'https://', 'Web adresi', 2200);
    url.required = true;
    url.dataset.focusKey = 'editor-url';
    url.addEventListener('input', () => { draft.url = url.value; });
    const folder = selectField([['', 'Yer imi çubuğu'], ...folders.map(item => [item.id, item.label || item.name])], draft.folder || '', 'Yer imi klasörü');
    folder.addEventListener('change', () => { draft.folder = folder.value; });
    form.append(optionLabel('Web adresi', url), optionLabel('Klasör', folder));
  }
  if (type === 'folder') {
    const options = folders.filter(item => item.id !== draft.id && !item.ancestors?.includes(draft.id));
    const parent = selectField([['', 'Yer imi çubuğu'], ...options.map(item => [item.id, item.label || item.name])],
      draft.parent || '', 'Üst klasör');
    parent.addEventListener('change', () => { draft.parent = parent.value; });
    form.append(optionLabel('Konum', parent));
  }
  const actions = node('div', 'panel-controls');
  const save = button(draft.id ? 'Kaydet' : type === 'profile' ? 'Oluştur ve aç' : 'Ekle', 'check', null, 'primary-button');
  save.type = 'submit';
  actions.append(save, button('Vazgeç', null, () => { panel.editor = null; refreshPanel(true); }));
  form.append(actions);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    save.disabled = true;
    const action = type === 'bookmark' ? 'bookmarks.save' : type === 'folder' ? 'bookmarks.folder' : draft.id ? 'profile.rename' : 'profile.create';
    const result = await command(action, draft);
    if (panel.editor !== editor) return;
    if (result) { panel.editor = null; refreshPanel(true); }
    else save.disabled = false;
  });
  return form;
}

function renderBookmarks({ entries, total, folders }) {
  setPanelSubtitle(state.bookmarksCount ? state.bookmarksCount.toLocaleString('tr-TR') + ' yer imi' : '');
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const locations = folders.map(folder => {
    const parents = [];
    let parent = byId.get(folder.parent);
    while (parent && parents.length < 50) {
      parents.push(parent);
      parent = byId.get(parent.parent);
    }
    return { ...folder, label: [...parents.map(item => item.name).reverse(), folder.name].join(' / '),
      ancestors: parents.map(item => item.id) };
  });
  const locationById = new Map(locations.map(item => [item.id, item]));
  const editor = editorPane(locations);
  const filter = node('div', 'panel-controls');
  const select = selectField([['all', 'Tüm klasörler'], ['root', 'Yer imi çubuğu'], ...locations.map(item => [item.id, item.label])],
    panel.folder === '' ? 'root' : panel.folder || 'all', 'Yer imi klasörüne göre süz');
  select.dataset.focusKey = 'folder-select';
  select.addEventListener('change', () => {
    panel.folder = select.value === 'all' ? undefined : select.value === 'root' ? '' : select.value;
    panel.offset = 0;
    refreshPanel(true);
  });
  filter.append(select);
  const folder = folders.find(item => item.id === panel.folder);
  if (folder) {
    filter.append(button('Klasörün adını düzenle', 'edit', () => edit({ type: 'folder', draft: { ...folder } }), 'icon-button', true),
      button('Klasörü kaldır', 'trash', async () => {
        if (await command('bookmarks.folder-delete', { id: folder.id })) {
          panel.folder = undefined;
          refreshPanel(true);
        }
      }, 'icon-button', true));
  }
  const list = node('div', 'list bookmark-list');
  const children = !panel.query && panel.folder !== undefined ? folders.filter(item => (item.parent || '') === panel.folder) : [];
  for (const item of children) {
    list.append(listRow(item.name, 'Klasör', 'folder', () => {
      panel.folder = item.id;
      panel.offset = 0;
      refreshPanel(true);
    }));
  }
  for (const item of entries) {
    const name = locationById.get(item.folder)?.label;
    const host = new URL(item.url).hostname.replace(/^www\./i, '');
    const row = listRow(item.title, name ? host + '  ·  ' + name : host, bookmarkIcon(item), () => visit(item.url), [
      ['Yeni sekmede aç', 'external', () => visit(item.url, true)],
      ['Düzenle', 'edit', () => editBookmark(item), false, item.id + '-edit'],
      ['Yer imini kaldır', 'trash', () => command('bookmarks.delete', { id: item.id }), true, item.id + '-delete']
    ]);
    row.querySelector('.row-main').title = item.url;
    list.append(row);
  }
  if (!entries.length && !children.length) list.append(empty('bookmark', panel.query ? 'Eşleşen yer imi yok' : 'Bu listede yer imi yok',
    panel.query ? 'Başka bir sözcükle ara.' : 'Bir sayfayı adres çubuğundaki yıldızla kaydet.'));
  els.panelBody.replaceChildren(filter, ...(editor ? [editor] : []), list, pageControls(total, entries.length));
}

function fileSize(bytes) {
  if (!bytes) return '0 B';
  const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(bytes / (1024 ** unit)) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
}

function renderDownloads({ entries, total }) {
  setPanelSubtitle(state.downloads ? state.downloads + ' etkin indirme' : total ? total + ' indirme' : '');
  const list = node('div', 'list');
  const names = { completed: 'Tamamlandı', cancelled: 'İptal edildi', interrupted: 'Kesildi',
    paused: 'Duraklatıldı', progress: 'İndiriliyor' };
  for (const item of entries) {
    const action = name => () => command('download.action', { id: item.id, action: name });
    const details = names[item.status] + (item.received ? '  ·  ' + fileSize(item.received) : '') +
      (item.ongoing && item.total ? ' / ' + fileSize(item.total) : '');
    const actions = [];
    if (item.ongoing) {
      if (item.status === 'progress') actions.push(['Duraklat', 'pause', action('pause'), false, item.id + '-pause']);
      if (item.resumable && item.status !== 'progress') actions.push(['Sürdür', 'play', action('resume'), false, item.id + '-resume']);
      actions.push(['İndirmeyi iptal et', 'close', action('cancel'), true, item.id + '-cancel']);
    } else {
      if (item.status === 'completed') actions.push(['Dosyayı aç', 'external', action('open')], ['Klasörde göster', 'folder', action('folder')]);
      actions.push(['Listeden kaldır', 'trash', action('remove'), true, item.id + '-remove']);
    }
    const row = listRow(item.name, details, 'file', item.status === 'completed' ? action('open') : null, actions);
    row.classList.add('download-row');
    if (item.ongoing && item.status !== 'interrupted') {
      const progress = node('progress');
      progress.setAttribute('aria-label', item.name + ' indirme durumu');
      if (item.total > 0) { progress.max = item.total; progress.value = Math.min(item.total, item.received); }
      row.append(progress);
    }
    list.append(row);
  }
  if (!entries.length) list.append(empty('download', panel.query ? 'Eşleşen indirme yok' : 'Henüz indirme yok',
    panel.query ? 'Başka bir dosya adıyla ara.' : 'İndirdiğin dosyalar ve ilerlemeleri burada görünür.'));
  els.panelBody.replaceChildren(list, pageControls(total, entries.length));
}

function card(title, detail, ...children) {
  const result = node('section', 'settings-card');
  if (title) result.append(node('h3', '', title));
  if (detail) result.append(node('p', '', detail));
  result.append(...children);
  return result;
}

async function runBusy(control, name, value) {
  if (control.disabled) return;
  control.disabled = true;
  try {
    return await command(name, value);
  } finally {
    control.disabled = false;
  }
}

function renderFixes(entries, selected) {
  setPanelSubtitle();
  const content = [button('Web’de Fix Merkezi', 'external', () => command('fixes.center'))];
  for (const item of entries) {
    const apply = button('Uygula', item.icon, async () => {
      if (await runBusy(apply, 'fixes.apply', { id: item.id })) closePanel(true);
    }, selected === item.id ? 'primary-button' : 'soft-button');
    const entry = card(item.title, item.description, apply);
    if (selected === item.id) entry.classList.add('fix-selected');
    content.push(entry);
  }
  els.panelBody.replaceChildren(...content);
}

function renderExtensions(entries) {
  const enabled = entries.filter(entry => entry.active).length;
  setPanelSubtitle(entries.length ? enabled + ' etkin · ' + entries.length + ' eklenti' : '');
  const list = node('div', 'extension-list');
  for (const item of entries) {
    const title = node('div');
    const label = item.builtin ? 'Yerleşik' : item.version;
    title.append(node('h3', '', item.name), node('p', '', label + ' · ' +
      (item.active ? 'Etkin' : item.failed || item.enabled ? 'Yüklenemedi' : 'Devre dışı')));
    const heading = node('div', 'item-heading');
    heading.append(title);
    if (!item.builtin) {
      const remove = button('Eklentiyi kaldır', 'trash', () => runBusy(remove, 'extensions.remove', { id: item.id }), 'icon-button', true);
      heading.append(remove);
    }
    const controls = node('div', 'panel-controls');
    const toggle = button(item.active ? 'Devre dışı bırak' : 'Etkinleştir', item.active ? 'pause' : 'play',
      () => runBusy(toggle, 'extensions.toggle', { id: item.id, enabled: !item.active }));
    controls.append(toggle);
    const active = state.active;
    if (item.id === 'aryel-ad-blocker' && item.active && !active?.error && /^https?:\/\//i.test(active?.url)) {
      const origin = new URL(active.url).origin;
      const pause = !active.protectionPaused;
      const siteToggle = button(pause ? 'Bu sekmede duraklat' : 'Korumayı sürdür', pause ? 'pause' : 'play', async () => {
        if (await runBusy(siteToggle, 'extensions.pause-tab', { id: active.id, origin, pause })) {
          showToast('Değişiklik uygulandı. Gerekirse sayfayı yenile.');
        }
      });
      title.append(node('p', 'section-note', origin + (pause ? ' · Koruma açık' : ' · Bu sekmede koruma duraklatıldı')));
      controls.append(siteToggle);
      controls.append(button('Önbelleksiz yenile', 'reload', () => command('navigate.reload', { bypassCache: true })));
    }
    for (const [kind, label, icon] of [['action', 'Eklentiyi aç', 'external'], ['options', 'Eklenti ayarları', 'sliders']]) {
      if (!item[kind]) continue;
      const launch = button(label, icon, async () => {
        if (await runBusy(launch, 'extensions.open', { id: item.id, kind })) closePanel();
      });
      controls.append(launch);
    }
    const notes = item.description ? [node('p', 'section-note', item.description)] : [];
    if (item.builtin && Number.isSafeInteger(item.blockedRequests) && item.blockedRequests >= 0) {
      notes.push(node('p', 'section-note', 'Bu oturumda durdurulan istek: ' + item.blockedRequests.toLocaleString('tr-TR')));
    }
    const itemCard = card(null, null, heading, ...notes, controls);
    itemCard.classList.add('extension-card');
    list.append(itemCard);
  }
  const content = state.private ? [list] : [button('Web’de Eklenti Merkezi', 'external', () => command('extensions.center')), list];
  const stack = node('div', 'extensions-content');
  stack.append(...content);
  els.panelBody.replaceChildren(stack);
}

async function openTaskbarSite(item) {
  let icon;
  if (item.icon) {
    const image = new Image();
    image.src = item.icon;
    try {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ratio = 64 / Math.max(image.naturalWidth, image.naturalHeight);
      const width = image.naturalWidth * ratio;
      const height = image.naturalHeight * ratio;
      canvas.getContext('2d').drawImage(image, (64 - width) / 2, (64 - height) / 2, width, height);
      icon = canvas.toDataURL('image/png');
    } catch {}
  }
  if (await command('pin.shortcut', { url: item.url, icon })) {
    showToast('Görev çubuğundaki site simgesine sağ tıkla ve sabitle.');
  }
}

function renderPins() {
  setPanelSubtitle(state.pins.length ? state.pins.length + ' site' : '');
  if (state.private) {
    els.panelBody.replaceChildren(empty('pin', 'Gizli pencere', 'Sabit siteleri normal profil pencerende yönetebilirsin.'));
    return;
  }
  if (!state.pins.length) {
    els.panelBody.replaceChildren(empty('pin', 'Henüz sabit site yok', 'Bir site aç ve adres çubuğundaki raptiyeye bas.'));
    return;
  }
  const list = node('div', 'list');
  for (const item of state.pins) {
    const row = listRow(item.title, item.url, 'pin', () => { closePanel(); visit(item.url); }, [
      ...(state.windows ? [['Görev çubuğu için siteyi aç', 'pin', () => openTaskbarSite(item)]] : []),
      ['Sabitlemeyi kaldır', 'trash', () => command('pin.remove', { url: item.url }), true]
    ]);
    if (item.icon) {
      const image = node('img');
      image.alt = '';
      image.src = item.icon;
      row.querySelector('.row-icon').replaceChildren(image);
    }
    list.append(row);
  }
  els.panelBody.replaceChildren(card(state.windows ? 'Windows görev çubuğu' : 'Sabit siteler',
    state.windows ? 'Siteyi ayrı aç. Görev çubuğunda site simgesine sağ tıklayıp Görev çubuğuna sabitle’yi seç.' : null, list));
}

function passwordStatus(result, success) {
  const messages = {
    ok: success, duplicate: 'Bu site ve kullanıcı adı zaten kayıtlı. Mevcut kaydı düzenle.',
    invalid: 'Geçerli bir HTTPS adresi ve şifre gir.', unavailable: 'İşletim sistemi şifreleme hizmeti hazır değil.',
    missing: 'Bu şifre kaydı bulunamadı.', full: 'Şifre kasası sınırına ulaşıldı.',
    'wrong-site': 'Bu kaydın tam site adresini açık sekmede ziyaret et.',
    'no-form': 'Bu sayfada doldurulabilecek tek bir giriş formu bulunamadı.',
    error: 'Şifre kasasına erişilemedi.'
  };
  const message = messages[result?.status ?? 'error'];
  if (message) showToast(message);
  return result?.status === 'ok';
}

function activeCredentialOrigin() {
  const active = state.active;
  if (!active || active.error || active.loading) return '';
  try {
    const site = new URL(active.url);
    if (site.protocol === 'https:' || site.protocol === 'http:' &&
        ['127.0.0.1', '[::1]', 'localhost'].includes(site.hostname)) return site.origin;
  } catch {}
  return '';
}

async function editSavedPassword(item) {
  const token = panel.token;
  const result = await command('passwords.reveal', { id: item.id });
  if (panel.kind !== 'passwords' || panel.token !== token || !passwordStatus(result)) return;
  edit({ type: 'password', draft: { ...item, password: result.password } });
}

function passwordEditor() {
  const editor = panel.editor;
  if (!editor) return null;
  const { draft } = editor;
  const form = node('form', 'editor');
  form.append(node('h3', '', draft.id ? 'Kaydı düzenle' : 'Şifre ekle'));
  const origin = inputField(draft.origin, 'https://ornek.com', 'Site adresi', 1200);
  origin.required = true;
  origin.readOnly = draft.canFill === false;
  origin.dataset.focusKey = 'vault-origin';
  const username = inputField(draft.username, 'E-posta veya kullanıcı adı', 'Kullanıcı adı', 400);
  username.dataset.focusKey = 'vault-username';
  const password = inputField(draft.password, '', 'Şifre', 2048);
  password.type = 'password';
  password.autocomplete = 'new-password';
  password.id = 'vault-password-editor';
  password.required = true;
  password.dataset.focusKey = 'vault-password';
  for (const [key, field] of [['origin', origin], ['username', username], ['password', password]]) {
    field.addEventListener('input', () => { draft[key] = field.value; });
  }
  const visible = button('Şifreyi göster', 'eye', () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    setIcon(visible, show ? 'eyeOff' : 'eye');
    titled(visible, show ? 'Şifreyi gizle' : 'Şifreyi göster');
  }, 'icon-button', true);
  const row = node('div', 'field-label');
  const passwordLabel = node('label', '', 'Şifre');
  passwordLabel.htmlFor = password.id;
  const inputRow = node('div', 'vault-password-row');
  inputRow.append(password, visible);
  row.append(passwordLabel, inputRow);
  const actions = node('div', 'panel-controls');
  const save = button('Kaydet', 'check', null, 'primary-button');
  save.type = 'submit';
  const generate = button('Şifre üret', 'key', async () => {
    const value = await runBusy(generate, 'passwords.generate');
    if (!value || panel.editor !== editor) return;
    draft.password = value;
    password.value = value;
    password.focus();
  });
  actions.append(save, generate, button('Vazgeç', null, () => { panel.editor = null; refreshPanel(true); }));
  form.append(optionLabel('Site adresi', origin), optionLabel('Kullanıcı adı', username), row, actions);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const result = await runBusy(save, 'passwords.save', {
      id: draft.id, origin: origin.value, username: username.value, password: password.value
    });
    if (panel.editor !== editor) return;
    if (passwordStatus(result, 'Şifre kasaya kaydedildi.')) {
      panel.editor = null;
      refreshPanel(true);
    }
  });
  return form;
}

function renderPasswords(result, siteOnly) {
  setPanelSubtitle();
  if (state.private) {
    els.panelBody.replaceChildren(empty('key', 'Gizli pencere', 'Şifre kasası normal profil penceresinde kullanılabilir.'));
    return;
  }
  if (result?.status !== 'ok') {
    els.panelBody.replaceChildren(empty('lock', 'Şifre kasası açılamadı',
      result?.status === 'unavailable' ? 'İşletim sisteminin güvenli şifreleme hizmeti kullanılamıyor.' :
        'Belgeler’deki .aryel klasörünün erişimini ve şifreleme hizmetini kontrol et.'));
    return;
  }
  const origin = activeCredentialOrigin();
  setPanelSubtitle(siteOnly ? origin : result.entries.length ? result.entries.length + ' kayıt' : '');
  const add = button('Şifre ekle', 'plus', () => edit({ type: 'password', draft: { origin } }), 'primary-button');
  const intro = card(null, siteOnly ? null : 'Şifreler bu profil için Belgeler’deki .aryel klasörüne şifreli kaydedilir.', add,
    ...(siteOnly ? [button('Tüm şifreler', 'key', () => openPanel('passwords'))] : []));
  const editor = passwordEditor();
  const list = node('div', 'vault-list');
  const items = [...result.entries].sort((a, b) => Number(b.origin === origin) - Number(a.origin === origin));
  for (const item of items) {
    const title = node('div');
    title.append(node('h3', '', item.username || 'Kullanıcı adı kaydedilmedi'), node('p', 'full-url', item.origin));
    if (item.canFill === false) title.append(node('p', '', 'Elle kullanım'));
    const heading = node('div', 'item-heading');
    const remove = button('Şifreyi sil', 'trash', async () => {
      passwordStatus(await runBusy(remove, 'passwords.delete', { id: item.id }), 'Kayıt silindi.');
    }, 'icon-button', true);
    heading.append(title, remove);
    const controls = node('div', 'panel-controls');
    const revealed = node('p', 'vault-password');
    revealed.hidden = true;
    const show = button('Göster', 'eye', async () => {
      if (!revealed.hidden) {
        revealed.hidden = true;
        revealed.textContent = '';
        return;
      }
      const result = await runBusy(show, 'passwords.reveal', { id: item.id });
      if (!show.isConnected || !passwordStatus(result)) return;
      els.panelBody.querySelectorAll('.vault-password:not(input)').forEach(field => {
        field.hidden = true;
        field.textContent = '';
      });
      clearTimeout(passwordRevealTimer);
      revealed.textContent = result.password;
      revealed.hidden = false;
      passwordRevealTimer = setTimeout(() => { revealed.hidden = true; revealed.textContent = ''; }, 15000);
    });
    const copy = button('Kopyala', 'copy', async () => {
      passwordStatus(await runBusy(copy, 'passwords.copy', { id: item.id }), 'Şifre panoya kopyalandı.');
    });
    controls.append(show, copy, button('Düzenle', 'edit', () => editSavedPassword(item)));
    if (item.origin === origin && item.canFill !== false) {
      const fill = button('Bu siteye doldur', 'key', async () => {
        if (passwordStatus(await runBusy(fill, 'passwords.fill', { id: item.id }), 'Giriş alanları dolduruldu.')) closePanel(true);
      }, 'primary-button');
      controls.append(fill);
    }
    const itemCard = card(null, null, heading, controls, revealed);
    itemCard.classList.add('vault-card');
    list.append(itemCard);
  }
  if (!items.length) list.append(empty('key', 'Henüz şifre kaydı yok', 'Bir site için şifre ekleyerek başla.'));
  els.panelBody.replaceChildren(intro, ...(editor ? [editor] : []), list);
}

function settingSelect(key, title, description, choices) {
  const select = selectField(choices, state.settings[key], title);
  select.dataset.focusKey = 'setting-' + key;
  select.addEventListener('change', () => command('settings.update', { key, value: select.value }));
  return card(title, description, select);
}

function toggleSetting(key, label, description) {
  const outer = node('label', 'setting-toggle');
  const content = node('span');
  content.append(node('strong', '', label), node('small', '', description));
  const control = node('input', 'toggle');
  control.type = 'checkbox';
  control.checked = state.settings[key];
  control.dataset.focusKey = 'setting-' + key;
  control.setAttribute('aria-label', label);
  control.addEventListener('change', () => command('settings.update', { key, value: control.checked }));
  outer.append(content, control);
  return card(null, null, outer);
}

const resourceModes = [
  ['balanced', 'Dengeli'], ['performance', 'Performans'],
  ['memory-saver', 'Bellek tasarrufu'], ['battery-saver', 'Pil tasarrufu'],
  ['low-end', 'Düşük donanım']
];

function resourceEngineControls() {
  const choices = state.settings.resourceMode ? resourceModes : [['', 'Mevcut tercihi koru'], ...resourceModes];
  const control = selectField(choices, state.settings.resourceMode || '', 'Kaynak yönetimi modu');
  control.dataset.focusKey = 'setting-resourceMode';
  control.addEventListener('change', async () => {
    if (!control.value) return;
    const value = control.value;
    if (!(await runBusy(control, 'settings.update', { key: 'resourceMode', value }))) {
      control.value = state?.settings.resourceMode || '';
      showToast('Kaynak yönetimi modu değiştirilemedi.');
    }
  });
  const legacy = !state.settings.resourceMode
    ? 'Mevcut bellek tasarrufu tercihi: ' + (state.settings.memorySaver ? 'açık.' : 'kapalı.')
    : 'Seçim yeniden başlatmadan uygulanır.';
  return card('Akıllı kaynak yönetimi', legacy, control);
}

function resourceMetricsCard() {
  const status = node('p', '', 'Yalnızca ölçüm istediğinde yenilenir.');
  status.setAttribute('role', 'status');
  const detail = node('div', 'list');
  const measure = button('Kaynakları ölç', 'reload', async () => {
    status.textContent = 'Ölçülüyor…';
    const data = await runBusy(measure, 'settings.resource-metrics');
    if (!detail.isConnected) return;
    if (!data || typeof data !== 'object') {
      status.textContent = 'Ölçüm alınamadı.';
      return;
    }
    status.textContent = data.cpuPercent == null
      ? 'İşlemci oranı için bir kez daha ölç. Bellek toplamları yaklaşık değerlerdir.'
      : 'Anlık ölçüm. Aynı işlemi paylaşan sekmelerin CPU ve belleği ayrı ayrı ölçülemez.';
    const children = resourceMetricEntries(data).map(([label, value]) => node('p', '', label + ': ' + value));
    if (Array.isArray(data.processes) && data.processes.length) {
      children.push(resourceDisclosure('İşlemler', data.processes, entry => {
        const facts = ['PID ' + entry.pid];
        if (Number.isFinite(entry.workingSetBytes)) facts.push(fileSize(entry.workingSetBytes) + ' çalışma belleği');
        if (Number.isFinite(entry.cpuPercent)) facts.push(cpuPercentage(entry.cpuPercent) + ' CPU');
        return listRow(entry.name || entry.type || 'Aryel işlemi', facts.join(' · '), 'sliders');
      }));
    }
    if (Array.isArray(data.tabs) && data.tabs.length) {
      children.push(resourceDisclosure('Sekmeler', data.tabs, entry => {
        const facts = [resourceTabStates[entry.status] || 'Sekme'];
        if (Number.isSafeInteger(entry.pid)) facts.push('PID ' + entry.pid);
        if (entry.sharedProcess) facts.push('Paylaşılan işlem');
        const ours = state?.tabs.some(tab => tab.id === entry.id);
        return listRow(entry.title || 'Yeni sekme', facts.join(' · '), 'globe',
          ours ? () => command('tab.select', { id: entry.id }) : null);
      }));
    }
    detail.replaceChildren(...children);
  }, 'soft-button');
  return card('Kaynak kullanımı', null, status, detail, measure);
}

const resourceTabStates = Object.freeze({
  active: 'Etkin', background: 'Arka plan', idle: 'Boşta', suspended: 'Askıda',
  discarded: 'Bellekten çıkarıldı', restoring: 'Geri yükleniyor', protected: 'Korunuyor',
  loading: 'Yükleniyor', crashed: 'Çöktü'
});

function resourceDisclosure(title, items, render) {
  const section = node('details');
  section.append(node('summary', '', title + ' (' + items.length + ')'));
  section.addEventListener('toggle', () => {
    if (!section.open || section.children.length > 1) return;
    const list = node('div', 'list');
    list.append(...items.slice(0, 40).map(render));
    if (items.length > 40) list.append(node('p', '', 'İlk 40 kayıt gösteriliyor.'));
    section.append(list);
  });
  return section;
}

function cpuPercentage(value) {
  return '%' + value.toLocaleString('tr-TR', { maximumFractionDigits: 1 });
}

function resourceMetricEntries(data) {
  const entries = [];
  function add(label, value, format = value => String(value)) {
    if (Number.isFinite(value) && value >= 0) entries.push([label, format(value)]);
  }
  const mode = resourceModes.find(([value]) => value === data.mode)?.[1];
  if (mode) entries.push(['Uygulanan mod', mode]);
  add('Sistem belleği', data.totalMemoryBytes, fileSize);
  add('Kullanılabilir bellek', data.freeMemoryBytes, fileSize);
  add('Aryel belleği', data.aryelMemoryBytes, fileSize);
  add('Aryel işlemci kullanımı', data.cpuPercent, cpuPercentage);
  add('Açık sekmeler', data.tabCount);
  add('Askıdaki sekmeler', data.suspendedCount);
  add('Etkin indirmeler', data.downloadCount);
  return entries;
}

function renderSettings(page) {
  setPanelSubtitle(settingsPages[page]);
  const content = [];
  if (page === 'appearance') {
    const transparency = state.settings.style === 'transparent'
      ? state.desktopBackdropSupported
        ? 'Masaüstü görünümü Windows’un Saydamlık efektleri ayarını kullanır.'
        : 'Masaüstü saydamlığı Windows 11 22H2 ve üzerini gerektirir.'
      : null;
    content.push(card('Hazır temalar', transparency, presetChoices('style')));
    content.push(card('Arka plan', null, presetChoices('wallpaper')));
    content.push(settingSelect('theme', 'Tema', 'Aryel’in ve bu tercihi destekleyen web sitelerinin görünümünü seç.',
      [['dark', 'Koyu'], ['light', 'Açık'], ['system', 'Sistem ayarını kullan']]));
    content.push(settingSelect('motion', 'Hareket', 'Azaltılmış hareket, sekme ve araç çubuğu animasyonlarını durdurur.',
      [['system', 'Sistem ayarını kullan'], ['reduced', 'Hareketi azalt']]));
  }
  if (page === 'default-browser') {
    const status = panel.list;
    const open = button('Varsayılan olarak ayarla', 'external', () => runBusy(open, 'settings.default-open'), 'primary-button');
    open.disabled = !status?.supported;
    content.push(card('Aryel', status?.selected ? 'Aryel varsayılan web tarayıcın.' :
      status?.supported ? (state.windows ? 'Windows’un Varsayılan uygulamalar ekranında Aryel’i seç ve Varsayılan olarak ayarla’ya bas.' :
        'Sistem, Aryel’i varsayılan tarayıcı olarak seçmen için onay isteyebilir.') :
        'Varsayılan tarayıcı seçimi kurulu Aryel paketinde kullanılabilir.', open));
    if (status?.files) {
      const list = node('div', 'list');
      for (const file of status.files) {
        list.append(listRow(file.extension, file.label + ' · ' + (file.selected ? 'Aryel' : 'Windows’ta seçilebilir'),
          file.selected ? 'check' : 'file', () => command('settings.default-open')));
      }
      content.push(card('Varsayılan dosya türleri', 'Windows, bağlantılar ve her dosya türü için seçim yapmana izin verir.', list));
    }
  }
  if (page === 'migration') {
    content.push(state.private ? card('Veri aktarımı', 'Aktarım için normal profil penceresini aç.') :
      card('Başka bir tarayıcıdan aktar', 'Profil klasöründen yer imleri, geçmiş ve desteklenen tercihleri seçebilirsin. Şifreler için tarayıcından dışa aktardığın CSV’yi aç. Sitelerde yeniden giriş yap.', migrationControls()));
  }
  if (page === 'startup') {
    content.push(settingSelect('startup', 'Açılışta', 'Bir profil penceresi açıldığında yapılacak işlem.',
      [['restore', 'Son oturumu geri yükle'], ['home', 'Ana sayfayı aç'], ['blank', 'Boş sayfa aç']]));
    content.push(settingSelect('search', 'Arama motoru', 'Adres çubuğu ve yeni sekmedeki aramalar için.',
      state.engines));
    const form = node('form', 'panel-controls');
    const value = inputField(state.settings.homepage, 'https://', 'Ana sayfa adresi', 2200);
    const save = button('Kaydet', 'check', null, 'primary-button');
    save.type = 'submit';
    form.append(value, save);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (await command('settings.update', { key: 'homepage', value: value.value })) showToast('Ana sayfa kaydedildi.');
    });
    content.push(card('Ana sayfa', 'Boş bırakıldığında Aryel’in yeni sekme sayfası açılır.', form));
  }
  if (page === 'privacy') {
    content.push(settingSelect('permissionMode', 'Site izinleri', 'Kamera, mikrofon, konum ve diğer desteklenen web izinleri.',
      [['ask', 'İzin verilmeden önce sor'], ['block', 'Tümünü engelle']]));
    content.push(toggleSetting('adBlock', 'Reklam ve takip isteklerini engelle',
      'Aryel Reklam Engelleyici, EasyList ve EasyPrivacy filtrelerini kullanır.'));
    if (panel.list?.entries.length) content.push(card('Kayıtlı site izinleri', null, permissionList(panel.list.entries)));
    const actions = node('div', 'panel-controls');
    actions.append(button('Geçmiş', 'history', () => openPanel('history')),
      button('Önbelleği temizle', 'trash', () => command('settings.clear-site-data', { cacheOnly: true })),
      button('Site verilerini temizle', 'trash', () => command('settings.clear-site-data'), 'danger-button'));
    content.push(card('Tarayıcı verileri', 'Bu işlemler şu anda açık olan profil için geçerlidir.', actions));
    if (!state.private) {
      content.push(toggleSetting('autofillPasswords', 'Şifreleri otomatik doldur',
        'Güvenli giriş formlarında uygun bir kayıt bulunduğunda doldurur. Hesap seçmek için adres çubuğundaki anahtarı kullan.'));
      content.push(toggleSetting('offerSavePasswords', 'Şifre kaydetmeyi teklif et',
        'Güvenli giriş formu gönderildiğinde kaydetmeden veya güncellemeden önce onay ister.'));
      const erase = node('div', 'panel-controls');
      const scope = selectField([['profile', 'Bu profil'], ['all', 'Tüm profiller']], 'profile', 'Silinecek Aryel verilerinin kapsamı');
      const remove = button('Aryel Verilerini Sil', 'trash', () => runBusy(remove, 'settings.erase-data', {
        all: scope.value === 'all'
      }), 'danger-button');
      erase.append(scope, remove);
      content.push(card('Aryel Verilerini Sil', 'Yer imlerini, geçmişi, kayıtlı şifreleri, site verilerini ve ayarları kaldırır.', erase));
    }
  }
  if (page === 'downloads') {
    content.push(toggleSetting('askDownload', 'Her indirmede kayıt konumunu sor',
      'Kapalıyken dosyalar aşağıdaki klasöre kaydedilir.'));
    content.push(card('Kayıt klasörü', state.settings.downloadPath || state.downloadDirectory,
      button('Klasörü değiştir', 'folder', () => command('settings.download-dir'))));
  }
  if (page === 'profiles') {
    content.push(card('Açık profil', state.profile.name,
      button('Gizli pencere aç', 'incognito', () => command('window.private'))));
    if (state.private) {
      content.push(card('Gizli pencere', 'Profil yönetimini normal bir Aryel penceresinden aç.'));
    } else {
      const editor = editorPane();
      if (editor) content.push(editor);
      const list = node('div', 'list');
      for (const item of state.profiles) {
        const current = item.id === state.profile.id;
        const actions = [['Yeniden adlandır', 'edit', () => edit({ type: 'profile', draft: { ...item } }), false, item.id + '-edit']];
        if (!current && state.profiles.length > 1) actions.push(['Profili kaldır', 'trash', () => command('profile.remove', { id: item.id }), true]);
        const row = listRow(item.name, current ? 'Bu pencerenin profili' : 'Profili yeni pencerede aç', 'user',
          current ? null : () => command('profile.open', { id: item.id }), actions);
        row.classList.add('profile-row');
        list.append(row);
      }
      content.push(card('Profiller', null, list, button('Yeni profil', 'plus', () => edit({ type: 'profile', draft: {} }), 'primary-button')));
    }
  }
  if (page === 'performance') {
    if (state.windows) content.push(resourceEngineControls(), resourceMetricsCard());
    else content.push(toggleSetting('memorySaver', 'Bellek tasarrufu',
      'Arka planda bekleyen, etkileşim görmemiş sekmeleri 15 dakika sonra askıya alır. Yüksek bellek kullanan işlemlerde süre 6 dakikaya iner.'));
    const gpu = panel.list;
    if (gpu) content.push(card('Grafik hızlandırma',
      [
        ['gpu_compositing', 'Birleştirme'], ['webgl', 'WebGL'], ['webgpu', 'WebGPU']
      ].map(([key, name]) => name + ' · ' + (gpu[key]?.startsWith('enabled') ? 'GPU etkin' : 'Sistem tarafından belirleniyor')).join('    ')));
    content.push(card('Sekmeleri isteğe bağlı yükle',
      'Oturum geri yüklenirken yalnızca seçili sekme başlatılır. Diğerleri seçildiğinde açılır.'));
  }
  if (page === 'about') {
    const platforms = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
    content.push(card('Aryel ' + state.versions.aryel,
      platforms[state.versions.platform] + ' · ' + state.versions.arch.toUpperCase()));
    content.push(card('Tarayıcı motoru', 'Chromium ' + state.versions.chromium + '   ·   Electron ' + state.versions.electron));
    const updateActions = node('div', 'panel-controls');
    const status = node('p', 'field-label', 'GitHub · Kararlı kanal');
    const meter = node('progress', 'update-progress');
    meter.max = 100;
    meter.setAttribute('aria-label', 'Güncelleme indirme ilerlemesi');
    meter.hidden = true;
    let watching = false;
    let requestingInstall = false;
    const cancel = button('İptal et', 'close', async event => {
      event.currentTarget.disabled = true;
      await command('update.cancel');
    });
    const check = button('Güncellemeleri denetle', 'reload', async () => {
      check.disabled = true;
      status.textContent = 'Sürüm denetleniyor…';
      const result = await command('update.check');
      if (result?.status === 'available') {
        status.textContent = 'Aryel ' + result.version + ' hazır.';
        if (!state.windows) {
          updateActions.replaceChildren(button('Paketi indir', 'download',
            () => visit(result.downloadURL, true), 'primary-button'),
            node('code', 'field-label', 'SHA-256: ' + result.sha256));
          return;
        }
        updateActions.replaceChildren(button('İndir ve kur', 'download', async event => {
          const control = event.currentTarget;
          control.disabled = true;
          requestingInstall = true;
          status.textContent = 'Kurulum için onay bekleniyor…';
          watch();
          const launched = await command('update.install');
          requestingInstall = false;
          if (!launched && status.isConnected) {
            meter.hidden = true;
            status.textContent = 'Aryel ' + result.version + ' hazır.';
            control.disabled = false;
            updateActions.replaceChildren(control);
          }
        }, 'primary-button'));
      } else {
        status.textContent = result?.status === 'current' ? 'Aryel güncel.'
          : result?.status === 'unverified' ? (state.windows ? 'Yeni sürüm listeleniyor, ancak Windows yükleyicisi doğrulanamadı.'
            : 'Bu sistem için doğrulanmış bir paket bulunamadı.')
          : 'Güncelleme kanalı şu anda denetlenemedi.';
        check.disabled = false;
      }
    });
    const watch = async () => {
      if (watching || !status.isConnected || !state.windows || state.private) return;
      watching = true;
      let seen = false;
      try {
        while (status.isConnected) {
          const progress = await command('update.progress');
          if (!status.isConnected) return;
          if (progress) {
            seen = true;
            const percent = progress.total ? Math.min(100, Math.floor(progress.received * 100 / progress.total)) : 0;
            meter.hidden = false;
            meter.value = percent;
            status.textContent = progress.phase === 'installing' ? 'Kurulum açılıyor…'
              : progress.phase === 'cancelling' ? 'İndirme iptal ediliyor…'
              : percent === 100 ? 'Kurulum dosyası doğrulanıyor…' : 'Aryel ' + progress.version + ' indiriliyor: %' + percent;
            if (!updateActions.contains(cancel)) updateActions.replaceChildren(cancel);
            cancel.disabled = progress.phase !== 'downloading';
          } else if (!requestingInstall) {
            if (seen) {
              meter.hidden = true;
              status.textContent = 'GitHub · Kararlı kanal';
              check.disabled = false;
              updateActions.replaceChildren(check);
            }
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      } finally { watching = false; }
    };
    check.disabled = state.private;
    updateActions.append(check);
    content.push(card('Güncellemeler', null, status, meter, updateActions));
    queueMicrotask(watch);
    content.push(card('Klavye kısayolları', null, button('Kısayolları göster', 'keyboard', () => openPanel('shortcuts'))));
  }
  els.panelBody.replaceChildren(...content);
}

function permissionList(entries) {
  const list = node('div', 'list');
  for (const rule of entries) {
    list.append(listRow(permissionNames[rule.kind], rule.origin + ' · ' + (rule.decision === 'allow' ? 'İzin verildi' : 'Engellendi'),
      rule.decision === 'allow' ? 'check' : 'shield', null, [
        ['İzni sıfırla', 'trash', () => command('permission.remove', rule), true, rule.origin + '-' + rule.kind]
      ]));
  }
  return list;
}

function renderSite() {
  const active = state.active;
  const encrypted = active.encrypted;
  let host = '';
  try { host = new URL(active.url).hostname; } catch {}
  setPanelSubtitle(host);
  const status = encrypted ? 'Şifreli bağlantı' : active.error ? 'Bağlantı kurulamadı' : active.loading ? 'Bağlantı kuruluyor' : 'Şifrelenmemiş bağlantı';
  const description = encrypted ? 'Bu sayfaya HTTPS üzerinden bağlandın.' : active.error ? active.error.message :
    active.loading ? 'Geçerli bağlantı bilgileri yükleme tamamlanınca görünür.' : 'Bu sayfaya HTTP üzerinden bağlandın.';
  const address = node('p', 'full-url', active.url);
  els.panelBody.replaceChildren(card(status, description, address),
    panel.list?.entries.length ? card('Site izinleri', null, permissionList(panel.list.entries))
      : card('Site izinleri', 'Bu site için kaydedilmiş izin yok.'));
}

function renderShortcuts() {
  setPanelSubtitle();
  const table = node('div', 'key-table');
  for (const [action, shortcut] of shortcutPairs) table.append(node('span', '', action), node('kbd', '', shortcutLabel(shortcut)));
  els.panelBody.replaceChildren(table);
}

function bookmarkPage() {
  return command('bookmarks.current');
}

for (const element of document.querySelectorAll('[data-icon]')) setIcon(element, element.dataset.icon);
for (const element of document.querySelectorAll('[data-prefix-icon]')) setIcon(element, element.dataset.prefixIcon);
setIcon($('#window-controls button'), 'minimize');

document.addEventListener('click', event => {
  const control = event.target.closest('[data-command],[data-panel]');
  if (!control || control.disabled) return;
  if (control.dataset.panel) openPanel(control.dataset.panel, control.dataset.page, true);
  else command(control.dataset.command);
});
els.tabs.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.altKey || event.ctrlKey) return;
  const current = state?.tabs.findIndex(tab => tab.active);
  if (current < 0) return;
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? state.tabs.length - 1 :
    (current + state.tabs.length + (event.key === 'ArrowLeft' ? -1 : 1)) % state.tabs.length;
  const target = state.tabs[index];
  event.preventDefault();
  command('tab.select', { id: target.id });
  tabs.get(target.id)?.go.focus();
});
els.addressForm.addEventListener('submit', event => {
  event.preventDefault();
  if (suggestionIndex >= 0 && suggestionList[suggestionIndex]) chooseSuggestion(suggestionList[suggestionIndex]);
  else submitNavigation(els.address.value);
});
els.address.addEventListener('input', () => { addressEdited = true; suggest(); });
els.address.addEventListener('blur', hideSuggestions);
for (const select of enginePickers) {
  select.addEventListener('change', () => {
    const value = select.value;
    for (const picker of enginePickers) picker.value = value;
    command('settings.update', { key: 'search', value });
  });
}
els.address.addEventListener('contextmenu', event => {
  event.preventDefault();
  command('menu.address');
});
els.address.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    hideSuggestions();
    addressEdited = false;
    els.address.value = state?.active?.home ? '' : state?.active?.url || '';
    els.address.select();
    event.stopPropagation();
  }
  if (suggestionList.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    let position = suggestionIndex + step;
    if (position < -1) position = suggestionList.length - 1;
    if (position >= suggestionList.length) position = -1;
    suggestionIndex = position;
    renderSuggestions();
  }
});
$('#home-search').addEventListener('submit', event => { event.preventDefault(); submitNavigation(els.homeQuery.value); });
els.star.addEventListener('click', bookmarkPage);
els.site.addEventListener('click', () => openPanel('site', null, true));
els.closePanel.addEventListener('click', () => closePanel(true));
els.findInput.addEventListener('input', () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(() => findMatches(false), 50);
});
els.findInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); findMatches(true, !event.shiftKey); }
  if (event.key === 'Escape') { event.stopPropagation(); closeFind(); }
});
$('#find-prev').addEventListener('click', () => findMatches(true, false));
$('#find-next').addEventListener('click', () => findMatches(true, true));
$('#find-close').addEventListener('click', () => closeFind());
els.toast.querySelector('button').addEventListener('click', () => { els.toast.hidden = true; clearTimeout(toastTimer); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && panel.kind) closePanel(true);
});
document.addEventListener('dragover', event => { if (!draggingTab) event.preventDefault(); });
document.addEventListener('drop', event => event.preventDefault());
new ResizeObserver(updateLayout).observe(els.stage);
systemTheme.addEventListener('change', () => { applyTheme(); updateLayout(); });
systemMotion.addEventListener('change', () => { if (reducedMotion()) stopChromeMotion(); });
setupDashboard();

window.aryel.onState(update);
window.aryel.onSignal(({ kind, value }) => {
  if (kind === 'layout.refresh') { layoutSignature = ''; hideSuggestions(); updateLayout(); }
  if (kind === 'fixes.open') openPanel('fixes', value);
  if (kind === 'toast') showToast(value);
  if (kind === 'bookmark-menu-closed') bookmarkMenuClosed(value);
  if (kind === 'suggestions.dismiss') hideSuggestions();
  if (kind === 'suggestions.choose' && value.request === suggestionJob && suggestionList[value.index]) {
    chooseSuggestion(suggestionList[value.index]);
  }
  if (kind === 'address.focus') focusAddress();
  if (kind === 'home.focus' && !panel.kind) {
    requestAnimationFrame(() => {
      if (state?.active?.home && (state.welcomed || state.private) && !panel.kind && document.activeElement !== els.address) els.homeQuery.focus();
    });
  }
  if (kind === 'profiles') openPanel('settings', 'profiles');
  if (kind === 'panel') {
    openPanel(value);
    els.panelTools.querySelector('input')?.focus();
  }
  if (kind === 'find') openFind();
  if (kind === 'bookmark.current') bookmarkPage();
  if (kind === 'page-fullscreen') { closePanel(); closeFind(false); hideSuggestions(); }
  if (kind === 'native.focus' && panel.kind === 'settings' && panel.page === 'default-browser') refreshPanel(true);
});
command('snapshot').then(snapshot => { if (snapshot && !state) update(snapshot); });
