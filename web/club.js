const Club = (() => {
  let preferences = {};
  let shelves = [];
  let discovery = {};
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
    const before = {...preferences};
    Object.assign(preferences, patch);
    if (!currentUser) {
      localStorage.setItem('myflix:guest-spoilers', preferences.spoilers ? '1' : '0');
      return;
    }
    const ownerId = currentUser.id;
    writes = writes.then(() => apiRequest('/api/account/preferences', { method: 'PATCH', body: { patch, ownerId } }))
      .catch(() => {
        if (ownerId !== currentUser?.id) return;
        for (const key of Object.keys(patch)) if (preferences[key] === patch[key]) preferences[key] = before[key];
        const notice = el('div', 'club-notice', 'Preference not synced. Check your connection and try again.');
        notice.setAttribute('role', 'alert');
        document.body.append(notice);
        setTimeout(() => notice.remove(), 5000);
      });
    return writes;
  }
  async function loadCollections() {
    const [groups, signals] = await Promise.all([
      apiRequest('/api/collections').catch(()=>null),
      apiRequest('/api/discovery').catch(()=>null),
    ]);
    shelves = groups?.collections || [];
    discovery = signals || {};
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
      const parts = entry.group?.episodes || [entry.raw];
      entry.lastWatch = Math.max(...parts.map(item=>item.watchProgress?.updatedAt || 0));
      entry.finished = parts.some(item=>getWatchPercent(item)>=100);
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
  function rank(entries, sourceId) {
    return Recommendations.select(entries,shelves,discovery,ratings,sourceId).map(({entry,reason})=>{
      const card=tile(entry);
      card.append(el('small','club-reason',reason));
      return card;
    });
  }
  function related(source) {
    rail('You might also like', rank(catalog(),source.id));
  }
  function findCollection(id) {
    return shelves.find(group => String(group.id) === String(id));
  }
  function renderCollection(group) {
    statusText.textContent = '';
    const films = new Map(catalog().filter(entry => entry.raw).map(entry => [entry.key, entry]));
    const titles = group.movies.map(id => films.get(id)).filter(Boolean);
    const hero = el('header', 'collection-hero');
    const backdrop = el('img', 'collection-backdrop');
    backdrop.alt = '';
    const fallback = titles.find(entry => entry.backdrop)?.backdrop;
    backdrop.hidden = !fallback;
    if (fallback) backdrop.src = fallback;
    backdrop.onerror = () => { backdrop.hidden = true; };
    const logo = el('img', 'collection-logo');
    logo.alt = ''; logo.hidden = true;
    logo.onerror = () => { logo.hidden = true; };
    hero.append(backdrop, logo, el('small', '', 'Collection / ' + titles.length + (titles.length === 1 ? ' movie' : ' movies')),
      el('h1', '', group.name));
    content.replaceChildren(renderDetailHeader(group.name, closeDetails).actions, hero);
    if (group.hasArt) {
      apiRequest('/api/collections/' + group.id + '/art').then(art => {
        if (!hero.isConnected) return;
        if (art.banner) { backdrop.src = art.banner; backdrop.hidden = false; }
        if (art.logo) { logo.src = art.logo; logo.hidden = false; }
      }).catch(() => {}); // The library backdrop stays visible if custom artwork is unavailable.
    }
    if (!titles.length) content.append(el('p', '', 'No movies are available in this collection right now.'));
    else if (MyFlixThemes.current.id === 'video-store') VideoStore.renderCollection(content, titles.map(entry => entry.raw), []);
    else {
      const grid = el('div', 'club-grid');
      for (const entry of titles) grid.append(tile(entry));
      content.append(grid);
    }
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
      card.dataset.mediaKey = 'collection:' + group.id;
      const art = el('span', 'club-covers');
      for (const entry of titles.slice(0, 3)) {
        if (MyFlixThemes.current.id === 'video-store') {
          art.append(VideoStore.cover(entry));
          continue;
        }
        const img = el('img', '');
        img.alt = ''; img.loading = 'lazy';
        if (entry.poster) img.src = entry.poster;
        art.append(img);
      }
      card.append(art, el('strong', '', group.name), el('small', '', titles.length + (titles.length === 1 ? ' movie' : ' movies')));
      card.onclick = () => {
        if (MyFlixThemes.current.id === 'video-store') VideoStore.rememberPosition(card);
        openCollection(group);
      };
      cards.push(card);
    }
    rail('Collections', cards);
    if (!personal) return;
    rail('Picked for you', rank(entries));
  }
  const labels = { continue:'Continue Watching',movies:'Movies',shows:'TV Shows',collections:'Collections',personal:'Picked for you' };
  function orderPanel(page) {
    const section=el('section','club-requests club-order');
    const list=el('ol','');
    const reset=el('button','ghost-btn','Reset order');
    const status=el('small','');
    status.setAttribute('role','status');
    function draw() {
      const order=preferences.homeOrder || Object.keys(labels);
      list.replaceChildren();
      order.forEach((key,i)=>{
        const line=el('li','');
        line.append(el('span','',labels[key]));
        list.append(line);
      });
      Reorder.bind(list,'li',(_,i)=>labels[order[i]],(from,to)=>{
        const next=order.slice();
        next.splice(to,0,...next.splice(from,1));
        return commit(next);
      });
    }
    async function commit(order) {
      section.inert=true;
      status.textContent='Saving...';
      await save({homeOrder:order});
      status.textContent=preferences.homeOrder===order?'Saved':'Order not saved';
      section.inert=false;
      draw();
    }
    reset.onclick=()=>commit(Object.keys(labels));
    draw();
    section.append(el('h3','','Lobby order'),el('p','','Drag the handles to arrange your shelves. You can also use the arrow keys.'),list,reset,status);
    page.append(section);
  }
  function arrangeHome() {
    if (!currentUser) return;
    if (preferences.homeOrder) {
      for (const parent of [content,...content.querySelectorAll('.theme-library-items')]) {
        const sections=[...parent.children].filter(node=>node.dataset.homeSection);
        if (!sections.length) continue;
        const marker=sections.at(-1).nextSibling;
        const order=preferences.homeOrder;
        sections.sort((a,b)=>order.indexOf(a.dataset.homeSection)-order.indexOf(b.dataset.homeSection));
        for (const section of sections) parent.insertBefore(section,marker);
      }
    }
    Recap.mount(content,currentUser);
  }
  async function thumbnail(file) {
    if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>8*1024*1024) {
      throw new Error('Use a JPEG, PNG or WebP up to 8 MB.');
    }
    const image=await createImageBitmap(file);
    try {
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=192;
      const size=Math.min(image.width,image.height);
      canvas.getContext('2d').drawImage(image,(image.width-size)/2,(image.height-size)/2,size,size,0,0,192,192);
      for (const quality of [0.88,0.7,0.5]) {
        const data=canvas.toDataURL('image/jpeg',quality);
        if (data.length<=48000) return data;
      }
      throw new Error('Could not resize that photo.');
    } finally { image.close(); }
  }
  function profilePicture() {
    const button=el('button','club-portrait');
    button.setAttribute('aria-label','Change profile picture');
    const icon=el('span','',getUserDisplayName().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase());
    const photo=el('img','');
    photo.alt='';
    photo.onerror=()=>{photo.hidden=true;};
    const src=value=>value.startsWith('/')?'https://image.tmdb.org/t/p/w185'+value:value;
    function draw() {
      photo.hidden=!preferences.avatar;
      if (preferences.avatar) photo.src=src(preferences.avatar);
    }
    button.append(icon,photo,el('small','','Edit'));
    draw();
    button.onclick=async()=>{
      const {pane,grid}=dialog('Profile picture');
      const tools=el('div','club-tools');
      const upload=el('button','solid-btn','Upload photo');
      const file=el('input','');
      file.type='file'; file.accept='image/jpeg,image/png,image/webp'; file.hidden=true;
      const search=el('input','club-search');
      search.type='search'; search.placeholder='Character, actor or title'; search.setAttribute('aria-label',search.placeholder);
      const note=el('p','','Loading TMDB cast portraits...');
      note.setAttribute('role','status');
      tools.append(upload,file);
      if (preferences.avatar) {
        const remove=el('button','ghost-btn','Remove picture');
        remove.onclick=()=>choose(null);
        tools.append(remove);
      }
      tools.append(search);
      grid.before(tools,note);
      const owner=currentUser.id;
      async function choose(value) {
        if (owner!==currentUser?.id || !pane.open) return;
        grid.inert=tools.inert=true;
        note.textContent='Saving...';
        await save({avatar:value});
        grid.inert=tools.inert=false;
        if (preferences.avatar===value) { draw(); pane.close(); }
        else note.textContent='Unable to save. Please try again.';
      }
      upload.onclick=()=>file.click();
      file.onchange=async()=>{
        try { await choose(await thumbnail(file.files[0])); }
        catch(error) { note.textContent=error.message; }
      };
      try {
        const {portraits=[]}=await apiRequest('/api/account/portraits');
        search.oninput=()=>{
          const matches=portraits.filter(p=>normalize([p.character,p.name,p.title].join(' ')).includes(normalize(search.value)));
          grid.replaceChildren();
          note.textContent=!portraits.length?'No cast portraits yet. You can still upload a photo.':
            !matches.length?'No matching portraits.':'TMDB cast portraits / '+matches.length+' matches';
          let count=0;
          const more=el('button','ghost-btn','Show more');
          const append=()=>{
            more.remove();
            for (const person of matches.slice(count,count+48)) {
              const pick=el('button','club-tile club-character');
              const img=el('img','');
              img.loading='lazy'; img.alt=''; img.src=src(person.photo);
              img.onerror=()=>pick.remove();
              pick.append(img,el('strong','',person.character||person.name),el('small','',[person.name,person.title].join(' / ')));
              pick.onclick=()=>choose(person.photo);
              grid.append(pick);
              count++;
            }
            if (count<matches.length) grid.append(more);
          };
          more.onclick=append;
          append();
        };
        search.oninput();
      } catch { note.textContent='Could not load cast portraits. You can still upload a photo.'; }
    };
    return button;
  }
  function account(page, card) {
    const entries = catalog();
    const banner = el('div', 'club-banner');
    const image = el('img', 'club-profile-art');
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
    banner.append(profilePicture(), change);
    if (!entries.length) change.hidden=true;
    card.classList.add('club-profile');
    const band = card.querySelector('.store-membership-band');
    if (band) band.after(image, banner);
    else card.prepend(image, banner);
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
  return { useAccount, save, loadCollections, findCollection, renderCollection, home, related, account, rating, rememberSearch, orderPanel, arrangeHome,
    spoilers: () => !!preferences.spoilers, personalized: () => preferences.personalized !== false };
})();
