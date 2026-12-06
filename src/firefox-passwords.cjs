/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

'use strict';

// Adapted from Firefox's shared/PasswordGenerator.sys.mjs, LoginCSVImport.sys.mjs
// and login selection in LoginManagerChild.sys.mjs (_fillForm).
// Source: mozilla-firefox/firefox, d8abd37c3849693cbac603a2256bf3cd2bcc5ff6,
// toolkit/components/passwordmgr. The generator also credits the Chromium Authors,
// Copyright 2018. See MPL-2.0.txt and Chromium-LICENSE.txt.

const { randomInt } = require('node:crypto');

const LOWER_CASE_ALPHA = 'abcdefghijkmnpqrstuvwxyz';
const UPPER_CASE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SPECIAL_CHARACTERS = '-~!@#$%^&*_+=)}:;"\'>,.?]';
const REQUIRED_CHARACTER_CLASSES = [LOWER_CASE_ALPHA, UPPER_CASE_ALPHA, DIGITS, SPECIAL_CHARACTERS];
const ALPHABET = REQUIRED_CHARACTER_CLASSES.join('');

function generatePassword() {
  // Choose one from each required class, fill from the combined classes, then
  // shuffle using an unbiased bounded random integer for each index.
  let password = '';
  for (const characters of REQUIRED_CHARACTER_CLASSES) password += characters[randomInt(characters.length)];
  while (password.length < 24) password += ALPHABET[randomInt(ALPHABET.length)];
  const characters = Array.from(password);
  for (let i = characters.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [characters[i], characters[j]] = [characters[j], characters[i]];
  }
  return characters.join('');
}

const COLUMN_TO_FIELD = new Map([
  ['url', 'origin'], ['login_uri', 'origin'],
  ['username', 'username'], ['login_username', 'username'],
  ['password', 'password'], ['login_password', 'password'],
  ['httprealm', 'httpRealm'], ['formactionorigin', 'formActionOrigin']
]);

function loginColumnIndexes(headers) {
  const columns = new Map();
  for (const [index, label] of headers.entries()) {
    const field = COLUMN_TO_FIELD.get(label.trim().replace(/^\uFEFF/, '').toLowerCase());
    if (!field) continue;
    if (columns.has(field)) throw new Error('Conflicting CSV login columns');
    columns.set(field, index);
  }
  if (['origin', 'username', 'password'].some(field => !columns.has(field))) throw new Error('Unsupported CSV login headers');
  return columns;
}

function selectAutofillLogin(logins, username, hasUsername) {
  if (hasUsername && username) {
    const exact = logins.filter(login => login.username === username);
    if (exact.length) return exact.length === 1 ? exact[0] : null;
    const folded = username.toLowerCase();
    const matching = logins.filter(login => login.username.toLowerCase() === folded);
    return matching.length === 1 ? matching[0] : null;
  }
  if (logins.length === 1) return logins[0];
  const sameKind = logins.filter(login => Boolean(login.username) === hasUsername);
  return sameKind.length === 1 ? sameKind[0] : null;
}

module.exports = { generatePassword, loginColumnIndexes, selectAutofillLogin };
