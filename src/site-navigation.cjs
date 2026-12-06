'use strict';

const CHATGPT = 'https://chatgpt.com';

function installChatGPTHomeNavigation(origin) {
  if (window !== window.top || location.origin !== origin || window.__aryelHomeNavigation) return;
  window.__aryelHomeNavigation = true;
  const destination = origin + '/';
  let pending;

  window.addEventListener('click', event => {
    if (!event.isTrusted) return;
    clearTimeout(pending);
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const from = location.href;
    if (from === destination) return;
    const control = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLButtonElement);
    if (!control || control.closest('[inert], [aria-disabled="true"]')) return;
    const railHome = control instanceof HTMLButtonElement &&
      control.matches('button[data-sidebar-destination="builtin:home"]') && control.closest('[data-app-navigation-rail]');
    if (railHome) {
      if (control.matches(':disabled')) return;
    } else {
      if (!(control instanceof HTMLAnchorElement) || control.href !== destination ||
          control.hasAttribute('download') || control.hasAttribute('aria-expanded') ||
          ['true', 'menu', 'dialog'].includes(control.getAttribute('aria-haspopup'))) return;
      const target = control.getAttribute('target') ?? document.querySelector('base[target]')?.target ?? '';
      if (target && target.toLowerCase() !== '_self') return;
      if (!control.closest('header, nav, [role="navigation"]') &&
          !control.matches('[aria-label="ChatGPT logo"], [aria-label="Home"]')) return;
    }
    const expanded = control.getAttribute('aria-expanded');

    // Let the site complete its own client-side navigation first.
    pending = setTimeout(() => {
      if ((!railHome && !event.defaultPrevented) || location.href !== from || window.navigation?.transition ||
          document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (railHome && expanded !== control.getAttribute('aria-expanded')) return;
      const dialog = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')]
          .some(element => typeof element.checkVisibility === 'function' ?
          element.checkVisibility({ visibilityProperty: true }) : element.getClientRects().length > 0);
      if (!dialog) location.assign(destination);
    }, 1200);
  }, true);
  window.addEventListener('keydown', event => { if (event.isTrusted) clearTimeout(pending); }, true);
}

const HOME_NAVIGATION = '(' + installChatGPTHomeNavigation.toString() + ')(' + JSON.stringify(CHATGPT) + ')';

module.exports = { CHATGPT, HOME_NAVIGATION };
