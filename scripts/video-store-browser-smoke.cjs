const assert=require('node:assert/strict');
const path=require('node:path');
const {server,library,creditsFixture,portraitFixture}=require('./theme-browser-smoke.cjs');
const {chromium}=require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output=path.resolve(__dirname,'../.data/theme-previews');

(async()=>{
  await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  let page;
  const errors=[],requests=[];
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    await context.addInitScript(()=>{
      localStorage.setItem('myflix:appearance:guest','video-store');
      localStorage.setItem('myflix:appearance:user:1','video-store');
      localStorage.setItem('myflix:appearance:active-owner','user:1');
    });
    page=await context.newPage();
    const video=await require('./preview-video.cjs')(page,path.join(output,'store-preview.webm'));
    let catalog=library,user={id:1,firstName:'Alex',lastName:'Viewer',isAdmin:false};
    page.on('pageerror',(error)=>errors.push(error.message));
    page.on('request',(request)=>requests.push(new URL(request.url()).pathname));
    await page.route('**/api/**',async(route)=>{
      const pathname=new URL(route.request().url()).pathname;
      let payload={ok:true};
      if(pathname==='/api/account/me')payload={authenticated:!!user,user,allowSignup:true};
      else if(pathname==='/api/library')payload=catalog;
      else if(pathname==='/api/account/stats')payload.stats={watchedHours:42,moviesWatched:8,episodesWatched:12,showsStarted:3};
      else if(pathname==='/api/account/logout')user=null;
      else if(pathname==='/api/account/favorite'){
        const body=route.request().postDataJSON();
        catalog.filter((item)=>body.mediaId===item.id||body.showId===item.showId).forEach((item)=>{item.isFavorite=route.request().method()==='POST';});
      }
      else if(pathname.endsWith('/stream')){await require('./preview-video.cjs').fulfill(route,video);return;}
      else if(pathname.endsWith('/playback-options'))payload={directPlay:true,hlsAvailable:false,qualities:[]};
      else if(pathname.endsWith('/credits'))payload=creditsFixture;
      else if(pathname.includes('/tmdb/'))payload={details:{title:'The Quiet Coast',name:'The Observatory',overview:library[0].overview,vote_average:7.6,runtime:108},credits:creditsFixture,results:[]};
      await route.fulfill({json:payload});
    });
    await page.route('https://image.tmdb.org/**',(route)=>route.fulfill({contentType:'image/svg+xml',body:portraitFixture}));
    await page.goto(`${base}/desktop`);
    await page.waitForSelector('.store-window');await page.evaluate(()=>document.fonts.ready);
    const asset=await page.evaluate(async()=>{
      const image=new Image();image.src='/web/themes/assets/blu-ray-case.png';await image.decode();
      const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
      return{width:image.width,height:image.height,centerAlpha:ctx.getImageData(600,500,1,1).data[3],headerAlpha:ctx.getImageData(600,50,1,1).data[3],font:getComputedStyle(document.querySelector('.store-window-copy h2')).fontFamily};
    });
    assert.deepEqual([asset.width,asset.height,asset.centerAlpha,asset.headerAlpha],[1166,1500,0,255]);
    assert.ok(asset.font.includes('MyFlix Store Sign'));
    assert.equal(requests.some((url)=>url.endsWith('.glb')||url.endsWith('drive-in.bundle.js')),false);
    for(const [width,height]of[[1280,900],[1440,1000],[1918,1080],[768,1000],[390,850],[360,850]]){
      await page.setViewportSize({width,height});await page.waitForTimeout(120);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`No page overflow at ${width}`);
      const visible=await page.locator('.store-window-pick .store-case').first().evaluate((frame)=>{
        const shell=frame.querySelector('.store-case-shell'),poster=frame.querySelector('.store-case-poster'),opening=frame.querySelector('.store-case-window');
        return{ratio:frame.clientWidth/frame.clientHeight,openingRatio:opening.clientWidth/opening.clientHeight,fit:getComputedStyle(poster).objectFit,loaded:shell.naturalWidth>0,posterRatio:poster.naturalWidth/poster.naturalHeight};
      });
      assert.ok(Math.abs(visible.ratio-896/1473)<.02,'Sleeves narrow to portrait proportions');
      assert.ok(Math.abs(visible.openingRatio-2/3)<.02,'Standard posters fill the complete opening without side padding');
      assert.ok(Math.abs(visible.openingRatio-visible.posterRatio)<.02,'Artwork fits the opening without cropping or stretching');
      assert.equal(visible.fit,'contain');assert.equal(visible.loaded,true);
      assert.equal(await page.locator('.store-case-wash').count(),0,'No blurred filler artwork');
      const shelves=await page.locator('.store-rack-stage').evaluateAll((stages)=>stages.map((stage)=>{
        const board=stage.querySelector('.store-shelf-board'),frame=stage.querySelector('.store-case'),label=stage.querySelector('.store-card-information');
        const b=board.getBoundingClientRect(),c=frame.getBoundingClientRect(),l=label.getBoundingClientRect();
        return{alignment:Math.abs(b.y-c.bottom),labelClearance:l.y-b.bottom,thickness:b.height,depth:parseFloat(getComputedStyle(board,'::before').height),supports:board.children.length,decorative:board.getAttribute('aria-hidden')};
      }));
      for(const shelf of shelves){
        assert.ok(shelf.alignment<1,'Cases stand on the shelf rather than float above it');
        assert.ok(shelf.labelClearance>=14,'Labels clear the thick front edge');
        assert.ok(shelf.thickness>=18&&shelf.depth>=10,'Shelf has a front face and top plane');
        assert.equal(shelf.supports,2);assert.equal(shelf.decorative,'true');
      }
      if(width<=700){
        const nav=await page.locator('#mobileNav').boundingBox();assert.ok(nav.y+nav.height<=height+1);
        for(const button of await page.locator('#mobileNav .nav-btn').all()){
          assert.equal(await button.evaluate((node)=>{const css=getComputedStyle(node);return css.color===getComputedStyle(node.parentElement).backgroundColor;}),false);
        }
        assert.equal(await page.locator('.store-shop-section .home-rail-btn:visible').count(),0,'Phones use swiping rather than rail arrows');
      }
      await page.screenshot({path:path.join(output,`video-store-home-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:1000});
    const rack=page.locator('.store-rack').first(),card=rack.locator('.store-media-card').first();
    await card.scrollIntoViewIfNeeded();
    const board=rack.locator('..').locator(':scope > .store-shelf-board');
    const boardBefore=await board.boundingBox();
    await rack.evaluate((node)=>{node.scrollLeft=120;});
    assert.deepEqual(await board.boundingBox(),boardBefore,'Shelf stays fixed while cases scroll');
    await rack.evaluate((node)=>{node.scrollLeft=0;});
    await rack.locator('..').screenshot({path:path.join(output,'video-store-shelf-detail.png')});
    const boardAtRest=await board.evaluate((node)=>({top:node.offsetTop,left:node.offsetLeft,width:node.offsetWidth}));
    const before=await card.locator('.store-card-information').boundingBox();
    await card.hover();await page.waitForTimeout(220);
    const after=await card.locator('.store-card-information').boundingBox();
    assert.ok(Math.abs(before.y-after.y)<1,'Hover lifts only the case, not its shelf label');
    assert.notEqual(await card.locator('.store-case').evaluate((node)=>getComputedStyle(node).transform),'none');
    assert.deepEqual(await board.evaluate((node)=>({top:node.offsetTop,left:node.offsetLeft,width:node.offsetWidth})),boardAtRest,'Shelf does not move on case hover');
    await rack.locator('..').screenshot({path:path.join(output,'video-store-shelf-hover.png')});
    await page.mouse.move(0,0);await page.waitForTimeout(220);
    await page.locator('.nav-btn[data-view="home"]').click();
    const picks=await page.locator('.store-window-pick').count();
    for(let index=0;index<picks;index+=1){
      const pick=page.locator('.store-window-pick').nth(index),key=await pick.getAttribute('data-media-key');
      await pick.click();await page.waitForSelector('.detail-card');
      const data=await page.evaluate(()=>detailState.type==='show'?`show:${detailState.group.id}`:`movie:${detailState.item.id}`);
      assert.equal(data,key,'Each display-window case opens its own media');
      assert.equal(await page.locator('.detail-poster-frame .store-case-shell').count(),1);
      await page.locator('.detail-back-btn').click();await page.waitForSelector('.store-window');
    }
    assert.equal(await page.locator('#catalogFilters').isVisible(),false,'Lobby has no filters');
    assert.equal(await page.locator('.navbar .mobile-select').count(),0,'Filters no longer live in the navbar');
    await page.getByRole('button',{name:'See All Movies',exact:true}).click();await page.waitForSelector('.store-catalog-grid');
    assert.equal(await page.locator('.store-media-card').count(),24,'Movie aisle initially creates only one batch of cases');
    assert.equal(await page.locator('.store-more-count').innerText(),'Showing 24 of 100 movies');
    await page.setViewportSize({width:1600,height:1000});await page.waitForTimeout(150);
    const columns=await page.locator('.store-catalog-grid').evaluate((node)=>Number(node.style.getPropertyValue('--store-columns')));
    assert.notEqual(24%columns,0,'Exercise appending into a partially filled shelf row');
    const originalRow=await page.locator('.store-catalog-row').last().elementHandle();
    const originalCase=await page.locator('.store-media-card').first().elementHandle();
    const more=page.getByRole('button',{name:'Load more movies',exact:true});
    await more.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(output,'video-store-load-more-desktop.png')});
    await more.focus();
    const scrollBefore=await page.evaluate(()=>({main:document.querySelector('.main').scrollTop,page:scrollY}));
    await more.press('Enter');
    assert.equal(await page.locator('.store-media-card').count(),48,'Keyboard activation appends exactly one batch');
    assert.deepEqual(await page.evaluate(()=>({main:document.querySelector('.main').scrollTop,page:scrollY})),scrollBefore,'Loading more preserves scroll position');
    assert.equal(await originalCase.evaluate((node)=>node===document.querySelector('.store-media-card')),true,'Existing case/image nodes are not recreated');
    assert.equal(await originalRow.evaluate((node)=>node.isConnected&&node.querySelectorAll('.store-media-card').length===Number(document.querySelector('.store-catalog-grid').style.getPropertyValue('--store-columns'))),true,'The existing partial row fills before another shelf is added');
    await page.locator('.store-media-card').nth(40).click();await page.waitForSelector('.detail-card');
    await page.locator('.detail-back-btn').click();await page.waitForSelector('.store-catalog-grid');
    assert.equal(await page.locator('.store-media-card').count(),48,'Returning from details remembers loaded batches');
    for(const expected of [72,96,100]){
      await more.click();assert.equal(await page.locator('.store-media-card').count(),expected);
    }
    assert.equal(await more.count(),0,'Load more disappears at the end of the catalog');
    assert.equal(await page.locator('.store-more-count').innerText(),'Showing 100 of 100 movies');
    const allKeys=await page.locator('.store-media-card').evaluateAll((nodes)=>nodes.map((node)=>node.dataset.mediaKey));
    assert.equal(new Set(allKeys).size,100,'No duplicated or omitted titles across batches');
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('#mobileGenreFilter').selectOption('Drama');
    await page.waitForFunction(()=>selectedGenreFilter==='Drama'&&document.querySelector('.store-more-count')?.textContent==='Showing 24 of 50 movies');
    assert.equal(await page.locator('.store-media-card').count(),24,'Changing a genre resets to one filtered batch');
    assert.equal(await page.locator('.store-media-card').first().getAttribute('data-media-key'),'movie:media_1');
    await page.locator('#mobileGenreFilter').selectOption('all');
    await page.waitForFunction(()=>document.querySelector('.store-more-count')?.textContent==='Showing 24 of 100 movies');
    await more.click();assert.equal(await page.locator('.store-media-card').count(),48);
    await page.locator('#mobileSortFilter').selectOption('release_desc');
    await page.waitForFunction(()=>document.querySelectorAll('.store-media-card').length===24&&document.querySelector('.store-media-card')?.dataset.mediaKey==='movie:media_24');
    assert.equal(await page.locator('.store-media-card').first().getAttribute('data-media-key'),'movie:media_24','Sorting considers titles beyond the initially rendered batch');
    await page.locator('#mobileSortFilter').selectOption('default');
    await page.waitForFunction(()=>document.querySelector('.store-media-card')?.dataset.mediaKey==='movie:media_0');
    await page.mouse.move(0,0);await page.waitForTimeout(220);
    for(const width of [1440,768,390,360]){
      await page.setViewportSize({width,height:1000});
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`No catalog overflow at ${width}`);
      const geometry=await page.locator('.store-catalog-row').evaluateAll((rows)=>rows.map((row)=>{
        const b=row.querySelector('.store-shelf-board').getBoundingClientRect();
        return [...row.querySelectorAll('.store-case')].every((frame)=>Math.abs(frame.getBoundingClientRect().bottom-b.y)<1);
      }));
      assert.ok(geometry.length>1&&geometry.every(Boolean),'Every catalog row has its own aligned physical shelf');
      const positions=await page.locator('.store-catalog-grid .store-media-card').evaluateAll((nodes)=>nodes.slice(0,12).map((node)=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};}));
      for(let i=0;i<positions.length;i+=1)for(let j=i+1;j<positions.length;j+=1){
        const a=positions[i],b=positions[j];
        assert.ok(a.x+a.width<=b.x+1||b.x+b.width<=a.x+1||a.y+a.height<=b.y+1||b.y+b.height<=a.y+1,`Cases must not overlap in the catalog at ${width}`);
      }
      await page.screenshot({path:path.join(output,`video-store-movie-aisle-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:1000});await page.locator('.store-media-card').first().click();await page.waitForSelector('.detail-card');
    await page.locator('.details-person-portrait').first().waitFor();
    for(const width of [1440,390]){
      await page.setViewportSize({width,height:1000});
      if(width===390)await page.locator('.mobile-details-disclosure').evaluate((node)=>{node.open=true;});
      const portraits=await page.locator('.details-person-portrait').evaluateAll((nodes)=>nodes.map((node)=>{const r=node.getBoundingClientRect();return{width:r.width,height:r.height};}));
      assert.ok(portraits.length>=9&&portraits.every((r)=>r.width===38&&r.height===48),'Large source portraits remain small for cast and directors');
      if(width===390)await page.locator('.details-people-group').first().evaluate((node)=>node.scrollIntoView({block:'start'}));
      await page.screenshot({path:path.join(output,`video-store-portraits-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('.favorite-toggle').click();
    await page.waitForFunction(()=>{const button=document.querySelector('.favorite-toggle.active');return button&&getComputedStyle(button).backgroundColor==='rgb(169, 47, 59)';});
    await page.locator('.nav-btn[data-view="account"]').click();
    await page.locator('.account-favorites-grid .store-case').first().waitFor();
    assert.ok(await page.locator('.account-favorites-grid .store-case').count()>0,'Favorites retain the case presentation');
    await page.locator('.nav-btn[data-view="movies"]').click();await page.locator('.store-media-card').first().click();
    await page.locator('.details-play-primary').click();await page.waitForFunction(()=>document.getElementById('player').readyState>=2&&document.getElementById('player').currentTime>0);
    assert.equal(await page.locator('#playerView.drivein-player').count(),0);
    await page.locator('#backBtn').click();
    await page.locator('.nav-btn[data-view="shows"]').click();await page.waitForSelector('.store-catalog-row');
    assert.equal(await page.locator('.store-media-card').count(),10);
    assert.equal(await page.getByRole('button',{name:'Load more TV shows'}).count(),0,'Small libraries need no Load more button');
    await page.screenshot({path:path.join(output,'video-store-tv-aisle-1440.png')});
    await page.setViewportSize({width:390,height:1000});await page.waitForTimeout(150);
    await page.screenshot({path:path.join(output,'video-store-tv-aisle-390.png')});
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('.nav-btn[data-view="home"]').click();
    const search=page.locator('#searchInput');
    await search.fill('quiet');await page.waitForSelector('.library-search-option');
    assert.equal(await page.locator('body').getAttribute('data-view'),'home','Typing must not navigate or filter Lobby');
    assert.equal(await page.locator('.store-window').count(),1);
    await page.screenshot({path:path.join(output,'video-store-search-suggestions.png')});
    await search.press('Escape');assert.equal(await search.getAttribute('aria-expanded'),'false');
    await search.press('ArrowDown');
    const suggested=await page.locator('.library-search-option[aria-selected="true"] strong').innerText();
    await search.press('Enter');await page.waitForSelector('.detail-card');
    assert.equal(await page.locator('.detail-title').innerText(),suggested,'Keyboard suggestions open the selected title');
    await page.locator('.detail-back-btn').click();
    await search.fill('Observatory');await page.waitForSelector('.library-search-option');
    assert.equal(await page.locator('.library-search-option').count(),6,'Show episodes are grouped and suggestions are bounded');
    await search.press('Enter');await page.waitForFunction(()=>currentView==='search');
    assert.equal(new URL(page.url()).searchParams.get('q'),'Observatory');
    assert.equal(await page.locator('.store-media-card').count(),20,'Search returns ten movies and ten grouped shows, not individual episodes');
    assert.equal(await page.locator('.store-media-card[data-media-key^="show:"]').count(),10);
    assert.equal(await page.locator('#catalogFilters').isVisible(),true);
    await search.fill('quiet');await page.waitForSelector('.library-search-option');
    assert.equal(await page.locator('.store-media-card').count(),20,'Draft searches do not change committed results');
    await search.press('Escape');assert.equal(await search.inputValue(),'quiet','Dismissing suggestions preserves the typed query');
    await search.fill('Observatory');await search.press('Escape');
    await page.locator('#mobileSortFilter').selectOption('release_desc');
    await page.waitForFunction(()=>document.querySelector('.store-media-card')?.dataset.mediaKey==='movie:media_24');
    const ordered=await page.locator('.store-media-card').evaluateAll((nodes)=>{
      const releases=new Map([...getMovieItems().map((item)=>[`movie:${item.id}`,Date.parse(item.releaseDate)]),...getShowGroups().map((group)=>[`show:${group.id}`,Date.parse(group.releaseDate)])]);
      return nodes.map((node)=>releases.get(node.dataset.mediaKey));
    });
    assert.ok(ordered.every((value,index)=>index===0||value<=ordered[index-1]),'Search sorting orders movies and shows together');
    await page.locator('#mobileSortFilter').selectOption('default');
    await page.waitForFunction(()=>document.querySelector('.store-media-card')?.dataset.mediaKey==='movie:media_4');
    await page.screenshot({path:path.join(output,'video-store-search-results-1440.png')});
    await page.reload();await page.waitForSelector('.store-catalog-row');
    assert.equal(await page.locator('#searchInput').inputValue(),'Observatory','Submitted query survives refresh');
    await page.goBack();await page.waitForFunction(()=>currentView==='home');
    await page.goForward();await page.waitForFunction(()=>currentView==='search');
    await page.locator('.store-media-card').first().click();await page.waitForSelector('.detail-card');
    await page.locator('.detail-back-btn').click();await page.waitForFunction(()=>currentView==='search'&&!detailState);
    await page.setViewportSize({width:360,height:850});await page.waitForTimeout(150);
    await page.screenshot({path:path.join(output,'video-store-search-results-360.png')});
    await search.fill('no-matching-title-9876');await search.press('Enter');await page.waitForSelector('.store-empty');
    assert.equal(await page.locator('#catalogFilters').isVisible(),true,'Empty searches retain usable filters');
    await search.fill('');await search.press('Enter');await page.waitForSelector('.store-window');
    await page.locator('.nav-btn[data-view="movies"]').click();
    await search.fill('quiet');await search.press('Enter');await page.waitForFunction(()=>currentView==='search');
    await page.reload();await page.waitForSelector('.store-catalog-row');
    await page.goBack();await page.waitForFunction(()=>currentView==='movies');
    assert.equal(await page.locator('.store-media-card').count(),24,'Back after a search refresh restores the initial movie batch');
    await search.fill('quiet');await page.waitForSelector('.library-search-option');
    const clickedTitle=await page.locator('.library-search-option strong').first().innerText();
    await page.locator('.library-search-option').first().click();await page.waitForSelector('.detail-card');
    assert.equal(await page.locator('.detail-title').innerText(),clickedTitle,'Mouse/touch suggestions open the correct details');
    catalog=Array.from({length:65},(_,index)=>({...library[100],id:`box_${index}`,showId:`box_show_${index}`,showName:`Box Set ${index+1}`,title:`Box Set ${index+1}`,tmdbId:5000+index}));
    await page.locator('.nav-btn[data-view="shows"]').click();await page.reload();await page.waitForSelector('.store-catalog-row');
    assert.equal(await page.locator('.store-more-count').innerText(),'Showing 24 of 65 TV shows');
    await page.getByRole('button',{name:'Load more TV shows'}).scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(output,'video-store-load-more-mobile.png')});
    await page.getByRole('button',{name:'Load more TV shows'}).click();
    assert.equal(await page.locator('.store-media-card').count(),48,'Mobile TV aisle appends show batches');
    await page.screenshot({path:path.join(output,'video-store-load-more-mobile-after.png')});
    await page.getByRole('button',{name:'Load more TV shows'}).click();
    assert.equal(await page.locator('.store-media-card').count(),65);
    assert.equal(await page.getByRole('button',{name:'Load more TV shows'}).count(),0);
    await page.evaluate(()=>localStorage.setItem('myflix:appearance:user:2','video-store'));
    user={...user,id:2};await page.evaluate(()=>refreshSessionAndLibrary({goHome:false}));
    assert.equal(await page.locator('.store-media-card').count(),24,'Switching accounts clears expanded catalog windows');
    user={...user,id:1};await page.evaluate(()=>refreshSessionAndLibrary({goHome:false}));
    assert.equal(await page.locator('.store-media-card').count(),24);
    catalog=library;
    await page.locator('.nav-btn[data-view="home"]').click();
    catalog=[{...library[0],posterPath:'/missing-store-art.jpg'}];
    await page.route('https://image.tmdb.org/**',(route)=>route.fulfill({status:404,body:''}));
    await page.reload();await page.waitForSelector('.store-media-card .poster-fallback.is-visible');
    catalog=[];await page.reload();await page.waitForSelector('.store-empty');
    assert.equal(await page.locator('.store-window').count(),0);
    catalog=library;user=null;await page.reload();await page.waitForSelector('.store-window');
    assert.equal(await page.locator('.store-shelf-kicker').filter({hasText:'Back on your counter'}).count(),0);
    await context.close();assert.deepEqual(errors,[]);
    console.log(JSON.stringify({ok:true,checked:'24-title Movie/TV batches, partial-row append/node identity, keyboard/scroll preservation, filter/sort resets, full-catalog sorting, final partial batch, detail-return/account isolation, full-poster fit, shelf geometry, responsive layouts, portraits, search/history, favorites, real playback and missing/empty/guest states',screenshots:output},null,2));
  }catch(error){if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'video-store-failure.png')}).catch(()=>{});throw error;}
  finally{await browser.close();await new Promise((resolve)=>server.close(resolve));}
})().catch((error)=>{console.error(error);server.close();process.exitCode=1;});
