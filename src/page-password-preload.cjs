/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

'use strict';

// Form and field checks adapted from Firefox LoginManagerChild.sys.mjs
// (_getFormFields and _fillForm), revision d8abd37c3849693cbac603a2256bf3cd2bcc5ff6.
const { ipcRenderer } = require('electron');

if (process.isMainFrame && isSecureContext && (location.protocol === 'https:' ||
    location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname))) {
  const edited = new WeakSet();
  const filledForms = new WeakSet();
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  let attempts = new WeakMap();
  let preferences = { autofill: false, save: false };
  let ready = false;
  let timer = null;
  let busy = false;
  let retry = false;

  const hasHint = (field, hint) => field.autocomplete.toLowerCase().split(/\s+/).includes(hint);
  const visible = field => field.isConnected && !field.matches(':disabled') &&
    !field.closest('[inert], [aria-hidden="true"]') &&
    field.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const usable = field => visible(field) && !field.readOnly;

  function inViewport(field) {
    const { width, height, top, right, bottom, left } = field.getBoundingClientRect();
    return width > 0 && height > 0 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
  }

  function safePost(form, submitter) {
    const method = submitter?.getAttribute('formmethod') ?? form.method;
    const url = submitter?.getAttribute('formaction') ?? form.action;
    const target = submitter?.getAttribute('formtarget') ?? (form.target || document.querySelector('base[target]')?.target || '');
    if (method.toLowerCase() !== 'post' || target && target.toLowerCase() !== '_self' ||
      !URL.canParse(url, location.href)) return false;
    const action = new URL(url, location.href);
    return action.origin === location.origin && !action.username && !action.password;
  }

  function inputsOf(form) {
    return Array.from(form.elements).filter(field => field instanceof HTMLInputElement);
  }

  function usernameFor(fields, password) {
    const names = fields.filter(field => ['email', 'text', 'tel'].includes(field.type) && visible(field));
    const explicit = names.find(field => hasHint(field, 'username'));
    if (explicit) return explicit;
    const preceding = names.filter(field => Boolean(field.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING));
    return preceding.find(field => field.type === 'email') ||
      preceding.findLast(field => /user|login|email|account/i.test(field.name || field.id)) || preceding.at(-1);
  }

  function loginFields(form) {
    if (filledForms.has(form) || form.autocomplete.toLowerCase() === 'off' || !safePost(form) ||
        Array.from(form.elements).some(field => !field.matches(':disabled') &&
          field.matches('[formaction], [formmethod], [formtarget]') && !safePost(form, field))) return null;
    const fields = inputsOf(form);
    const passwords = fields.filter(field => field.type === 'password' && !field.matches(':disabled') && !hasHint(field, 'one-time-code'));
    const password = passwords[0];
    if (passwords.length !== 1 || !usable(password) || !inViewport(password) || password.value ||
      hasHint(password, 'new-password') || hasHint(password, 'off') || edited.has(password)) return null;
    const username = usernameFor(fields, password);
    if (username && (hasHint(username, 'off') || username.value.length > 400 || username.readOnly && !username.value)) return null;
    return { form, password, username, entered: username?.value || '' };
  }

  function eligibleDocument() {
    return preferences.autofill && document.visibilityState === 'visible' && document.hasFocus();
  }

  function schedule() {
    if (!ready || !eligibleDocument()) return;
    if (busy) { retry = true; return; }
    if (!timer) timer = setTimeout(tryAutofill, 120);
  }

  async function tryAutofill() {
    timer = null;
    if (!eligibleDocument()) return;
    const forms = new Set(Array.from(document.querySelectorAll('input[type="password"]'), field => field.form).filter(Boolean));
    const matches = Array.from(forms, loginFields).filter(Boolean);
    const focused = matches.find(item => item.username === document.activeElement || item.password === document.activeElement);
    const candidate = focused || (matches.length === 1 ? matches[0] : null);
    if (!candidate) return;
    const { form, password, username, entered } = candidate;
    const attempt = (username ? 'user:' + entered + ':' + username.maxLength : 'password-only') + ':' + password.maxLength;
    const currentAttempts = attempts;
    if (currentAttempts.get(password) === attempt) return;
    busy = true;
    try {
      const login = await ipcRenderer.invoke('aryel:password-autofill', { username: entered, hasUsername: Boolean(username) });
      if (login?.status === 'no-match') currentAttempts.set(password, attempt);
      if (login?.status !== 'ok' || login.origin !== location.origin || attempts !== currentAttempts || !eligibleDocument()) return;
      const current = loginFields(form);
      if (!current || current.password !== password || current.username !== username || current.entered !== entered ||
        password.maxLength >= 0 && login.password.length > password.maxLength ||
        username && !entered && username.maxLength >= 0 && login.username.length > username.maxLength) return;
      filledForms.add(form);
      const fillUser = username && !entered && login.username && usable(username);
      if (fillUser) valueSetter.call(username, login.username);
      valueSetter.call(password, login.password);
      for (const field of fillUser ? [username, password] : [password]) {
        field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } catch {
      // A navigation or a vault failure can cancel a pending request.
    } finally {
      busy = false;
      if (retry) { retry = false; schedule(); }
    }
  }

  ipcRenderer.on('aryel:password-preferences', (_event, settings) => {
    preferences = settings;
    attempts = new WeakMap();
    schedule();
  });

  window.addEventListener('input', event => {
    const field = event.target;
    if (event.isTrusted && field instanceof HTMLInputElement) {
      if (field.type === 'password') edited.add(field);
      else schedule();
    }
  }, true);

  window.addEventListener('submit', event => {
    const form = event.target;
    if (!preferences.save || !event.isTrusted || !(form instanceof HTMLFormElement) || !safePost(form, event.submitter)) return;
    const fields = inputsOf(form);
    const passwords = fields.filter(field => field.type === 'password' && usable(field) && !hasHint(field, 'one-time-code'));
    const newPasswords = passwords.filter(field => hasHint(field, 'new-password'));
    const target = newPasswords.length && newPasswords.every(field => field.value === newPasswords[0].value)
      ? newPasswords[0] : passwords.length === 1 ? passwords[0] : null;
    if (!target || !edited.has(target) || !target.value || target.value.length > 2048) return;
    const username = usernameFor(fields, target)?.value || '';
    if (username.length > 400) return;
    edited.delete(target);
    ipcRenderer.send('aryel:password-submitted', { origin: location.origin, username, password: target.value });
  }, true);

  window.addEventListener('DOMContentLoaded', () => {
    ready = true;
    new MutationObserver(schedule).observe(document, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ['type', 'hidden', 'inert', 'aria-hidden', 'style', 'class', 'disabled', 'readonly', 'action',
        'method', 'target', 'formaction', 'formmethod', 'formtarget', 'autocomplete', 'maxlength', 'form']
    });
    schedule();
  }, { once: true });
  window.addEventListener('focus', schedule);
  window.addEventListener('focusin', schedule);
  window.addEventListener('scroll', schedule, { capture: true, passive: true });
  document.addEventListener('visibilitychange', schedule);
}
