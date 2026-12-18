/* A physical browsing layer over the existing catalog and player actions. */
(function () {
  const CASE_ASSET = '/web/themes/assets/blu-ray-case.png';
  const CATALOG_BATCH_SIZE = 24;
  const catalogWindows = new Map();
  let catalogOwner = null;
  let returnPosition = null;
  let collectionPosition = null;
  const h = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function decoratePosterFrame(frame, poster, title, group = null) {
    frame.classList.add('store-case');
    const window = h('span', 'store-case-window');
    poster.classList.add('store-case-poster');
    const fallback = frame.querySelector('.poster-fallback,.theme-art-fallback');
    window.append(poster);
    if (fallback) window.append(fallback);
    const shell = h('img', 'store-case-shell');
    shell.src = CASE_ASSET; shell.alt = ''; shell.setAttribute('aria-hidden', 'true'); shell.draggable = false;
    shell.loading = 'lazy'; shell.decoding = 'async';
    frame.append(window, shell);
    if (group) {
      frame.classList.add('store-box-set');
      const mark = h('span', 'store-box-mark', 'BOX SET'); mark.setAttribute('aria-hidden', 'true'); frame.append(mark);
    }
    frame.setAttribute('data-case-title', title || 'Untitled');
    return frame;
  }

  function cover(entry) {
    const frame = h('span', 'store-case');
    const poster = h('img');
    poster.alt = entry.title; poster.loading = 'lazy'; poster.decoding = 'async';
    const fallback = createImageFallback(frame, entry.title, 'poster-fallback');
    bindImageFallback(poster, fallback, entry.poster);
    return decoratePosterFrame(frame, poster, entry.title, entry.group);
  }

  function caseCard(entry, index, helpers, continuing = false) {
    const button = h('button', 'card store-media-card');
    button.type = 'button'; button.dataset.mediaKey = entry.id;
    button.setAttribute('aria-label', `Open ${entry.title} details`);
    button.addEventListener('click', () => { rememberPosition(button); runCinemaTransition(entry.open, 'page'); });
    button.append(cover(entry));
    const information = h('span', 'store-card-information');
    information.append(h('small', 'store-catalog-number', `${entry.group ? 'TV' : 'FLM'} / ${String(index + 1).padStart(3, '0')}`));
    information.append(h('strong', 'title', entry.title));
    if (entry.group) {
      const seasons = new Set(entry.group.episodes.map((episode) => episode.episode?.season)).size;
      information.append(h('span', 'store-box-seasons', `${seasons} ${seasons === 1 ? 'season' : 'seasons'}`));
    }
    information.append(h('small', 'store-card-meta', continuing ? entry.subtitle || `${Math.round(entry.percent)}% watched` : [entry.year, entry.group ? `${entry.group.episodes.length} ${entry.group.episodes.length === 1 ? 'episode' : 'episodes'}` : entry.duration].filter(Boolean).join(' / ')));
    const badges = h('span', 'store-card-badges');
    const qualities = entry.group ? getShowQualityTags(entry.group) : entry.raw?.qualityTags || [];
    qualities.slice(0, 2).forEach((quality) => badges.append(h('span', 'quality-badge', quality)));
    const subtitles = entry.group ? entry.group.episodes.some((episode) => episode.subtitles?.length) : entry.raw?.subtitles?.length;
    if (subtitles) badges.append(h('span', 'quality-badge', 'CC'));
    if (badges.childElementCount) information.append(badges);
    if (entry.percent > 0 && entry.percent < 100) information.append(helpers.progress(entry));
    button.append(information);
    return button;
  }

  function openAisle(view) {
    navigateLibrary(view);
  }

  function shelfBoard() {
    const board = h('span', 'store-shelf-board');
    board.setAttribute('aria-hidden', 'true');
    board.append(h('span', 'store-shelf-support'), h('span', 'store-shelf-support'));
    return board;
  }

  function catalogShelves(catalog) {
    const cards = [...catalog.children];
    let previousColumns = 0, renderedCount = 0;
    const arrange = () => {
      if (!catalog.isConnected) return;
      const style = getComputedStyle(catalog);
      const caseWidth = parseFloat(style.getPropertyValue('--case-width'));
      const gap = parseFloat(style.getPropertyValue('--store-rack-gap'));
      const inset = parseFloat(style.getPropertyValue('--store-rack-inset'));
      const columns = Math.max(1, Math.floor((catalog.clientWidth - inset * 2 + gap) / (caseWidth + gap)));
      if (columns === previousColumns && renderedCount === cards.length) return;
      catalog.style.setProperty('--store-columns', columns);
      const focused = document.activeElement;
      if (columns !== previousColumns) {
        previousColumns = columns;
        renderedCount = 0;
        catalog.replaceChildren();
      }
      // Appending a batch leaves existing shelf rows and image nodes in place.
      while (renderedCount < cards.length) {
        if (renderedCount % columns === 0) {
          const stage = h('div', 'store-rack-stage store-catalog-row');
          stage.append(shelfBoard(), h('div', 'store-rack')); catalog.append(stage);
        }
        catalog.lastElementChild.querySelector('.store-rack').append(cards[renderedCount]);
        renderedCount += 1;
      }
      if (cards.includes(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
    };
    arrange();
    if (window.ResizeObserver) {
      const observer = new ResizeObserver(arrange); observer.observe(catalog);
      railObserverCleanups.add(() => observer.disconnect());
    } else {
      window.addEventListener('resize', arrange, { passive: true });
      railObserverCleanups.add(() => window.removeEventListener('resize', arrange));
    }
    return {
      append(nextCards) { cards.push(...nextCards); arrange(); },
    };
  }

  function catalogWindow(view, items) {
    const signature = JSON.stringify([selectedGenreFilter, selectedSort, selectedWatchFilter, items.map((entry) => entry.id)]);
    let state = catalogWindows.get(view);
    if (!state || state.signature !== signature) {
      state = { signature, limit: CATALOG_BATCH_SIZE };
      catalogWindows.set(view, state);
    }
    return state;
  }

  function loadMorePanel(view, items, state, rail, shelves, helpers) {
    const panel = h('div', 'store-more-panel');
    const count = h('p', 'store-more-count'); count.setAttribute('role', 'status'); count.setAttribute('aria-atomic', 'true');
    const button = h('button', 'store-load-more', 'Load more'); button.type = 'button';
    const kind = view === 'movies' ? 'movies' : 'TV shows';
    button.setAttribute('aria-label', `Load more ${kind}`);
    button.setAttribute('aria-controls', rail.id);
    const update = () => {
      const shown = Math.min(state.limit, items.length);
      count.textContent = `Showing ${shown} of ${items.length} ${kind}`;
      button.hidden = shown >= items.length;
    };
    button.addEventListener('click', () => {
      const main = document.querySelector('.main');
      const top = main.scrollTop, pageTop = window.scrollY;
      const start = Math.min(state.limit, items.length);
      state.limit += CATALOG_BATCH_SIZE;
      const cards = items.slice(start, state.limit).map((entry, index) => caseCard(entry, start + index, helpers));
      shelves.append(cards); update();
      cards[0]?.focus({ preventScroll: true });
      main.scrollTop = top; window.scrollTo(0, pageTop);
    });
    update(); panel.append(count, button);
    return panel;
  }

  function displayWindow(entries) {
    const hero = h('section', 'store-window');
    hero.setAttribute('aria-label', 'New in the shop');
    const copy = h('div', 'store-window-copy');
    copy.append(h('small', 'store-kicker', 'The MyFlix Video Club'));
    const title = h('h2');
    title.append('GOOD FILMS.', h('br'), h('span', '', 'GREAT FINDS.'));
    copy.append(title, h('p', '', 'No rush. Wander the shelves. Find something worth staying up for.'));
    const browse = h('button', 'store-browse-button', 'Browse the shelves'); browse.type = 'button';
    browse.addEventListener('click', () => document.querySelector('.store-shop-section')?.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start' }));
    copy.append(browse);
    const display = h('div', 'store-window-display');
    display.append(h('span', 'store-window-sign', 'JUST SHELVED'));
    [...entries].sort((a, b) => b.added - a.added).slice(0, 3).forEach((entry, index) => {
      const button = h('button', 'store-window-pick');
      button.type = 'button'; button.style.setProperty('--display-index', String(index));
      button.dataset.mediaKey = entry.id;
      button.setAttribute('aria-label', `Discover ${entry.title}`);
      button.append(cover(entry));
      button.addEventListener('click', () => { rememberPosition(button); runCinemaTransition(entry.open, 'page'); });
      display.append(button);
    });
    const sticker = h('span', 'store-window-sticker'); sticker.append('YOUR NEXT', h('br'), 'FAVOURITE', h('br'), 'IS IN HERE.');
    display.append(sticker, shelfBoard());
    hero.append(copy, display);
    return hero;
  }

  function render(view, films, shows, continues, helpers) {
    const owner = currentUser ? `user:${currentUser.id}` : 'guest';
    if (owner !== catalogOwner) { catalogOwner = owner; catalogWindows.clear(); returnPosition = null; }
    const entries = view === 'movies' ? films : view === 'shows' ? shows : view === 'search' ? helpers.orderEntries([...films, ...shows]) : [...films, ...shows];
    const available = new Set(entries.map((entry) => entry.id));
    const watching = continues.filter((entry) => available.has(entry.id));
    const heading = h('header', 'theme-library-heading store-library-heading');
    const identity = h('div');
    identity.append(h('small', 'store-kicker', 'Independent cinema. Personal collection.'));
    identity.append(h('h1', '', view === 'search' ? `Results for \u201c${searchQuery}\u201d` : view === 'movies' ? 'The Movie Aisle' : view === 'shows' ? 'The Box-Set Aisle' : 'A GOOD NIGHT STARTS HERE.'));
    if (view === 'search') identity.append(h('p', 'store-search-count', `${entries.length} matching ${entries.length === 1 ? 'title' : 'titles'}`));
    const paged = view === 'movies' || view === 'shows';
    const state = paged ? catalogWindow(view, entries) : null;
    heading.append(identity, h('span', 'store-open-sign', 'COME ON IN'));
    content.append(heading);
    if (!entries.length) {
      const empty = h('section', 'theme-empty store-empty');
      const filtered = searchQuery || selectedGenreFilter !== 'all' || selectedWatchFilter !== 'all';
      empty.append(h('h2', '', filtered ? 'Nothing matches this shelf.' : 'Your shelves are ready.'), h('p', '', filtered ? 'Try another title, genre or watch status to explore the collection.' : 'Movies and box sets will appear here after your server library is scanned.'));
      content.append(empty); return;
    }
    if (view === 'home') content.append(displayWindow(entries));
    const picks = (items) => items.filter((entry) => Number.isInteger((entry.group || entry.raw).staffPickOrder)
      && (entry.group ? entry.group.episodes.some((episode) => episode.available !== false) : entry.raw.available !== false))
      .sort((a, b) => (a.group || a.raw).staffPickOrder - (b.group || b.raw).staffPickOrder).slice(0, 12);
    const sections = view === 'home' ? [
      ['Continue Watching', watching, null, 'Back on your counter'],
      ['Movies', picks(films), 'movies', 'Staff Picks / Feature films'],
      ['TV Shows', picks(shows), 'shows', 'Staff Picks / Box sets'],
    ] : [[view === 'search' ? 'Search Results' : view === 'movies' ? 'Movies' : 'TV Shows', entries, null, view === 'search' ? 'Found in your collection' : view === 'movies' ? 'Every film. A new discovery.' : 'One more episode. Then one more.']];
    for (const [label, items, target, caption] of sections) {
      if (!items.length) {
        if (view === 'home' && target) {
          const note = h('p', 'store-picks-empty', 'Staff picks are being stocked. Browse the complete aisle with See All.');
          if (currentUser?.isAdmin) {
            const link = h('a', '', 'Choose Staff Picks in admin'); link.href = '/admin'; note.append(' ', link);
          }
          const emptyShelf = createShelf(label, note, { view: target }); emptyShelf.classList.add('store-shop-section'); content.append(emptyShelf);
        }
        continue;
      }
      const rail = h('div', view === 'home' ? 'store-rack' : 'store-catalog-grid');
      const visibleItems = paged ? items.slice(0, state.limit) : items;
      if (paged) rail.id = `store-${view}-catalog`;
      visibleItems.forEach((entry, index) => rail.append(caseCard(entry, index, helpers, label === 'Continue Watching')));
      const section = createShelf(label, rail, view === 'home' ? { view: target, scrollable: true } : {});
      section.classList.add('store-shop-section');
      if (view === 'home') {
        // Keep the board stationary while the existing observed rail scrolls.
        const stage = h('div', 'store-rack-stage');
        rail.replaceWith(stage); stage.append(shelfBoard(), rail);
      }
      const title = section.querySelector('.section-title');
      const placard = h('div', 'store-shelf-placard');
      title.replaceWith(placard); placard.append(h('small', 'store-shelf-kicker', caption), title);
      content.append(section);
      if (view !== 'home') {
        const shelves = catalogShelves(rail);
        if (paged) section.append(loadMorePanel(view, items, state, rail, shelves, helpers));
      }
    }
    const footer = h('footer', 'store-footer');
    footer.append(h('strong', '', 'MYFLIX VIDEO CLUB'), h('span', '', 'Keep the good ones close.'), h('button', 'store-footer-link', 'Movies'), h('button', 'store-footer-link', 'TV Shows'));
    footer.querySelectorAll('button').forEach((button, index) => { button.type = 'button'; button.addEventListener('click', () => openAisle(index ? 'shows' : 'movies')); });
    content.append(footer);
  }

  function positionContext() {
    return JSON.stringify([currentUser?.id || 'guest', currentView, selectedGenreFilter, selectedSort, selectedWatchFilter, searchQuery,detailState?.collection?.id]);
  }

  function rememberPosition(button) {
    const peers = [...content.querySelectorAll('[data-media-key]')].filter((node) => node.dataset.mediaKey === button.dataset.mediaKey);
    const saved = { context: positionContext(), id: button.dataset.mediaKey, occurrence: peers.indexOf(button),
      offset: button.getBoundingClientRect().top, main: document.querySelector('.main').scrollTop, page: window.scrollY,
      rails: [...content.querySelectorAll('.store-rack,.club-rail')].map((rail) => rail.scrollLeft) };
    if (detailState?.collection) collectionPosition=saved;
    else returnPosition=saved;
  }

  function restorePosition() {
    const saved = detailState?.collection ? collectionPosition : returnPosition;
    if (detailState?.collection) collectionPosition=null;
    else returnPosition=null;
    if (!saved || MyFlixThemes.current.id !== 'video-store' || saved.context !== positionContext()) return;
    const frame = requestAnimationFrame(() => {
      if ((detailState && !detailState.collection) || saved.context !== positionContext()) return;
      const main = document.querySelector('.main');
      content.querySelectorAll('.store-rack,.club-rail').forEach((rail, index) => { rail.scrollLeft = saved.rails[index] || 0; });
      main.scrollTop = saved.main; window.scrollTo(0, saved.page);
      const node = [...content.querySelectorAll('[data-media-key]')].filter((entry) => entry.dataset.mediaKey === saved.id)[saved.occurrence];
      if (!node) return;
      const delta = node.getBoundingClientRect().top - saved.offset;
      if (['auto', 'scroll'].includes(getComputedStyle(main).overflowY)) main.scrollTop += delta;
      else window.scrollTo(0, window.scrollY + delta);
      node.focus({ preventScroll: true });
    });
    railObserverCleanups.add(() => cancelAnimationFrame(frame));
  }

  function decorateDetails(card, item, group = null) {
    card.classList.add('store-case-back');
    const source = group || item;
    const body = card.querySelector('.detail-body');
    const edition = h('div', 'store-cover-edition');
    edition.append(h('span', '', 'MYFLIX VIDEO CLUB'), h('span', '', group ? 'THE BOX-SET COLLECTION' : 'THE FEATURE COLLECTION'));
    body.prepend(edition);
    const story = h('h3', 'store-story-label', 'THE STORY'); body.querySelector('.detail-text').before(story);
    const specs = h('div', 'store-technical-strip'); specs.setAttribute('aria-label', 'Media specifications');
    const media = group ? group.episodes[0] : item;
    const values = group ? getShowQualityTags(group) : item.qualityTags || [];
    const labels = [...values];
    if (group) {
      const seasons = new Set(group.episodes.map((episode) => episode.episode?.season)).size;
      labels.push(`${seasons} ${seasons === 1 ? 'season' : 'seasons'}`, `${group.episodes.length} ${group.episodes.length === 1 ? 'episode' : 'episodes'}`);
    }
    else if (item.runtime) labels.push(`${item.runtime} min`);
    if (media?.compatibility?.videoCodec) labels.push(media.compatibility.videoCodec.toUpperCase());
    if (media?.compatibility?.audioCodec) labels.push(media.compatibility.audioCodec.toUpperCase());
    if (group ? group.episodes.some((episode) => episode.subtitles?.length) : item.subtitles?.length) labels.push('CC / SUBTITLES');
    labels.forEach((label) => specs.append(h('span', '', label)));
    const imprint = h('div', 'store-cover-imprint');
    const barcode = h('span', 'store-cover-barcode'); barcode.setAttribute('aria-hidden', 'true');
    imprint.append(h('span', '', 'A GOOD NIGHT. ALWAYS IN STOCK.'), barcode, h('small', '', `MF / ${String(source.id).slice(-8).toUpperCase()}`));
    body.append(specs, imprint);
  }

  function renderCollection(parent, movies, shows) {
    const grid = h('div', 'store-catalog-grid account-favorites-grid');
    const entries = [...movies.map((item) => ThemeLayouts.describe(item)), ...shows.map((group) => ThemeLayouts.describe(null, group))];
    entries.forEach((entry, index) => grid.append(caseCard(entry, index, { progress: ThemeLayouts.progress })));
    parent.append(grid); catalogShelves(grid);
  }

  function decorateMembership(card) {
    const band = h('div', 'store-membership-band');
    band.append(h('strong', '', 'MYFLIX VIDEO CLUB'), h('span', '', currentUser ? 'MEMBERSHIP CARD' : 'WELCOME TO THE CLUB'));
    card.prepend(band);
    const imprint = h('div', 'store-membership-imprint');
    const barcode = h('span', 'store-cover-barcode'); barcode.setAttribute('aria-hidden', 'true');
    imprint.append(h('span', '', 'Good stories. Always on hand.'), barcode); card.append(imprint);
  }

  window.VideoStore = { render, cover, decoratePosterFrame, decorateDetails, rememberPosition, restorePosition, renderCollection, decorateMembership };
})();
