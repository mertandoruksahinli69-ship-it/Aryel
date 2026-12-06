'use strict';
const byId = id => document.getElementById(id);
const invoke = decision => {
  byId('deny').disabled = true;
  byId('allow').disabled = true;
  window.downloadPrompt[decision]().catch(() => {});
};
byId('deny').addEventListener('click', () => invoke('deny'));
byId('allow').addEventListener('click', () => invoke('allow'));
window.downloadPrompt.details().then(async data => {
  if (!data) return;
  document.documentElement.dataset.theme = data.light ? 'light' : 'dark';
  document.documentElement.dataset.motion = data.motion || 'system';
  byId('filename').textContent = data.name;
  byId('filename').title = data.name;
  byId('source').textContent = data.source + (data.size ? ' · ' + data.size : '');
  byId('source').title = data.source;
  await window.downloadPrompt.ready();
  byId('deny').focus();
}).catch(() => {});
