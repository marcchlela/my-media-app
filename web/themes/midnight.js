/* Midnight owns presentation only. Catalog, authentication and playback stay in app.js. */
(function () {
  const desktopQuery = matchMedia('(min-width: 1024px)');
  const fineQuery = matchMedia('(hover: hover) and (pointer: fine)');
  const h = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  let instance = null, visited = false, previousTheme = '', selectedId = '', round = 0;
  let chrome = null, skipNextArrival = false, disposing = false;
  const isMidnight = () => MyFlixThemes.current.id === 'midnight';
  const interactive = () => isMidnight() && desktopQuery.matches && fineQuery.matches && MyFlixThemes.driveInMode === 'interactive';

  function restoreChrome() {
    if (!chrome) return;
    chrome.navSlot.replaceWith(chrome.nav);
    chrome.searchSlot.replaceWith(chrome.search);
    chrome.toggle.remove(); chrome.panel.remove(); chrome = null;
    document.body.classList.remove('midnight-topnav','midnight-filters-open');
  }
  function syncChrome() {
    const theme = MyFlixThemes.current.id;
    if (theme !== previousTheme) { visited = false; selectedId = ''; round = 0; previousTheme = theme; }
    if (!isMidnight() || !desktopQuery.matches) { restoreChrome(); return; }
    if (chrome) return;
    const nav = document.getElementById('mobileNav');
    const search = document.getElementById('librarySearchControl');
    const navSlot = document.createComment('navigation home');
    const searchSlot = document.createComment('search home');
    nav.before(navSlot); search.before(searchSlot);
    const header = document.querySelector('.navbar');
    header.insertBefore(nav,document.querySelector('.nav-actions'));
    const panel = h('div','midnight-search-panel');
    panel.id = 'midnightSearchPanel';
    panel.append(search); header.append(panel);
    const toggle = h('button','lounge-top-action midnight-search-toggle');
    toggle.type='button'; toggle.setAttribute('aria-label','Search and filter library');
    toggle.setAttribute('aria-controls',panel.id); toggle.setAttribute('aria-expanded','false');
    toggle.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><span>Search</span>';
    toggle.addEventListener('click',() => {
      const open = document.body.classList.toggle('midnight-filters-open');
      toggle.setAttribute('aria-expanded',String(open));
      if (open) search.querySelector('input').focus();
    });
    panel.addEventListener('keydown',(event) => {
      if (event.key === 'Escape') { document.body.classList.remove('midnight-filters-open'); toggle.setAttribute('aria-expanded','false'); toggle.focus(); event.stopPropagation(); }
    });
    document.querySelector('.nav-actions').prepend(toggle);
    chrome={nav,search,navSlot,searchSlot,toggle,panel};
    document.body.classList.add('midnight-topnav');
  }

  function detachPlayer() {
    if (!instance?.playing) return false;
    const root = document.getElementById('playerView');
    root.classList.remove('drivein-player');
    document.getElementById('playerStage').style.removeProperty('transform');
    document.body.append(root);
    instance.playing=false;
    instance.host.classList.remove('drivein-playing');
    instance.host.dataset.state='browsing';
    instance.host.querySelector('.drivein-bays').inert=false;
    instance.host.inert=false;
    instance.screen.hidden=false;
    instance.screen.querySelector('button')?.focus({preventScroll:true});
    return true;
  }
  function unmount() {
    if (!instance) { document.body.classList.remove('midnight-scene-active'); return; }
    disposing=true;
    if (instance.playing) closePlayer();
    const old=instance; instance=null;
    old.dispose();
    document.body.classList.remove('midnight-scene-active');
    disposing=false;
  }
  function mount(container, entries, continues, helpers) {
    const host=h('section','midnight-drivein');
    host.setAttribute('aria-label','Your drive-in, viewed from the driver seat');
    host.dataset.state='loading';
    const sky=h('div','drivein-sky'); sky.setAttribute('aria-hidden','true');
    const fallback=h('img','drivein-fallback');
    fallback.src='/web/themes/assets/drive-in-seated.webp'; fallback.alt='';
    const screen=h('div','drivein-screen-surface');
    screen.style.transform=MidnightData.projectQuad([{x:container.clientWidth*.25,y:40},{x:container.clientWidth*.75,y:40},
      {x:container.clientWidth*.75,y:40+container.clientWidth*.5*9/16},{x:container.clientWidth*.25,y:40+container.clientWidth*.5*9/16}]);
    const overlay=h('div','drivein-bays');
    const tooltip=h('aside','drivein-car-preview');
    tooltip.id='driveinCarPreview'; tooltip.hidden=true; tooltip.setAttribute('role','tooltip');
    const status=h('p','drivein-load-status','Preparing your parking spot...'); status.setAttribute('role','status');
    const controls=h('div','drivein-scene-controls');
    const hint=h('span','drivein-hint','Hover a car to preview. Select it to change the screen.');
    const makeButton=(text,fn,className='ghost-btn') => {
      const button=h('button',className,text);button.type='button';button.addEventListener('click',fn);return button;
    };
    const skip=makeButton('Skip arrival',() => engine?.skip()); skip.hidden=true;
    const replay=makeButton('Replay arrival',() => startArrival());
    const recenter=makeButton('Recenter',() => engine?.recenter());
    const another=makeButton('Another selection',() => { round+=1; updateLot(); });
    controls.append(hint,another,recenter,replay,skip);
    host.append(sky,fallback,screen,overlay,tooltip,status,controls);
    container.append(host);
    document.body.classList.add('midnight-scene-active');
    let engine=null, dead=false, failed=false, currentGroups=[], buttons=[], labels=[], selected, lastFrame=null;
    let timeout, drag=null, ready=false;
    const listeners=new AbortController();
    const api={host,screen,playing:false,dispose() {
      dead=true;clearTimeout(timeout);listeners.abort();engine?.dispose();
    }};
    instance=api;
    function setSelected(entry) {
      selected=entry; selectedId=entry.id;
      const panel=helpers.preview(entry,'midnight-screen');
      screen.replaceChildren(panel);
      for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.mediaKey===selectedId));
      tooltip.hidden=true;
    }
    function hidePreview() { tooltip.hidden=true;engine?.highlight(null); }
    function previewCar(entry,index,button) {
      if (api.playing || host.dataset.state==='arriving') return;
      tooltip.replaceChildren(helpers.image(entry.poster,entry.title,'drivein-preview-poster'));
      const copy=h('div');
      copy.append(h('small','theme-eyebrow',currentGroups.find((group)=>group.bays.includes(index))?.label),h('h3','',entry.title),
        h('p','drivein-preview-meta',[entry.year,entry.duration,entry.subtitle].filter(Boolean).join(' / ')),h('p','drivein-preview-description',entry.overview));
      tooltip.append(copy);tooltip.hidden=false;
      const point=lastFrame?.bays[index] || {x:host.clientWidth*.5,y:host.clientHeight*.5};
      tooltip.style.left=`${Math.max(16,Math.min(host.clientWidth-330,point.x+30))}px`;
      tooltip.style.top=`${Math.max(16,Math.min(host.clientHeight-250,point.y-180))}px`;
      engine?.highlight(index);
      button.setAttribute('aria-describedby',tooltip.id);
    }
    function updateLot() {
      hidePreview();
      currentGroups=MidnightData.groups(entries,continues,round);
      overlay.replaceChildren();buttons=[];labels=[];
      currentGroups.forEach((group) => {
        const label=h('span','drivein-area-label',group.label);label.dataset.area=group.id;
        labels.push({node:label,bays:group.bays.slice(0,group.entries.length)});overlay.append(label);
        group.entries.forEach((entry,index) => {
          const bay=group.bays[index];
          const button=makeButton('',()=> { if (!api.playing && host.dataset.state!=='arriving') setSelected(entry); },'drivein-car-target');
          button.dataset.bay=String(bay);button.dataset.mediaKey=entry.id;
          button.setAttribute('aria-label',`${group.label}: ${entry.title}. Select for the outdoor screen.`);
          button.append(h('span','drivein-bay-number',String(bay+1).padStart(2,'0')));
          button.addEventListener('pointerenter',()=>previewCar(entry,bay,button));
          button.addEventListener('focus',()=>previewCar(entry,bay,button));
          button.addEventListener('pointerleave',hidePreview);button.addEventListener('blur',hidePreview);
          overlay.append(button);buttons.push(button);
        });
      });
      engine?.setBays(buttons.map((button)=>Number(button.dataset.bay)));
      if (!selected) setSelected(entries.find((entry)=>entry.id===selectedId) || currentGroups[0]?.entries[0] || entries[0]);
      if (lastFrame) frame(lastFrame);
    }
    function frame(data) {
      if (dead) return;
      lastFrame=data;
      const transform=MidnightData.projectQuad(data.screen);
      if (transform) {
        screen.style.transform=transform;
        if (api.playing) document.getElementById('playerStage').style.transform=transform;
        host.dataset.screenPoints=JSON.stringify(data.screen);
      }
      for (const button of buttons) {
        const point=data.bays[Number(button.dataset.bay)];
        button.style.left=`${point.x}px`;button.style.top=`${point.y}px`;
        button.style.width=`${point.width}px`;button.style.height=`${point.height+18}px`;
      }
      labels.forEach(({node,bays}) => {
        const points=bays.map((bay)=>data.bays[bay]);
        node.style.left=`${points.reduce((sum,p)=>sum+p.x,0)/points.length}px`;
        node.style.top=`${Math.min(host.clientHeight-114,Math.max(...points.map((p)=>p.y+p.height/2))+25)}px`;
      });
    }
    async function startArrival() {
      if (!engine || !ready || api.playing || dead) return;
      visited=true;hidePreview();overlay.inert=true;screen.inert=true;
      host.dataset.state='arriving';skip.hidden=false;replay.hidden=true;recenter.hidden=true;
      await engine.arrive();
      if (dead || failed) return;
      overlay.inert=false;screen.inert=false;skip.hidden=true;replay.hidden=false;recenter.hidden=false;
      host.dataset.state=api.playing?'playing':'browsing';
    }
    function failure() {
      if (dead || failed) return;
      failed=true;clearTimeout(timeout);engine?.dispose();engine=null;
      if (api.playing) detachPlayer();
      host.classList.add('drivein-simple');host.classList.remove('drivein-ready');
      status.textContent='Simplified drive-in. Interactive graphics are unavailable on this device.';
      replay.hidden=true;recenter.hidden=true;skip.hidden=true;overlay.hidden=true;
      screen.style.removeProperty('transform');host.dataset.state='simplified';
    }
    api.attachPlayer=(item) => {
      if (failed) return false;
      const entry=entries.find((candidate)=>candidate.raw?.id===item?.id || candidate.group?.episodes.some((episode)=>episode.id===item?.id));
      if (entry) setSelected(entry);
      engine?.skip();engine?.recenter();hidePreview();screen.hidden=true;
      api.playing=true;overlay.inert=true;host.classList.add('drivein-playing');host.dataset.state='playing';
      const root=document.getElementById('playerView');root.classList.add('drivein-player');host.append(root);
      const back=document.getElementById('backBtn');back.title='Browse the lot';
      if (lastFrame) frame(lastFrame);
      return true;
    };
    host.addEventListener('pointerdown',(event)=> {
      if (api.playing || host.dataset.state==='arriving' || event.button!==0 || event.target.closest('button,input,select,video')) return;
      drag={x:event.clientX,y:event.clientY,id:event.pointerId};host.setPointerCapture(event.pointerId);hidePreview();
    },{signal:listeners.signal});
    host.addEventListener('pointermove',(event)=> {
      if (!drag || api.playing) return;
      engine?.look(event.clientX-drag.x,event.clientY-drag.y);drag.x=event.clientX;drag.y=event.clientY;
    },{signal:listeners.signal});
    const release=()=> { drag=null; };
    host.addEventListener('pointerup',release,{signal:listeners.signal});
    host.addEventListener('pointercancel',release,{signal:listeners.signal});
    updateLot();
    timeout=setTimeout(failure,20000);
    import('/web/themes/midnight/drive-in.bundle.js').then(({createDriveIn}) => {
      if (dead || failed) return;
      engine=createDriveIn(host,{onFrame:frame,onError:failure,onReady() {
        if (dead || failed) return;
        ready=true;clearTimeout(timeout);host.classList.add('drivein-ready');
        status.textContent='';host.dataset.state=api.playing?'playing':'browsing';
        engine.setBays(buttons.map((button)=>Number(button.dataset.bay)));
        if (!visited && !skipNextArrival && !api.playing) startArrival();
        else { visited=true;skipNextArrival=false; }
      }});
      engine.setBays(buttons.map((button)=>Number(button.dataset.bay)));
    }).catch(failure);
    return host;
  }
  function attachPlayer(item) { return !!instance?.attachPlayer(item); }
  const refresh=()=> {
    if (!isMidnight()) return;
    if (instance?.playing) closePlayer();
    renderCurrentView();
  };
  desktopQuery.addEventListener('change',refresh);fineQuery.addEventListener('change',refresh);
  window.Midnight={interactive,syncChrome,unmount,mount,attachPlayer,detachPlayer,
    get mounted() {return !!instance;},get disposing(){return disposing;},
    get playing() {return !!instance?.playing;},
    skipArrival() {skipNextArrival=true;visited=true;},
  };
})();
