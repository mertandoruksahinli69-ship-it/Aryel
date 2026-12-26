'use strict';

const migrationBrowsers = [['chrome', 'Chrome'], ['firefox', 'Firefox'], ['opera', 'Opera']];
const clockCities = [
  ['İstanbul', 'Europe/Istanbul'], ['Berlin', 'Europe/Berlin'],
  ['Sydney', 'Australia/Sydney'], ['New York', 'America/New_York']
];
const dashboardClock = [];
const dashboardTimer = { duration: 1500, remaining: 1500, end: 0 };
const migrationReports = new Map();
let dashboardKey = '';
let dashboardBookmarksKey = '';
let bookmarkBarRequestKey = '';
let bookmarkBarTotal = 0;
let bookmarkBarVisible = 0;
let openBookmarkBranch = null;
let bookmarkBranchToken = 0;
let dashboardWallpaperKey = '';
let naturePhotoIndex = 0;
let dashboardWake;
let dashboardToolsVisible = false;
let dashboardMinute = -1;
let welcomeStep = 0;
let welcomeRendered = -1;
let programCategory = 'all';
const programCards = new Map();

function setupDashboard() {
  const bar = $('#bookmark-bar');
  const strip = $('#bookmark-strip');
  const manager = button('Yer imleri', 'bookmark', () => openPanel('bookmarks'), 'home-bookmark bookmark-manager');
  const overflow = button('Diğer yer imleri', 'down', () => {
    if (openBookmarkBranch?.mode === 'overflow') closeBookmarkBranch(true);
    else showBookmarkBranch('overflow', '', bookmarkBarVisible, overflow);
  }, 'icon-button', true);
  overflow.id = 'bookmark-overflow';
  overflow.hidden = true;
  overflow.setAttribute('aria-haspopup', 'menu');
  overflow.setAttribute('aria-expanded', 'false');
  bar.prepend(manager);
  bar.append(overflow);
  const bookmarkResize = new ResizeObserver(fitBookmarkBar);
  bookmarkResize.observe(bar);
  bookmarkResize.observe(strip);
  strip.addEventListener('focusin', () => { strip.scrollLeft = 0; });
  for (const [city, timeZone] of clockCities) {
    const formatter = new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' });
    const row = node('div', 'clock-row');
    const label = node('div', 'clock-label');
    const offset = node('small');
    const time = node('time');
    label.append(node('span', '', city), offset);
    row.append(label, time);
    $('#world-clocks').append(row);
    dashboardClock.push({ formatter, offset, time });
  }
  $('#site-pin').addEventListener('click', async () => {
    if (state?.active?.pinnedSite) openPanel('pins');
    else if (await command('pin.current')) openPanel('pins');
  });
  for (const [selector, step] of [['#nature-prev', -1], ['#nature-next', 1]]) {
    $(selector).addEventListener('click', () => {
      const count = state.naturePhotos.length;
      naturePhotoIndex = (naturePhotoIndex + step + count) % count;
      renderNaturePhoto(state);
    });
  }
  $('#nature-credit').addEventListener('click', event => {
    event.preventDefault();
    visit(state.naturePhotos[naturePhotoIndex].url, true);
  });
  $('#apply-lake').addEventListener('click', () => command('settings.update', {
    key: 'wallpaper', value: state.naturePhotos[naturePhotoIndex].key
  }));
  $('#toggle-tools').addEventListener('click', () => command('settings.update', {
    key: 'toolsVisible', value: !state.settings.toolsVisible
  }));
  $('#program-search').addEventListener('input', () => renderPrograms(state));
  for (const filter of document.querySelectorAll('[data-program-category]')) {
    filter.addEventListener('click', () => {
      programCategory = filter.dataset.programCategory;
      for (const item of filter.parentElement.children) item.setAttribute('aria-pressed', String(item === filter));
      renderPrograms(state);
    });
  }
  $('#new-task').onclick = () => {
    $('#task-form').hidden = false;
    $('#new-task').hidden = true;
    $('#task-input').focus();
  };
  $('#more-tools').onclick = event => {
    const show = $('.lake-card').hidden;
    $('.lake-card').hidden = !show;
    $('[aria-labelledby="programs-heading"]').hidden = !show;
    $('[aria-labelledby="home-bookmarks-heading"]').hidden = !show;
    event.currentTarget.setAttribute('aria-expanded', String(show));
    if (show && !state.settings.toolsVisible) $('#toggle-tools').click();
  };
  $('[aria-labelledby="home-bookmarks-heading"]').hidden = true;
  const form = $('#shortcut-form');
  form.onreset = () => { form.hidden = true; };
  form.onsubmit = async e => {
    e.preventDefault();
    const [name, link] = form.elements;
    const url = new URL(link.value);
    if (!name.value.trim() || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return showToast('Ad ve geçerli bir HTTP veya HTTPS adresi girin.');
    const value = [{ title: name.value.trim(), url: url.href }, ...state.settings.shortcuts.filter(i => i.url !== url.href)];
    if (await command('settings.update', { key: 'shortcuts', value })) form.reset();
  };
  const city = $('#city');
  command('weather.cities').then(names => {
    for (const name of Array.isArray(names) ? names : []) city.add(new Option(name, name));
    updateWeather();
  });
  city.onchange = () => command('settings.update', { key: 'city', value: city.value });
  $('#task-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = $('#task-input');
    const label = input.value.trim();
    if (!label) return;
    const added = await runBusy(event.currentTarget.querySelector('button'), 'home.task', { action: 'add', label });
    if (added && input.value.trim() === label) {
      input.value = '';
      $('#task-form').hidden = true;
      $('#new-task').hidden = false;
    }
  });
  document.addEventListener('visibilitychange', refreshDashboardWake);
  $('#timer-run').addEventListener('click', () => {
    tickDashboard();
    if (dashboardTimer.end) dashboardTimer.end = 0;
    else {
      if (!dashboardTimer.remaining) dashboardTimer.remaining = dashboardTimer.duration;
      dashboardTimer.end = Date.now() + dashboardTimer.remaining * 1000;
    }
    refreshDashboardWake();
  });
  $('#timer-reset').addEventListener('click', () => resetDashboardTimer(dashboardTimer.duration));
  $('#timer-up').addEventListener('click', () => adjustDashboardTimer(60));
  $('#timer-down').addEventListener('click', () => adjustDashboardTimer(-60));
  for (const item of document.querySelectorAll('[data-timer-mode]')) {
    item.addEventListener('click', () => {
      for (const option of document.querySelectorAll('[data-timer-mode]')) option.setAttribute('aria-pressed', String(option === item));
      resetDashboardTimer(item.dataset.timerMode === 'focus' ? 1500 : 300);
    });
  }
}

function resetDashboardTimer(seconds) {
  Object.assign(dashboardTimer, { duration: seconds, remaining: seconds, end: 0 });
  refreshDashboardWake();
}

function adjustDashboardTimer(delta) {
  resetDashboardTimer(Math.min(3600, Math.max(60, dashboardTimer.duration + delta)));
}

function refreshDashboardWake() {
  clearTimeout(dashboardWake);
  dashboardWake = undefined;
  if (!dashboardToolsVisible || document.hidden) return;
  tickDashboard();
  // A paused dashboard has only minute-resolution clocks. A running focus timer
  // uses absolute time, so hidden/minimized windows can catch up when shown.
  const delay = dashboardTimer.end ? 500 : 60000 - (Date.now() % 60000) + 10;
  dashboardWake = setTimeout(refreshDashboardWake, delay);
}

function tickDashboard() {
  const now = Date.now();
  const minute = Math.floor(now / 60000);
  if (dashboardMinute !== minute) updateWeather();
  if (dashboardMinute !== minute) {
    dashboardMinute = minute;
    for (const { formatter, offset, time } of dashboardClock) {
      const parts = Object.fromEntries(formatter.formatToParts(now).map(item => [item.type, item.value]));
      time.textContent = parts.hour + ':' + parts.minute;
      offset.textContent = parts.timeZoneName;
    }
  }
  if (dashboardTimer.end) {
    dashboardTimer.remaining = Math.max(0, (dashboardTimer.end - now) / 1000);
    if (!dashboardTimer.remaining) {
      dashboardTimer.end = 0;
      if (state?.active?.home && !$('#home-content').hidden) showToast('Sayaç tamamlandı.');
    }
  }
  const total = Math.ceil(dashboardTimer.remaining);
  const output = String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
  if ($('#timer-time').textContent !== output) $('#timer-time').textContent = output;
  const face = $('#timer-face');
  const progress = dashboardTimer.remaining / dashboardTimer.duration + 'turn';
  if (face.style.getPropertyValue('--timer-progress') !== progress) face.style.setProperty('--timer-progress', progress);
  const run = $('#timer-run');
  setIcon(run, dashboardTimer.end ? 'pause' : 'play');
  titled(run, dashboardTimer.end ? 'Sayacı duraklat' : 'Sayacı başlat');
}

function bookmarkButtons(items) {
  return items.map(item => {
    const control = button('', null, () => visit(item.url), 'home-bookmark');
    control.append(bookmarkIcon(item), node('span', '', item.title));
    control.title = item.title + ' · ' + item.url;
    return control;
  });
}

function fitBookmarkBar() {
  const strip = $('#bookmark-strip');
  if ($('#bookmark-bar').hidden) return;
  const overflow = $('#bookmark-overflow');
  const items = [...strip.children];
  const stripRight = strip.getBoundingClientRect().right;
  const edgeWithoutOverflow = overflow.hidden ? stripRight : overflow.getBoundingClientRect().right;
  overflow.hidden = !(bookmarkBarTotal > items.length || items.at(-1)?.getBoundingClientRect().right > edgeWithoutOverflow + 0.5);
  const limit = strip.getBoundingClientRect().right;
  const visible = items.findIndex(item => item.getBoundingClientRect().right > limit + 0.5);
  const count = visible < 0 ? items.length : visible;
  for (const [index, item] of items.entries()) item.classList.toggle('bookmark-clipped', index >= count);
  if (bookmarkBarVisible !== count && openBookmarkBranch?.mode === 'overflow') closeBookmarkBranch();
  bookmarkBarVisible = count;
  overflow.title = Math.max(0, bookmarkBarTotal - count) + ' yer imi ve klasör daha';
}

function closeBookmarkBranch(restoreFocus = false) {
  const current = openBookmarkBranch;
  if (!current) return;
  openBookmarkBranch = null;
  current.origin.setAttribute('aria-expanded', 'false');
  if (restoreFocus) current.origin.focus({ preventScroll: true });
  command('bookmarks.close-menu', { id: current.id });
  refreshBookmarkBar();
}

function bookmarkMenuClosed({ id, restoreFocus }) {
  if (openBookmarkBranch?.id !== id) return;
  const { origin } = openBookmarkBranch;
  openBookmarkBranch = null;
  origin.setAttribute('aria-expanded', 'false');
  if (restoreFocus) origin.focus({ preventScroll: true });
  refreshBookmarkBar();
}

function toolbarBookmark(item, openFolder, openLink) {
  const isFolder = item.kind === 'folder';
  const control = button('', isFolder ? 'folder' : null, event => {
    if (isFolder) openFolder(item, control);
    else openLink(item, event);
  }, 'home-bookmark' + (isFolder ? ' bookmark-folder' : ''));
  if (!isFolder) control.append(bookmarkIcon(item));
  control.append(node('span', '', item.title));
  control.title = isFolder ? item.title : item.title + ' · ' + item.url;
  if (isFolder) {
    control.setAttribute('aria-haspopup', 'menu');
    control.setAttribute('aria-expanded', 'false');
  }
  return control;
}

async function refreshBookmarkBar() {
  if (!state || $('#bookmark-bar').hidden || openBookmarkBranch) return;
  const key = state.profile.id + '/' + state.revision.bookmarks;
  if (key === dashboardBookmarksKey || key === bookmarkBarRequestKey) return;
  bookmarkBarRequestKey = key;
  const result = await command('bookmarks.branch');
  if (bookmarkBarRequestKey !== key) return;
  bookmarkBarRequestKey = '';
  if (openBookmarkBranch || $('#bookmark-bar').hidden || !result) return;
  dashboardBookmarksKey = key;
  bookmarkBarTotal = result.total;
  $('#bookmark-help').hidden = Boolean(result.total);
  $('#bookmark-bar').classList.toggle('empty-bar', !result.total);
  const focused = document.activeElement?.dataset.bookmarkId;
  const controls = result.entries.map(item => {
    const control = toolbarBookmark(item, (folder, origin) => {
      if (openBookmarkBranch?.origin === origin) closeBookmarkBranch(true);
      else showBookmarkBranch('folder', folder.id, 0, origin);
    }, (link, event) => {
      closeBookmarkBranch();
      visit(link.url, Boolean(event?.ctrlKey || event?.metaKey));
    });
    control.dataset.bookmarkId = item.id;
    return control;
  });
  $('#bookmark-strip').replaceChildren(...controls);
  fitBookmarkBar();
  if (focused) controls.find(control => control.dataset.bookmarkId === focused)?.focus({ preventScroll: true });
}

async function showBookmarkBranch(mode, parent, offset, origin) {
  closeBookmarkBranch();
  const id = ++bookmarkBranchToken;
  const { left, right, top, bottom } = origin.getBoundingClientRect();
  const overflow = mode === 'overflow';
  openBookmarkBranch = { mode, origin, id };
  origin.setAttribute('aria-expanded', 'true');
  const opened = await command('bookmarks.open-menu', { id, parent, offset, light: document.documentElement.dataset.theme === 'light',
    anchor: { x: overflow ? right : left, top, bottom, alignRight: overflow } });
  if (!opened && openBookmarkBranch?.id === id) {
    bookmarkMenuClosed({ id, restoreFocus: true });
    openPanel('bookmarks');
  }
}

let weatherKey;
function updateWeather() {
  if (!state || state.private || !state.active?.home || !state.welcomed || $('#city').options.length < 2) return;
  $('#weather').hidden = false;
  const city = state.settings.city;
  const key = city + '/' + Math.floor(Date.now() / 1800000);
  if (key === weatherKey) return;
  weatherKey = key;
  $('#city').value = city;
  const output = $('#forecast');
  output.textContent = city ? 'Güncelleniyor…' : 'Şehir seçin';
  if (!city) return;
  command('weather.read', { city }).then(data => {
    if (weatherKey !== key) return;
    if (!data) return output.replaceChildren(button('Tekrar dene', 'reload', () => {
      weatherKey = ''; updateWeather();
    }, 'dash-text-button'));
    const [temp, high, low, code] = data;
    const symbol = code === 0 ? '☀' : code <= 3 ? '⛅' : code < 50 ? '☁' : code >= 71 && code <= 77 ? '❄' : '☂';
    const source = button('Open-Meteo', null, () => visit('https://open-meteo.com/', true), 'dash-text-button');
    output.replaceChildren(node('strong', '', symbol + '  ' + temp + '°C'), node('span', '', '↑' + high + '°   ↓' + low + '°'), source);
  });
}

function renderDashboard(next) {
  updateWeather();
  const wall = next.private ? 'plain' : next.settings.wallpaper;
  document.documentElement.dataset.style = next.settings.style;
  document.documentElement.dataset.desktopBackdrop = String(next.desktopBackdrop);
  document.documentElement.dataset.wallpaper = wall;
  const normalHome = next.active?.home && !next.private;
  const home = next.home;
  const waiting = normalHome && !next.welcomed;
  $('#home').hidden = !next.active?.home || waiting;
  $('#onboarding').hidden = !waiting;
  if (waiting) renderWelcome();
  $('#home-content').hidden = next.private;
  if (normalHome) {
    renderNaturePhoto(next);
    renderPrograms(next);
  }
  $('#bookmark-bar').hidden = Boolean(next.private || waiting);
  if ($('#bookmark-bar').hidden) {
    if (openBookmarkBranch) closeBookmarkBranch();
  } else refreshBookmarkBar();

  const backgroundKey = next.profile.id + '/' + wall + '/' + next.revision.wallpaper;
  if (next.active?.home && dashboardWallpaperKey !== backgroundKey) {
    dashboardWallpaperKey = backgroundKey;
    const image = $('#home-backdrop img');
    image.hidden = true;
    const photo = next.naturePhotos.find(item => item.key === wall);
    if (wall === 'lake' || photo) {
      image.src = photo?.file || 'lake.webp';
      image.hidden = false;
    } else if (wall === 'custom') {
      command('home.wallpaper-read').then(data => {
        if (dashboardWallpaperKey !== backgroundKey || typeof data !== 'string' || !data.startsWith('data:image/')) return;
        image.src = data;
        image.hidden = false;
      });
    } else image.removeAttribute('src');
  }

  const enabled = Boolean(normalHome && !waiting && next.settings.toolsVisible);
  $('#dashboard-tools').hidden = !next.settings.toolsVisible;
  $('#toggle-tools').setAttribute('aria-expanded', String(next.settings.toolsVisible));
  $('#toggle-tools').setAttribute('aria-label', next.settings.toolsVisible ? 'Gizle' : 'Göster');
  $('#toggle-tools').textContent = next.settings.toolsVisible ? 'Gizle' : 'Göster';
  if (dashboardToolsVisible !== enabled) {
    dashboardToolsVisible = enabled;
    refreshDashboardWake();
  }

  const key = home && next.profile.id + '/' + home.key + JSON.stringify(next.settings.shortcuts);
  if (!normalHome || !home || dashboardKey === key) return;
  dashboardKey = key;
  $('#quick-heading').textContent = home.historyCount ? 'Sık ziyaret edilenler' : 'Hızlı erişim';
  renderQuickLinks(home.frequent.slice(0, home.historyCount ? 8 : 4));
  const bookmarks = bookmarkButtons(home.bookmarks);
  $('#home-bookmarks').replaceChildren(...(bookmarks.length ? bookmarks :
    [node('p', 'dash-empty', 'Adres çubuğundaki yıldızla yer imi ekleyebilirsin.')]));
  renderDashboardTasks(home.tasks);
}

function renderNaturePhoto(next) {
  const photo = next.naturePhotos[naturePhotoIndex];
  const image = $('#nature-photo');
  if (image.getAttribute('src') !== photo.file) {
    image.src = photo.file;
    image.alt = photo.alt;
    $('#nature-title').textContent = photo.name;
    const credit = $('#nature-credit');
    credit.href = photo.url;
    credit.textContent = photo.author + ' · Unsplash';
  }
  $('#apply-lake').setAttribute('aria-pressed', String(next.settings.wallpaper === photo.key));
}

function renderDashboardTasks(items) {
  const list = $('#dashboard-tasks');
  if (!items.length) {
    list.replaceChildren(node('p', 'task-art', '✓'));
    return;
  }
  list.replaceChildren(...items.map(item => {
    const box = node('input');
    box.type = 'checkbox';
    box.checked = item.done;
    box.addEventListener('change', async () => {
      if (!await runBusy(box, 'home.task', { action: 'toggle', id: item.id })) box.checked = item.done;
    });
    const text = node('label');
    text.append(box, node('span', '', item.label));
    const row = node('div', 'task-row');
    const remove = button('Görevi sil', 'close', () => runBusy(remove, 'home.task', { action: 'delete', id: item.id }), 'icon-button', true);
    row.append(text, remove);
    return row;
  }));
}

function presetChoices(type, forWelcome = false) {
  const choices = type === 'style' ? state.styles : state.wallpapers;
  const grid = node('div', 'preset-grid' + (forWelcome ? ' welcome-theme-grid' : ''));
  for (const [key, label] of Object.entries(choices)) {
    const control = button('', null, async () => {
      if (key === 'custom') await runBusy(control, 'home.wallpaper-pick');
      else await runBusy(control, 'settings.update', { key: type, value: key });
    }, 'preset-option');
    if (key === 'custom' && state.private) control.disabled = true;
    control.dataset.presetKey = key;
    control.dataset.presetType = type;
    control.setAttribute('aria-pressed', String(state.settings[type] === key));
    const chip = node('span', 'preset-chip');
    chip.dataset.preset = key;
    control.append(chip, node('span', '', label));
    grid.append(control);
  }
  return grid;
}

function migrationControls() {
  const area = node('div');
  const select = selectField(migrationBrowsers, 'firefox', 'Veri aktarılacak tarayıcı');
  const profileArea = node('div', 'migration-profiles');
  let profileSelect;
  const status = node('p', 'field-label');
  const report = node('div', 'migration-report');
  const passwordReport = node('p', 'field-label');
  passwordReport.setAttribute('role', 'status');
  passwordReport.hidden = true;
  const passwordGuide = node('p', 'field-label',
    'Firefox’ta about:logins sayfasını aç ve girişleri dışa aktar. CSV dosyalarını veya onları kaydettiğin klasörü seç.');
  report.setAttribute('aria-live', 'polite');
  renderMigrationReport(report, migrationReports.get(state.profile.id));
  let request = 0;
  async function showProfiles() {
    const token = ++request;
    const browser = select.value;
    const label = migrationBrowsers.find(([key]) => key === browser)[1];
    profileArea.hidden = browser === 'chrome';
    passwordGuide.hidden = browser !== 'firefox';
    for (const firefoxOnly of filters.querySelectorAll('[data-firefox-only]')) firefoxOnly.hidden = browser !== 'firefox';
    if (profileArea.hidden) return;
    profileSelect = null;
    status.textContent = label + ' profilleri aranıyor…';
    profileArea.replaceChildren(status);
    load.disabled = true;
    const profiles = await command('migration.discover', { browser });
    if (token !== request) return;
    const entries = Array.isArray(profiles) ? profiles : [];
    status.textContent = entries.length ? label + ' profili' : label + ' profili bulunamadı. Klasörü elle seçebilirsin.';
    profileSelect = selectField([...entries.map(item => [item.id, item.name + (item.primary ? ' · Varsayılan' : '')]),
      ...(entries.length > 1 ? [['all', 'Tüm algılanan profiller']] : []),
      ['', 'Klasörü elle seç']], entries.length > 1 ? 'all' : entries[0]?.id || '', label + ' profili');
    profileArea.append(profileSelect);
    load.disabled = ![...settings.values()].some(input => input.checked);
  }
  select.classList.add('migration-select');
  const filters = node('div', 'migration-options');
  const settings = new Map();
  for (const [key, name] of [['bookmarks', 'Yer imleri'], ['history', 'Geçmiş'], ['settings', 'Tarayıcı tercihleri'],
    ['tabs', 'Açık sekmeleri klasöre kaydet']]) {
    const box = node('input');
    box.type = 'checkbox';
    box.checked = true;
    const label = node('label');
    if (key === 'tabs') label.dataset.firefoxOnly = 'true';
    label.append(box, node('span', '', name));
    filters.append(label);
    settings.set(key, box);
  }
  const actions = node('div', 'panel-controls');
  const load = button('Profilden aktar', 'download', async () => {
    const profile = state.profile.id;
    const entries = await runBusy(load, 'migration.profile', {
      browser: select.value, profile: select.value === 'chrome' ? '' : profileSelect?.value,
      ...Object.fromEntries([...settings].map(([key, box]) => [key, box.checked]))
    });
    if (Array.isArray(entries)) {
      migrationReports.set(profile, entries);
      renderMigrationReport(report, entries);
      for (const other of document.querySelectorAll('.migration-report')) {
        if (other !== report && profile === state.profile.id) renderMigrationReport(other, entries);
      }
    }
  }, 'primary-button');
  const importPasswords = folder => async event => {
    const result = await runBusy(event.currentTarget, 'migration.passwords', { folder });
    if (result?.status === 'ok') {
      const summary = [result.files + ' CSV okundu', result.added + ' şifre eklendi', result.duplicate + ' kayıt zaten kasada'];
      if (result.skippedFiles) summary.push(result.skippedFiles + ' CSV dosyası atlandı');
      if (result.invalid) summary.push(result.invalid + ' kayıt desteklenmeyen adres veya eksik şifre nedeniyle atlandı');
      if (result.full) summary.push(result.full + ' kayıt kasa sınırı nedeniyle atlandı');
      if (result.manual) summary.push(result.manual + ' kayıt elle kullanım için eklendi');
      passwordReport.textContent = summary.join(' · ');
      passwordReport.hidden = false;
    }
    if (result?.status !== 'ok' && result?.status !== 'cancelled') {
      if (result?.status === 'invalid') showToast('Tarayıcıdan dışa aktarılmış geçerli bir şifre CSV’si seç.');
      else if (result?.status === 'limit') showToast('Bir defada en fazla 16 CSV ve toplam 32 MB seçebilirsin.');
      else passwordStatus(result);
    }
  };
  const passwordActions = node('div', 'panel-controls');
  passwordActions.append(button('Şifre CSV dosyalarını seç', 'key', importPasswords(false)),
    button('Şifre CSV klasörünü tara', 'folder', importPasswords(true)));
  for (const box of settings.values()) {
    box.addEventListener('change', () => { load.disabled = ![...settings.values()].some(input => input.checked); });
  }
  actions.append(load);
  select.addEventListener('change', () => {
    load.disabled = ![...settings.values()].some(input => input.checked);
    showProfiles();
  });
  area.append(select, profileArea, filters, actions, report, passwordGuide, passwordActions, passwordReport);
  showProfiles();
  return area;
}

function renderMigrationReport(target, entries) {
  if (!entries) return;
  const labels = { bookmarks: 'yer imleri', history: 'geçmiş', settings: 'tercihler', tabs: 'açık sekmeler' };
  target.replaceChildren(node('h3', '', 'Aktarım sonucu'));
  if (!entries.length) target.append(node('p', '', 'Seçilen profil veya aktarım verisi bulunamadı.'));
  for (const row of entries) {
    const count = value => (value || 0).toLocaleString('tr-TR');
    const block = node('div');
    block.append(node('strong', '', row.profile),
      node('p', '', count(row.bookmarks) + ' yeni yer imi · ' + count(row.folders) + ' klasör · ' +
        count(row.history) + ' geçmiş kaydı · ' + count(row.settings) + ' tercih'));
    if (row.tabs || row.reorganized || row.existing) block.append(node('p', '',
      count(row.tabs) + ' açık sekme kaydedildi · ' + count(row.reorganized) + ' yer imi yeniden düzenlendi · ' +
      count(row.existing) + ' kayıt zaten Aryel’de'));
    if (row.backup) block.append(node('p', '', 'Yer imleri tarayıcının okunabilir yedeğinden alındı.'));
    if (row.unavailable?.length) block.append(node('p', '', 'Okunamadı veya bulunamadı: ' +
      row.unavailable.map(value => labels[value]).join(', ') + '.'));
    if (row.unsupportedBookmarks) block.append(node('p', '', count(row.unsupportedBookmarks) + ' desteklenmeyen bağlantı atlandı.'));
    if (row.limited) block.append(node('p', '', 'Profil kayıt sınırı nedeniyle bazı öğeler eklenemedi.'));
    target.append(block);
  }
}

function renderWelcome() {
  const target = $('#welcome-content');
  if (welcomeRendered === welcomeStep) {
    for (const option of target.querySelectorAll('[data-preset-key]')) {
      option.setAttribute('aria-pressed', String(state.settings[option.dataset.presetType] === option.dataset.presetKey));
    }
    return;
  }
  welcomeRendered = welcomeStep;
  const heading = node('h1', '', [
    'Hoş geldiniz', 'Görünümünü seç', 'Tarayıcı verilerini aktar', 'Varsayılan tarayıcınız yapın'
  ][welcomeStep]);
  heading.id = 'welcome-heading';
  heading.tabIndex = -1;
  const elements = [heading];
  if (welcomeStep === 0) {
    elements.push(node('p', '', 'Temanı seç, tarayıcı verilerini aktar ve Aryel’i Windows’ta varsayılan tarayıcın yap.'));
  } else if (welcomeStep === 1) {
    elements.push(presetChoices('style', true), presetChoices('wallpaper', true));
  } else if (welcomeStep === 2) {
    elements.push(node('p', '', 'Aryel Firefox profillerini otomatik bulur. Chrome ve Opera için profil klasörünü seç. Şifreleri dışa aktardığın CSV’den alabilirsin.'));
    elements.push(migrationControls());
  } else {
    elements.push(node('p', '', 'Windows varsayılan uygulamalar ekranında Aryel’i seçebilirsin.'));
  }
  const actions = node('div', 'welcome-actions');
  const label = ['Hadi REA’yı Özelleştirelim', 'Devam et', 'Devam et', 'Varsayılan tarayıcınız yapın'][welcomeStep];
  actions.append(button(label, 'right', async () => {
    if (welcomeStep === 3) {
      await command('onboarding.complete');
      openPanel('settings', 'default-browser');
    } else {
      welcomeStep++;
      renderWelcome();
    }
  }, 'primary-button'));
  if (welcomeStep > 0 && welcomeStep < 3) actions.append(button('Geri', 'left', () => { welcomeStep--; renderWelcome(); }));
  actions.append(button(welcomeStep === 3 ? 'Aryel’i kullan' : 'Şimdilik atla', null, () => command('onboarding.complete')));
  elements.push(actions);
  if (welcomeStep > 0) elements.push(node('p', 'welcome-progress', (welcomeStep + 1) + ' / 4'));
  target.replaceChildren(...elements);
  const reduced = systemMotion.matches || state.settings.motion === 'reduced';
  if (!reduced) {
    const frames = Array.from({ length: 15 }, (_, index) => {
      const progress = window.AryelMotion.reveal(index / 14);
      return { opacity: Math.min(1, progress * 1.5), transform: 'translateY(' + (1 - progress) * 18 + 'px)' };
    });
    target.animate(frames, { duration: 390, easing: 'linear' });
  }
  requestAnimationFrame(() => {
    if (heading.isConnected && !$('#onboarding').hidden) heading.focus({ preventScroll: true });
  });
}

function programCard(program) {
  const card = node('article', 'program-card');
  card.dataset.category = program.category;
  const launch = button('', null, () => visit(program.url, true), 'program-link');
  launch.title = program.name + ' uygulamasını yeni sekmede aç';
  const mark = node('span', 'program-icon');
  mark.append(makeIcon(program.icon));
  const details = node('span', 'program-description');
  details.append(node('strong', '', program.name), node('span', '', program.description));
  launch.append(mark, details, makeIcon('external'));
  const favorite = button(program.name + ' favorisi', 'star',
    () => command('home.program-favorite', { id: program.id }), 'icon-button program-favorite', true);
  card.append(launch, favorite);
  $('#home-programs').append(card);
  const result = { card, favorite };
  programCards.set(program.id, result);
  return result;
}

function renderPrograms(next) {
  if (!next?.programs.length) return;
  const search = $('#program-search');
  const normalize = value => value.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
  const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
  const favorites = new Set(next.settings.programFavorites);
  let visible = 0;
  for (const program of next.programs) {
    const { card, favorite } = programCards.get(program.id) || programCard(program);
    const selected = favorites.has(program.id);
    favorite.setAttribute('aria-pressed', String(selected));
    favorite.title = selected ? 'Favorilerden kaldır' : 'Favorilere ekle';
    const matchesCategory = programCategory === 'all' || programCategory === program.category ||
      programCategory === 'favorites' && selected;
    const searchable = normalize(program.name + ' ' + program.description);
    const show = matchesCategory && terms.every(term => searchable.includes(term));
    if (!show && card.contains(document.activeElement)) search.focus({ preventScroll: true });
    card.hidden = !show;
    if (show) visible++;
  }
  const empty = $('#program-empty');
  empty.hidden = visible > 0;
  const message = programCategory === 'favorites' && !terms.length ? 'Favorilere eklediğin programlar burada görünür.' : 'Eşleşen program bulunamadı.';
  if (empty.textContent !== message) empty.textContent = message;
}
