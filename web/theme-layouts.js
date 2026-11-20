/* Theme renderers adapt catalog presentation; actions use the existing app functions. */
const ThemeLayouts = (() => {
  let selectedId = '';
  let archiveGrid = false;
  const spineColors = ['#2b3a34', '#4a2a28', '#26303f', '#5a4a30', '#34343a', '#2d2a3c', '#40332b', '#2a3b3d', '#3b2a30', '#303a2a', '#262a34', '#4a3a2a', '#3a2630', '#2e3b44'];
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const hash = (id) => Array.from(String(id)).reduce((value, letter) => ((value * 31) + letter.charCodeAt(0)) >>> 0, 0);

  function describe(item, group = null) {
    const state = group ? getShowContinueState(group) : null;
    const episode = state?.episode || group?.episodes[0] || item;
    const source = group || item;
    return {
      id: `${group ? 'show' : 'movie'}:${source.id}`,
      title: group ? group.name : item.title || item.name || 'Untitled',
      kind: group ? 'Series' : 'Film',
      poster: buildPosterUrl(group ? group.customPosterPath || group.posterPath : item.customPosterTmdbPath || item.posterPath),
      backdrop: buildBackdropUrl(source.backdropPath, 1280),
      year: String(source.releaseDate || '').slice(0, 4),
      duration: group ? `${new Set(group.episodes.map((entry) => entry.episode?.season)).size} ${new Set(group.episodes.map((entry) => entry.episode?.season)).size === 1 ? 'season' : 'seasons'}` : item.runtime ? `${Math.round(item.runtime)} min` : '',
      subtitle: group ? state?.subtitle || formatEpisodeLabel(episode) : '',
      overview: source.overview || 'A title from your private MyFlix collection.',
      percent: group ? state?.percent || getShowWatchPercent(group) : getWatchPercent(item),
      added: Math.max(...(group ? group.episodes : [item]).map((entry) => Number(entry.addedAt || entry.createdAt) || 0)),
      open: () => group ? openShowDetails(group) : openMovieDetails(item),
      play: () => openPlayer(episode),
      raw: item, group,
    };
  }

  function image(source, title, className) {
    const wrap = el('div', `theme-art ${className || ''}`);
    const img = el('img');
    img.alt = title;
    img.loading = 'lazy';
    const fallback = createImageFallback(wrap, title, 'theme-art-fallback');
    bindImageFallback(img, fallback, source);
    wrap.prepend(img);
    return wrap;
  }

  function progress(entry) {
    const track = el('div', 'theme-progress');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', `${entry.title} watched`);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(Math.round(entry.percent)));
    const fill = el('span');
    fill.style.width = `${entry.percent}%`;
    track.append(fill);
    return track;
  }

  function actions(entry) {
    const row = el('div', 'theme-preview-actions');
    const play = el('button', 'solid-btn theme-play');
    play.type = 'button';
    play.innerHTML = getPlayerIconSvg('play');
    play.append(el('span', '', entry.percent > 0 && entry.percent < 100 ? 'Resume' : 'Play'));
    play.addEventListener('click', () => beginPlayback(entry.play));
    const details = el('button', 'ghost-btn theme-details', 'Details');
    details.type = 'button';
    details.addEventListener('click', () => runCinemaTransition(entry.open, 'page'));
    row.append(play, details);
    return row;
  }

  function preview(entry, mode = '') {
    const panel = el('aside', `theme-preview ${mode}`);
    if (!entry) return panel;
    panel.append(image(mode === 'broadcast-preview' || mode === 'midnight-screen' ? entry.backdrop || entry.poster : entry.poster, entry.title, 'theme-preview-art'));
    const copy = el('div', 'theme-preview-copy');
    copy.append(el('small', 'theme-eyebrow', mode === 'midnight-screen' ? 'Now showing / Screen 01' : 'Selected from your collection'));
    copy.append(el('h2', 'theme-preview-title', entry.title));
    copy.append(el('p', 'theme-preview-meta', [entry.kind, entry.year, entry.duration].filter(Boolean).join(' / ')));
    if (entry.subtitle) copy.append(el('p', 'theme-preview-episode', entry.subtitle));
    copy.append(el('p', 'theme-preview-overview', entry.overview));
    if (entry.percent > 0) {
      copy.append(el('p', 'theme-preview-state', `${Math.round(entry.percent)}% watched`));
      copy.append(progress(entry));
    }
    copy.append(actions(entry));
    panel.append(copy);
    return panel;
  }

  function row(entry, index, select) {
    const node = el('article', 'collection-row');
    node.dataset.mediaKey = entry.id;
    const button = el('button', 'collection-row-main');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(entry.id === selectedId));
    button.append(el('span', 'collection-index', String(index + 1).padStart(2, '0')));
    const identity = el('span', 'collection-identity');
    identity.append(el('strong', 'collection-title', entry.title));
    identity.append(el('small', 'collection-episode', entry.subtitle || entry.kind));
    button.append(identity, el('span', 'collection-year', entry.year || '--'), el('span', 'collection-duration', entry.duration || entry.kind), progress(entry));
    button.addEventListener('click', () => select(entry));
    button.addEventListener('focus', () => select(entry));
    button.addEventListener('dblclick', entry.open);
    const open = el('button', 'collection-open', '\u2197');
    open.type = 'button';
    open.setAttribute('aria-label', `Open ${entry.title} details`);
    open.addEventListener('click', () => runCinemaTransition(entry.open, 'page'));
    node.append(button, open);
    return node;
  }

  function poster(entry) {
    const card = createCard({ title: entry.title, subtitle: [entry.year, entry.duration].filter(Boolean).join(' / '), poster: entry.poster, onClick: entry.open, showGroup: entry.group,
      badges: entry.group ? getShowQualityTags(entry.group) : entry.raw.qualityTags || [],
      hasCc: entry.group ? entry.group.episodes.some((episode) => episode.subtitles?.length) : !!entry.raw.subtitles?.length });
    if (entry.percent > 0 && entry.percent < 100) addCardProgress(card, entry.percent);
    return card;
  }

  function orderEntries(entries) {
    const sorted = applySortToMovies(entries.map((entry) => entry.group || entry.raw));
    const positions = new Map(sorted.map((source, index) => [source, index]));
    return [...entries].sort((a, b) => positions.get(a.group || a.raw) - positions.get(b.group || b.raw));
  }

  function render(view, movies, shows) {
    const theme = window.MyFlixThemes.current.id;
    if (theme === 'electric-lounge') return false;
    content.replaceChildren();
    statusText.textContent = '';
    const filmEntries = movies.map((item) => describe(item));
    const showEntries = shows.map((group) => describe(null, group));
    const entries = view === 'movies' ? filmEntries : view === 'shows' ? showEntries : view === 'search' ? orderEntries([...filmEntries, ...showEntries]) : [...filmEntries, ...showEntries];
    const continues = getContinueWatchingEntries().map((entry) => entry.type === 'show' ? describe(null, entry.group) : describe(entry.item));
    if (theme === 'video-store') {
      VideoStore.render(view, filmEntries, showEntries, continues, { actions, progress, orderEntries });
      return true;
    }
    if (theme === 'midnight' && view === 'home' && !searchQuery && entries.length && Midnight.interactive()) {
      Midnight.mount(content, entries, continues, { preview, image });
      return true;
    }
    const heading = el('header', 'theme-library-heading');
    const headingCopy = el('div');
    headingCopy.append(el('small', 'theme-eyebrow', searchQuery ? 'Search your collection' : theme === 'broadcast' ? 'MyFlix / Personal transmission' : 'A collection worth keeping'));
    headingCopy.append(el('h1', '', searchQuery ? `Results for \u201c${searchQuery}\u201d` : view === 'movies' ? 'The films' : view === 'shows' ? 'The series' : theme === 'archive' ? 'The collection' : theme === 'broadcast' ? 'On your frequency' : theme === 'the-shelf' ? 'Your personal library' : 'After the sun goes down.'));
    heading.append(headingCopy);
    content.append(heading);
    if (theme === 'archive' && view === 'home' && continues.length) {
      const mobileContinue = el('div', 'archive-mobile-continue');
      appendContinue(mobileContinue, continues);
      content.append(mobileContinue);
    }
    if (!entries.length) {
      const empty = el('div', 'theme-empty');
      const filtered = searchQuery || selectedGenreFilter !== 'all' || selectedWatchFilter !== 'all';
      empty.append(el('h2', '', filtered ? 'No matching titles' : 'Your next great film belongs here.'), el('p', '', filtered ? 'Try a different title, genre or watch status.' : 'Titles will appear here when your server library is scanned.'));
      content.append(empty);
      return true;
    }

    if (theme === 'midnight') {
      if (view === 'home' && !searchQuery) {
        const featured = continues.find((entry) => entries.some((candidate) => candidate.id === entry.id)) || entries[0];
        const theatre = el('section', 'midnight-drivein');
        theatre.classList.add('midnight-static');
        theatre.append(preview(featured, 'midnight-screen'));
        const scenery = el('div', 'drivein-static-art');
        scenery.setAttribute('aria-hidden', 'true');
        theatre.append(scenery);
        theatre.append(el('span', 'drivein-caption', 'Private screenings. Open skies.'));
        content.append(theatre);
      }
      if (view === 'home') renderContinueWatching();
      const sections = view === 'home' ? [['Movies', filmEntries, 'movies'], ['TV Shows', showEntries, 'shows']] : [[view === 'search' ? 'Matching titles' : view === 'movies' ? 'Movies' : 'TV Shows', entries, view]];
      for (const [label, items, target] of sections) {
        if (!items.length) continue;
        const grid = createGrid();
        if (view === 'home') grid.classList.add('home-horizontal-rail');
        items.forEach((entry) => grid.append(poster(entry)));
        content.append(createShelf(label, grid, view === 'home' ? { view: target, scrollable: true } : {}));
      }
      return true;
    }

    const chosen = entries.find((entry) => entry.id === selectedId) || entries[0];
    selectedId = chosen.id;
    const layout = el('div', `theme-library-layout ${theme}-layout`);
    let previewPanel = preview(chosen, theme === 'broadcast' ? 'broadcast-preview' : '');
    const itemsPanel = el('div', 'theme-library-items');
    const select = (entry) => {
      selectedId = entry.id;
      const next = preview(entry, theme === 'broadcast' ? 'broadcast-preview' : '');
      if (theme === 'archive' && view === 'home') appendContinue(next, continues);
      previewPanel.replaceWith(next);
      previewPanel = next;
      itemsPanel.querySelectorAll('[data-media-key]').forEach((node) => {
        const active = node.dataset.mediaKey === entry.id;
        node.classList.toggle('is-selected', active);
        node.querySelector('.collection-row-main')?.setAttribute('aria-pressed', String(active));
        if (node.classList.contains('theme-spine')) node.setAttribute('aria-pressed', String(active));
      });
    };
    layout.append(itemsPanel, previewPanel);
    content.append(layout);

    if (theme === 'archive') {
      const toggle = el('button', 'ghost-btn collection-layout-toggle', archiveGrid ? 'List view' : 'Grid view');
      toggle.type = 'button';
      toggle.setAttribute('aria-pressed', String(archiveGrid));
      toggle.addEventListener('click', () => { archiveGrid = !archiveGrid; renderCurrentView(); });
      heading.append(toggle);
      if (archiveGrid) {
        const grid = createGrid();
        entries.forEach((entry) => grid.append(poster(entry)));
        itemsPanel.append(grid);
        if (view === 'home') appendContinue(previewPanel, continues);
        return true;
      }
    }

    if (theme === 'the-shelf') {
      const recent = [...entries].sort((first, second) => second.added - first.added).slice(0, 20);
      const sections = view === 'home' ? [['Recently added', recent], ['Movies', filmEntries], ['TV Shows', showEntries]] : [[view === 'search' ? 'Matching titles' : view === 'movies' ? 'Movies' : 'TV Shows', entries]];
      if (view === 'home' && continues.length) sections.unshift(['Continue Watching', continues]);
      for (const [label, items] of sections) {
        if (!items.length) continue;
        const rail = el('div', items.length < 4 ? 'shelf-poster-rail' : 'spine-rail');
        items.forEach((entry) => {
          if (items.length < 4) { rail.append(poster(entry)); return; }
          const seed = hash(entry.id);
          const spine = el('button', 'theme-spine', entry.title);
          spine.type = 'button';
          spine.title = entry.title;
          spine.dataset.mediaKey = entry.id;
          spine.setAttribute('aria-label', `${entry.title}, open details`);
          spine.setAttribute('aria-pressed', String(entry.id === selectedId));
          spine.style.setProperty('--spine-color', spineColors[seed % spineColors.length]);
          spine.style.setProperty('--spine-height', `${126 + (seed % 23)}px`);
          spine.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') select(entry); });
          spine.addEventListener('focus', () => select(entry));
          spine.addEventListener('click', () => runCinemaTransition(entry.open, 'page'));
          rail.append(spine);
        });
        const section = createShelf(label, rail, { scrollable: true });
        section.classList.add('bookcase-section');
        itemsPanel.append(section);
      }
    } else {
      const programme = selectedSort === 'default' ? [...entries].sort((first, second) => second.added - first.added) : entries;
      const sections = theme === 'broadcast' && view === 'home' && !searchQuery
        ? [['Continue Watching', continues], [selectedSort === 'default' ? 'Recently added' : 'Your programme', programme]] : [['', entries]];
      for (const [label, items] of sections) {
        if (!items.length) continue;
        if (label) itemsPanel.append(el('h2', 'theme-eyebrow collection-section-label', label));
        items.forEach((entry, index) => itemsPanel.append(row(entry, index, select)));
      }
      itemsPanel.addEventListener('keydown', (event) => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        const buttons = [...itemsPanel.querySelectorAll('.collection-row-main')];
        const index = buttons.indexOf(document.activeElement);
        if (index < 0) return;
        event.preventDefault();
        buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
      });
    }
    select(chosen);
    return true;
  }

  function appendContinue(panel, entries) {
    if (!entries.length || panel.querySelector('.archive-continue')) return;
    const section = el('section', 'archive-continue');
    section.append(el('h3', 'theme-eyebrow', 'Continue Watching'));
    const list = el('div', 'archive-continue-list');
    for (const entry of entries.slice(0, 8)) {
      const button = el('button', 'archive-continue-item');
      button.type = 'button';
      button.append(el('strong', '', entry.title), el('small', '', entry.subtitle || `${Math.round(entry.percent)}% watched`), progress(entry));
      button.addEventListener('click', () => beginPlayback(entry.play));
      list.append(button);
    }
    section.append(list);
    panel.append(section);
  }

  return { render, hash, describe, progress };
})();
