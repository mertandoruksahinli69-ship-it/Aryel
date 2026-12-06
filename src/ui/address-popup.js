'use strict';

const list = document.querySelector('.suggestions-list');
window.addressPopup.onRows(({ items, selected, request, theme, style }) => {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.style = style;
  renderAddressSuggestions(list, items, selected, index => window.addressPopup.choose(request, index));
  window.addressPopup.rendered(request);
});
