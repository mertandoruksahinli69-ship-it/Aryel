'use strict';

const CHATGPT = 'https://chatgpt.com';

function installChatGPTHomeNavigation(origin) {
  if (window !== window.top || location.origin !== origin || window.__aryelHomeNavigation) return;
  window.__aryelHomeNavigation = true;
  let pending;

  window.addEventListener('click', event => {
    if (!event.isTrusted) return;
    clearTimeout(pending);
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.composedPath().find(node => node instanceof HTMLAnchorElement);
    if (!link || link.hasAttribute('download') || link.hasAttribute('aria-expanded')
        || ['true', 'menu', 'dialog'].includes(link.getAttribute('aria-haspopup'))) return;
    const target = link.getAttribute('target') ?? document.querySelector('base[target]')?.target ?? '';
    const destination = origin + '/';
    const from = location.href;
    if ((target && target.toLowerCase() !== '_self') || link.href !== destination || from === destination) return;
    if (!link.closest('header, nav, [role="navigation"]') &&
        !link.matches('[aria-label="ChatGPT logo"], [aria-label="Home"]')) return;

    // Let the site complete its own client-side navigation first.
    pending = setTimeout(() => {
      if (!event.defaultPrevented || location.href !== from || window.navigation?.transition ||
          document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const dialog = [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')]
          .some(element => typeof element.checkVisibility === 'function' ?
          element.checkVisibility({ visibilityProperty: true }) : element.getClientRects().length > 0);
      if (!dialog) location.assign(destination);
    }, 1200);
  }, true);
  window.addEventListener('keydown', event => { if (event.isTrusted) clearTimeout(pending); }, true);
}

const HOME_NAVIGATION = '(' + installChatGPTHomeNavigation.toString() + ')(' + JSON.stringify(CHATGPT) + ')';

module.exports = { CHATGPT, HOME_NAVIGATION };
