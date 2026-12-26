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
    const atHome = from === destination;
    const railSelector = '[data-app-navigation-rail], [data-slate-sidebar-peek-area]';
    const control = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLButtonElement ||
      node?.matches?.('[role="button"][data-sidebar-destination="builtin:home"]'));
    if (!control || control.closest('[inert], [aria-disabled="true"]')) return;
    const railHome = control.getAttribute('data-sidebar-destination') === 'builtin:home' &&
      control.closest(railSelector) && (!(control instanceof HTMLAnchorElement) ||
        (control.href === destination && !control.hasAttribute('download') && !control.target));
    if (atHome && !railHome) return;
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
    // At / the rail can only reveal the conversation list. Reuse the site's
    // own toggle when it is still visibly collapsed after handling the click.
    const toggle = atHome && document.querySelector(
      'button[data-slate-sidebar-toggle][aria-expanded="false"], button[aria-controls="ds-sidebar"][aria-expanded="false"]'
    );
    if (atHome && !toggle) return;

    // Let the site complete its own client-side navigation first.
    pending = setTimeout(() => {
      if ((!railHome && !event.defaultPrevented) || location.href !== from || window.navigation?.transition ||
          document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (railHome && expanded !== control.getAttribute('aria-expanded')) return;
      const dialog = [...document.querySelectorAll('dialog[open], [aria-modal="true"]')]
          .some(element => typeof element.checkVisibility === 'function' ?
          element.checkVisibility({ visibilityProperty: true }) : element.getClientRects().length > 0);
      if (dialog) return;
      if (atHome) {
        if (toggle.isConnected && !toggle.disabled && toggle.getAttribute('aria-expanded') === 'false' &&
            toggle.getClientRects().length && !toggle.closest('[inert], [aria-disabled="true"]')) toggle.click();
      } else location.assign(destination);
    }, atHome ? 450 : 1200);
  }, true);
  window.addEventListener('keydown', event => { if (event.isTrusted) clearTimeout(pending); }, true);
}

const HOME_NAVIGATION = '(' + installChatGPTHomeNavigation.toString() + ')(' + JSON.stringify(CHATGPT) + ')';

module.exports = { CHATGPT, HOME_NAVIGATION };
