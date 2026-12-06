'use strict';

const menu = document.querySelector('#context');
function render(model) {
  if (!model) return;
  const { items, heading, light, style, motion } = model;
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.documentElement.dataset.style = style || 'mono';
  document.documentElement.dataset.motion = motion || 'system';
  menu.replaceChildren();
  menu.classList.toggle('bookmark-menu', Boolean(heading));
  menu.setAttribute('aria-label', heading ? 'Yer imi menüsü' : 'Sayfa işlemleri');
  if (heading) {
    const header = document.createElement('header');
    const title = document.createElement('h1');
    title.textContent = heading;
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Yer imi menüsünü kapat');
    close.append(makeIcon('close'));
    close.addEventListener('click', () => window.contextMenu.close());
    header.append(title, close);
    menu.append(header);
  }
  const navigation = document.createElement('div');
  navigation.className = 'context-nav';
  navigation.setAttribute('role', 'group');
  navigation.setAttribute('aria-label', 'Gezinme');
  if (items.some(item => item.primary)) menu.append(navigation);
  const list = heading ? document.createElement('div') : menu;
  if (heading) {
    list.className = 'bookmark-menu-list';
    menu.append(list);
  }
  items.forEach((item, index) => {
    if (item.type === 'separator') {
      const divider = document.createElement('hr');
      divider.setAttribute('role', 'separator');
      list.append(divider);
      return;
    }
    const control = document.createElement('button');
    control.setAttribute('role', 'menuitem');
    control.setAttribute('aria-label', item.label);
    control.type = 'button';
    control.disabled = item.enabled === false;
    control.title = item.label;
    if (item.type) control.dataset.menuType = item.type;
    if (item.icon) control.append(makeIcon(item.icon));
    if (item.image || item.initial) {
      const favicon = document.createElement('span');
      favicon.className = 'menu-favicon';
      favicon.textContent = item.initial || '';
      favicon.setAttribute('aria-hidden', 'true');
      if (item.image) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = item.image;
        img.addEventListener('error', () => img.remove());
        favicon.append(img);
      }
      control.append(favicon);
    }
    if (!item.primary) {
      const label = document.createElement('span');
      label.className = 'context-label';
      label.textContent = item.label;
      control.append(label);
    }
    if (item.type === 'folder') {
      control.setAttribute('aria-haspopup', 'menu');
      const arrow = makeIcon('right');
      arrow.classList.add('submenu-arrow');
      control.append(arrow);
    }
    if (item.shortcut) {
      const shortcut = document.createElement('kbd');
      shortcut.textContent = item.shortcut;
      control.append(shortcut);
    }
    control.addEventListener('click', async event => {
      const next = await window.contextMenu.choose(index, event.ctrlKey || event.metaKey);
      if (next) render(next);
    });
    (item.primary ? navigation : list).append(control);
  });
  (list.querySelector('button:not(:disabled)') || menu.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
}
window.contextMenu.items().then(model => {
  if (!model) return;
  render(model);
  return window.contextMenu.ready();
}).catch(() => {});
menu.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    window.contextMenu.close();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(event.key)) return;
  const current = document.activeElement;
  if (event.key === 'ArrowRight' && current?.dataset.menuType === 'folder') {
    event.preventDefault();
    current.click();
    return;
  }
  if (event.key === 'ArrowLeft' && menu.classList.contains('bookmark-menu')) {
    event.preventDefault();
    menu.querySelector('[data-menu-type="parent"]')?.click();
    return;
  }
  const horizontal = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
  if (horizontal && !current?.closest('.context-nav')) return;
  event.preventDefault();
  const controls = [...menu.querySelectorAll((horizontal ? '.context-nav ' : '') + 'button[role="menuitem"]:not(:disabled)')];
  if (!controls.length) return;
  const index = controls.indexOf(current);
  const previous = event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.shiftKey;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 :
    (controls.length + index + (previous ? -1 : 1)) % controls.length;
  controls[next]?.focus();
});
