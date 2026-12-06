'use strict';

function renderAddressSuggestions(list, items, selected, choose) {
  list.replaceChildren(...items.map((item, index) => {
    const label = item.kind === 'tab' ? item.title + ' sekmesine geç' : item.title;
    const option = document.createElement('button');
    const title = document.createElement('span');
    const url = document.createElement('span');
    title.textContent = item.title;
    url.textContent = item.url;
    url.className = 'suggestion-url';
    option.type = 'button';
    option.className = 'suggestion';
    option.id = 'suggestion-' + index;
    option.title = label + ' · ' + item.url;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(selected === index));
    option.tabIndex = -1;
    option.append(makeIcon(item.kind === 'tab' ? 'tab' : item.kind === 'bookmark' ? 'bookmark' : 'history'), title, url);
    option.addEventListener('mousedown', event => event.preventDefault());
    option.addEventListener('click', () => choose(index));
    return option;
  }));
}
