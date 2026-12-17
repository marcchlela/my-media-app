const Club = (() => {
  let preferences = {};
  let shelves = [];
  let writes = Promise.resolve();
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function useAccount(saved) {
    preferences = currentUser ? { ...saved } : { spoilers: localStorage.getItem('myflix:guest-spoilers') === '1' };
    if (preferences.theme) MyFlixThemes.select(preferences.theme);
    else if (currentUser && saved && MyFlixThemes.current.id !== 'electric-lounge') save({ theme: MyFlixThemes.current.id });
  }
  function save(patch) {
    Object.assign(preferences, patch);
    if (!currentUser) {
      localStorage.setItem('myflix:guest-spoilers', preferences.spoilers ? '1' : '0');
      return;
    }
    const ownerId = currentUser.id;
    writes = writes.then(() => apiRequest('/api/account/preferences', { method: 'PATCH', body: { patch, ownerId } }))
      .catch(() => {
        if (ownerId !== currentUser?.id) return;
        const notice = el('div', 'club-notice', 'Preference not synced. Check your connection and try again.');
        notice.setAttribute('role', 'alert');
        document.body.append(notice);
        setTimeout(() => notice.remove(), 5000);
      });
    return writes;
  }
  async function loadCollections() {
    try { shelves = (await apiRequest('/api/collections'))?.collections || []; }
    catch { shelves = []; }
  }
  function catalog() {
    const entries = [
      ...getMovieItems().filter((item) => item.available !== false && item.streamUrl).map((item) => ThemeLayouts.describe(item)),
      ...getShowGroups().filter((group) => group.episodes.some((item) => item.available !== false && item.streamUrl))
        .map((group) => ThemeLayouts.describe(null, group)),
    ];
    for (const entry of entries) {
      const source = entry.raw || entry.group;
      entry.key = source.id;
      entry.genres = getGenresFromItem(source);
      entry.favorite = entry.group ? isShowFavorite(entry.group) : isMovieFavorite(entry.raw);
      entry.watched = entry.group ? entry.group.episodes.some((item) => getWatchPercent(item) > 0) : getWatchPercent(entry.raw) > 0;
      if (entry.group) entry.backdrop = buildBackdropUrl(entry.group.episodes[0]?.showBackdropPath, 1280);
    }
    return entries;
  }
  function dialog(title) {
    const pane = el('dialog', 'club-dialog');
    const header = el('header', 'club-dialog-head');
    const close = el('button', 'ghost-btn', 'Close');
    close.onclick = () => pane.close();
    header.append(el('h2', '', title), close);
    const grid = el('div', 'club-grid');
    pane.append(header, grid);
    document.body.append(pane);
    pane.addEventListener('close', () => pane.remove());
    pane.showModal();
    return { pane, grid };
  }
  function tile(entry, action = entry.open) {
    const button = el('button', 'club-tile');
    if (MyFlixThemes.current.id === 'video-store') button.append(VideoStore.cover(entry));
    else {
      const img = el('img', 'club-poster');
      img.alt = ''; img.loading = 'lazy';
      if (entry.poster) img.src = entry.poster;
      button.append(img);
    }
    button.append(el('strong', '', entry.title), el('small', '', [entry.kind, entry.year].filter(Boolean).join(' / ')));
    button.onclick = action;
    return button;
  }
  function rail(title, nodes) {
    if (!nodes.length) return;
    const row = el('div', 'club-rail');
    row.append(...nodes);
    const shelf = createShelf(title, row, { scrollable: true });
    shelf.classList.add('club-section');
    const footer = content.querySelector('.store-footer');
    if (footer) footer.before(shelf);
    else content.append(shelf);
  }
  function rank(entries, score) {
    return entries.map((entry) => ({ entry, value: score(entry) }))
      .filter(({ value }) => value > 0)
      .sort((a, b) => b.value - a.value || b.entry.added - a.entry.added)
      .slice(0, 10).map(({ entry }) => tile(entry));
  }
  function related(source) {
    const genres = new Set(getGenresFromItem(source));
    const companions = new Set(shelves.filter((group) => group.movies.includes(source.id)).flatMap((group) => group.movies));
    rail('You might also like', rank(catalog().filter((entry) => entry.key !== source.id), (entry) =>
      (companions.has(entry.key) ? 10 : 0) + entry.genres.filter((genre) => genres.has(genre)).length));
  }
  function home() {
    const personal = currentUser && preferences.personalized !== false;
    if (!personal && !shelves.length) return;
    const entries = catalog();
    const films = new Map(entries.filter((entry) => entry.raw).map((entry) => [entry.key, entry]));
    const cards = [];
    for (const group of shelves) {
      const titles = group.movies.map((id) => films.get(id)).filter(Boolean);
      if (!titles.length) continue;
      const card = el('button', 'club-stack');
      const art = el('span', 'club-covers');
      for (const entry of titles.slice(0, 3)) {
        const img = el('img', '');
        img.alt = ''; img.loading = 'lazy';
        if (entry.poster) img.src = entry.poster;
        art.append(img);
      }
      card.append(art, el('strong', '', group.name), el('small', '', titles.length + (titles.length === 1 ? ' movie' : ' movies')));
      card.onclick = () => {
        const { pane, grid } = dialog(group.name);
        for (const entry of titles) grid.append(tile(entry, () => { pane.close(); entry.open(); }));
      };
      cards.push(card);
    }
    rail('Collections', cards);
    if (!personal) return;
    const tastes = new Map();
    for (const item of entries) {
      if (!item.favorite && !item.watched) continue;
      for (const genre of item.genres) tastes.set(genre, (tastes.get(genre) || 0) + (item.favorite ? 3 : 1));
    }
    rail('Picked for you', rank(entries.filter((item) => !item.watched && !item.favorite),
      (item) => item.genres.reduce((total, genre) => total + (tastes.get(genre) || 0), 0)));
  }
  function account(page, card) {
    const entries = catalog();
    const banner = el('div', 'club-banner');
    const image = el('img', '');
    image.alt = '';
    image.onerror = () => { image.hidden = true; };
    const change = el('button', 'club-change');
    function update() {
      const selected = entries.find((entry) => entry.key === preferences.banner);
      image.hidden = !selected;
      if (selected) image.src = selected.backdrop || selected.poster;
      banner.classList.toggle('with-art', !!selected);
      change.textContent = selected ? 'Change banner' : 'Choose banner';
    }
    change.onclick = () => {
      const { pane, grid } = dialog('Account banner');
      const search = el('input', 'club-search');
      search.type = 'search'; search.placeholder = 'Find a movie or series'; search.setAttribute('aria-label', 'Find banner artwork');
      const remove = el('button', 'ghost-btn', 'Remove banner');
      const choose = (banner) => { save({ banner }); update(); pane.close(); };
      remove.onclick = () => choose(null);
      const tools = el('div', 'club-tools');
      tools.append(search);
      if (preferences.banner) tools.append(remove);
      grid.before(tools);
      search.oninput = () => {
        grid.replaceChildren();
        const items = entries.filter((entry) => (entry.backdrop || entry.poster) && normalize(entry.title).includes(normalize(search.value)));
        for (const item of items.slice(0, 60)) grid.append(tile(item, () => choose(item.key)));
        if (!items.length) grid.append(el('p', '', 'No matching artwork.'));
      };
      search.oninput(); search.focus();
    };
    banner.append(image, change);
    if (entries.length) page.append(banner);
    update();
    const requests = el('details', 'club-requests');
    const summary = el('summary', '', 'My suggestions');
    requests.append(summary); page.append(card, requests);
    requests.ontoggle = async () => {
      if (!requests.open) return;
      const list = el('div', 'club-request-list', 'Checking suggestions...');
      requests.replaceChildren(summary, list);
      try {
        const { suggestions = [] } = await apiRequest('/api/account/suggestions');
        list.textContent = suggestions.length ? '' : 'Use Suggest a Title to request a movie or show.';
        for (const request of suggestions) {
          const match = entries.find((item) => !!item.group === (request.mediaType === 'show') &&
            request.tmdbId && (item.group || item.raw).tmdbId === request.tmdbId);
          const row = el('div', 'club-request');
          const copy = el('div', '');
          copy.append(el('strong', '', request.title), el('small', '', request.mediaType + ' / ' + new Date(request.createdAt).toLocaleDateString()));
          const state = match ? el('button', 'solid-btn', 'View title') : el('span', 'club-status', request.status);
          if (match) state.onclick = match.open;
          row.append(copy, state);
          list.append(row);
        }
      } catch { list.textContent = 'Could not load requests. Close and reopen to retry.'; }
    };
  }
  return { useAccount, save, loadCollections, home, related, account, spoilers: () => !!preferences.spoilers, personalized: () => preferences.personalized !== false };
})();
