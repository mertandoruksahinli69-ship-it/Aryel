'use strict';

const SITE = 'https://aryel-browser.mertandoruk2947.chatgpt.site';
const FIXES = Object.freeze({
  'tam-ekran': {
    title: 'Tam ekrandan çıkışı düzelt',
    description: 'Oynatıcıyı tam ekrandan çıkarır ve sekme ile adres çubuklarını geri getirir.',
    icon: 'fullscreen'
  },
  'site-tiklama': {
    title: 'Site tıklama alanını yenile',
    description: 'Açık menüleri kapatır ve etkin sayfanın fareyle tıklanabilecek alanını yeniden hesaplar.',
    icon: 'reload'
  }
});

function fixLink(value) {
  try {
    const url = new URL(value);
    if (url.origin !== SITE || url.username || url.password || url.pathname !== '/fixler/uygula/' || url.hash) return null;
    const id = url.searchParams.get('fix');
    return url.searchParams.size === 1 && Object.hasOwn(FIXES, id) ? id : null;
  } catch { return null; }
}

module.exports = { FIXES, SITE, fixLink };
