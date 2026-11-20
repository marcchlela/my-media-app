window.MyFlixUI = (() => {
  const node = (tag, className, text) => {
    const element = document.createElement(tag); element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  function skeleton(kind = 'catalog', count = 6, label = 'Loading your collection') {
    const root = node('section', `ui-loading ui-loading-${kind}`);
    root.setAttribute('role', 'status'); root.setAttribute('aria-label', label);
    root.append(node('span', 'ui-sr-only', label));
    const blocks = node('div', 'ui-skeleton-blocks'); blocks.setAttribute('aria-hidden', 'true');
    const card = (poster = false) => {
      const item = node('div', 'ui-skeleton-card');
      if (poster) item.append(node('i', 'ui-skeleton ui-skeleton-poster'));
      item.append(node('i', 'ui-skeleton ui-skeleton-line'), node('i', 'ui-skeleton ui-skeleton-line short'));
      return item;
    };
    if (['settings', 'account', 'detail', 'catalog'].includes(kind)) blocks.append(node('i', 'ui-skeleton ui-skeleton-heading'));
    if (['settings', 'account'].includes(kind)) blocks.append(node('i', 'ui-skeleton ui-skeleton-panel'));
    for (let index = 0; index < count; index++) blocks.append(card(['posters', 'catalog', 'account', 'detail'].includes(kind)));
    root.append(blocks); return root;
  }
  function state(title, message, actionLabel, onAction) {
    const panel = node('section', 'theme-empty ui-state');
    panel.append(node('h2', '', title), node('p', '', message));
    if (actionLabel && onAction) {
      const button = node('button', 'ghost-btn', actionLabel); button.type = 'button';
      button.addEventListener('click', onAction); panel.append(button);
    }
    return panel;
  }
  return { skeleton, state };
})();
