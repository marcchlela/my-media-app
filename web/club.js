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
  let ratings = new Map();
  function useAccount(saved, scores) {
    ratings = new Map((scores || []).map(row => [row.title_id,row.rating]));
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
    activity(page, entries);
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
  const activityApi = '/api/account/activity';
  function rememberSearch(query) {
    if (!currentUser || query.length > 120 || preferences.searchHistory === false) return;
    apiRequest(activityApi + '/searches', { method:'POST',body:{query,ownerId:currentUser.id} }).catch(() => {});
  }
  function rating(parent,id,kind) {
    if (!currentUser || !id) return;
    const ownerId = currentUser.id;
    const label = el('label','club-rating','Your rating');
    const input = el('select','');
    input.add(new Option('Not rated','0'));
    for (let n=10; n>0; n--) input.add(new Option(n + ' / 10',String(n)));
    input.value = String(ratings.get(id) || 0);
    const status = el('small','');
    status.setAttribute('role','status');
    input.onchange = async () => {
      const value = Number(input.value);
      input.disabled = true;
      try {
        await apiRequest(activityApi+'/rating',{method:'PUT',body:{ownerId,id,kind,rating:value}});
        if (currentUser?.id !== ownerId) return;
        if (value) ratings.set(id,value); else ratings.delete(id);
        status.textContent = value ? 'Saved' : 'Removed';
      } catch {
        input.value = String(ratings.get(id) || 0);
        status.textContent = 'Could not save. Try again.';
      } finally { input.disabled = false; }
    };
    label.append(input,status);
    parent.append(label);
  }
  function activity(page, entries) {
    const ownerId = currentUser.id;
    const panel = el('details','club-requests club-activity');
    const tabs = el('div','club-tabs');
    const list = el('div','club-request-list');
    const notice = el('small','');
    notice.setAttribute('role','status');
    panel.append(el('summary','','My activity & devices'), tabs, notice, list);
    page.append(panel);
    let active = 'History', offset = 0, generation = 0;
    const time = ms => new Date(ms).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
    const range = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
    const duration = seconds => {
      const n = Math.floor(seconds);
      return Math.floor(n/60) + 'm ' + n%60 + 's';
    };
    function button(text,click) {
      const node = el('button','ghost-btn',text);
      node.type='button'; node.onclick=click;
      return node;
    }
    function row(title,description,action) {
      const item = el('div','club-request'), copy = el('div','');
      copy.append(el('strong','',title),el('small','',description));
      item.append(copy);
      if (action) item.append(action);
      list.append(item);
    }
    function remove(path,data,question,text='Remove') {
      return button(text, async event => {
        if (!confirm(question)) return;
        const btn = event.currentTarget;
        btn.disabled=true;
        try {
          await apiRequest(activityApi+'/'+path,{method:'DELETE',body:{ownerId,...data}});
          if (currentUser?.id !== ownerId) return;
          if (path==='history') {
            if (!await loadLibrary()) return;
            const next = document.querySelector('.club-activity');
            if (next) next.open=true;
          } else await refresh();
        } catch { notice.textContent='Could not update your account. Try again.'; }
        finally { btn.disabled=false; }
      });
    }
    async function refresh() {
      const current = ++generation;
      for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.textContent===active));
      list.replaceChildren();
      notice.textContent='Loading...';
      try {
        const data = await apiRequest(activityApi+'?offset='+offset);
        if (current!==generation || currentUser?.id!==ownerId || !panel.isConnected) return;
        notice.textContent='';
        if (active==='History') {
          for (const play of data.history) {
            const name = play.show_title ? play.show_title+' / S'+play.season_number+' E'+play.episode_number : play.title;
            const title = play.archived ? name+' (removed from library)' : name;
            const when = range.formatRange ? range.formatRange(play.started_at,play.ended_at) : time(play.started_at)+' to '+time(play.ended_at);
            row(title,when+' · '+duration(play.watched_seconds)+' watched',
              remove('history',{playbackId:play.playback_id},'Remove this viewing session and update your resume point?'));
          }
          if (!data.history.length) notice.textContent='No dated sessions yet. Earlier totals may still appear in your statistics.';
          const tools = el('div','club-tabs');
          if (offset) tools.append(button('Newer',()=>{offset-=20;refresh();}));
          if (data.more) tools.append(button('Older',()=>{offset+=20;refresh();}));
          tools.append(remove('history',{all:true},'Clear all viewing sessions, watched totals and resume points on this account? This cannot be undone.','Clear history'));
          list.append(tools);
        } else if (active==='Searches') {
          const label=el('label','club-rating','Save recent searches');
          const toggle=el('input','');
          toggle.type='checkbox'; toggle.checked=preferences.searchHistory!==false;
          toggle.onchange=()=>save({searchHistory:toggle.checked});
          label.append(toggle); list.append(label);
          for (const {query} of data.searches) {
            const link = button(query,()=>{searchInput.value=query;submitLibrarySearch();});
            const line=el('div','club-request');
            line.append(link,remove('searches',{query},'Remove this search?'));
            list.append(line);
          }
          if (data.searches.length) list.append(remove('searches',{all:true},'Clear your recent searches?','Clear searches'));
          else notice.textContent='No recent searches.';
        } else if (active==='Ratings') {
          for (const score of data.ratings) {
            const match=entries.find(entry=>entry.key===score.title_id);
            if (match) row(match.title,score.rating+' / 10',button('View',match.open));
          }
          if (!list.children.length) notice.textContent='Rate a movie or show on its details page.';
        } else {
          for (const device of data.devices) row(device.device+(device.current?' (this device)':''),'Last active: '+time(device.last_seen_at));
          if (data.devices.length>1) list.append(remove('devices',{},'Sign out all other devices?','Sign out other devices'));
        }
      } catch { if (current===generation) notice.textContent='Could not load activity. Reopen to retry.'; }
    }
    for (const name of ['History','Searches','Ratings','Devices']) {
      tabs.append(button(name,()=>{active=name;offset=0;refresh();}));
    }
    panel.ontoggle=()=>{if(panel.open) refresh();};
  }
  return { useAccount, save, loadCollections, home, related, account, rating, rememberSearch, spoilers: () => !!preferences.spoilers, personalized: () => preferences.personalized !== false };
})();
