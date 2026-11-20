const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {server,library}=require('./theme-browser-smoke.cjs');
const output=path.resolve(__dirname,'../.data/theme-previews');
const {chromium}=require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');

(async()=>{
  await new Promise((resolve)=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const browser=await chromium.launch({executablePath:process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe',headless:true,
    args:['--autoplay-policy=no-user-gesture-required','--enable-unsafe-swiftshader']});
  const errors=[],requests=[],progress=[];
  let page;
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await context.addInitScript(()=>{
      localStorage.setItem('myflix:appearance:guest','midnight');
      localStorage.setItem('myflix:appearance:user:1','midnight');
      localStorage.setItem('myflix:appearance:active-owner','user:1');
    });
    page=await context.newPage();
    const video=await require('./preview-video.cjs')(page,path.join(output,'preview.webm'));
    const hlsDir=path.join(output,'midnight-hls');fs.mkdirSync(hlsDir,{recursive:true});
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg',['-v','error','-i',path.join(output,'preview.webm'),'-vf','scale=1280:720','-c:v','libx264','-preset','ultrafast','-threads','2','-g','24','-b:v','600k','-hls_time','2','-hls_playlist_type','vod','-y',path.join(hlsDir,'index.m3u8')],{timeout:30000,windowsHide:true,stdio:'pipe'});
    page.on('pageerror',(error)=>errors.push(error.message));
    page.on('request',(request)=>requests.push(new URL(request.url()).pathname));
    let catalog=library;
    let user={id:1,firstName:'Alex',lastName:'Viewer',isAdmin:false};
    library[0].subtitles=[{src:'/api/test-subtitle.vtt',name:'Test English',language:'en'}];
    await page.route('**/api/**',async(route)=>{
      const request=route.request(),url=new URL(request.url()),pathname=url.pathname;
      let payload={ok:true};
      if(pathname==='/api/account/me')payload={authenticated:!!user,user,allowSignup:true};
      else if(pathname==='/api/library')payload=catalog;
      else if(pathname==='/api/account/progress')progress.push(request.postDataJSON());
      else if(pathname.endsWith('.vtt')){await route.fulfill({contentType:'text/vtt',body:'WEBVTT\n\n00:00:00.000 --> 00:00:11.900\nMidnight subtitle test\n'});return;}
      else if(pathname==='/api/test-hls/master.m3u8'){
        await route.fulfill({contentType:'application/vnd.apple.mpegurl',body:'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=1280x720\nindex.m3u8\n'});return;
      }
      else if(pathname.startsWith('/api/test-hls/')){
        await route.fulfill({contentType:pathname.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t',body:fs.readFileSync(path.join(hlsDir,path.basename(pathname)))});return;
      }
      else if(pathname.endsWith('/stream')){await require('./preview-video.cjs').fulfill(route,video);return;}
      else if(pathname.endsWith('/playback-options'))payload={directPlay:true,hlsAvailable:true,qualities:[{label:'720p',height:720}],compatibilityFallback:{available:false}};
      else if(pathname.endsWith('/hls'))payload={status:{state:'ready',masterUrl:'/api/test-hls/master.m3u8'}};
      else if(pathname.includes('/tmdb/'))payload={details:{title:'The Quiet Coast',overview:library[0].overview,runtime:108},credits:{cast:[]},results:[]};
      await route.fulfill({json:payload});
    });
    await page.goto(`${base}/desktop`);
    await page.waitForSelector('.drivein-ready',{timeout:30000});
    await page.waitForFunction(()=>document.querySelector('.midnight-drivein')?.dataset.state==='browsing');
    assert.equal(await page.locator('.drivein-car-target').count(),9);
    assert.equal(await page.locator('.drivein-area-label').count(),3);
    await page.waitForTimeout(200);
    const idleFrames=await page.locator('.midnight-drivein').getAttribute('data-render-frames');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.midnight-drivein').getAttribute('data-render-frames'),idleFrames,'Idle scene must not run a continuous render loop');
    for(const [width,height] of [[1280,720],[1440,900],[1918,1080],[2560,1080]]){
      await page.setViewportSize({width,height});
      await page.waitForTimeout(180);
      const geometry=await page.evaluate(()=>{
        const scene=document.querySelector('.midnight-drivein'),box=scene.getBoundingClientRect();
        const points=JSON.parse(scene.dataset.screenPoints);
        const matrix=new DOMMatrix(getComputedStyle(scene.querySelector('.drivein-screen-surface')).transform);
        const quad=[[0,0],[960,0],[960,540],[0,540]].map(([x,y])=>{const p=new DOMPoint(x,y).matrixTransform(matrix);return{x:p.x/p.w,y:p.y/p.w};});
        return{width:box.width,height:box.height,top:box.y,bottom:box.bottom,scroll:document.querySelector('.main').scrollHeight-document.querySelector('.main').clientHeight,
          points,quad,cars:[...scene.querySelectorAll('.drivein-car-target')].map((node)=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})};
      });
      assert.ok(geometry.bottom<=height+1 && geometry.scroll<=1,`Scene fits viewport at ${width}`);
      for(let i=0;i<4;i+=1){
        assert.ok(Math.abs(geometry.quad[i].x-geometry.points[i].x)<.1);
        assert.ok(Math.abs(geometry.quad[i].y-geometry.points[i].y)<.1);
        assert.ok(geometry.points[i].x>=0&&geometry.points[i].x<=geometry.width);
        assert.ok(geometry.points[i].y>=0&&geometry.points[i].y<=geometry.height);
      }
      for(const car of geometry.cars)assert.ok(car.x>=0&&car.x+car.width<=width&&car.y>=geometry.top&&car.y+car.height<height,`Car target stays visible at ${width}: ${JSON.stringify(car)}`);
      await page.screenshot({path:path.join(output,`midnight-scene-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:900});
    const car=page.locator('.drivein-car-target').nth(4);
    const key=await car.getAttribute('data-media-key');
    await car.hover();assert.ok(await page.locator('.drivein-car-preview').isVisible());
    assert.ok(await page.locator('.drivein-car-preview img').isVisible());
    await car.click();assert.equal(await car.getAttribute('aria-pressed'),'true');
    const title=await page.locator('.drivein-screen-surface .theme-preview-title').innerText();
    const picked=catalog.find((entry)=>(entry.isShow?`show:${entry.showId}`:`movie:${entry.id}`)===key);
    assert.equal(title,picked?.showName || picked?.title);
    await page.screenshot({path:path.join(output,'midnight-car-selected.png')});
    const before=await page.locator('.drivein-screen-surface').getAttribute('style');
    await page.mouse.move(1370,250);await page.mouse.down();await page.mouse.move(1300,280,{steps:5});await page.mouse.up();
    assert.notEqual(await page.locator('.drivein-screen-surface').getAttribute('style'),before);
    await page.getByRole('button',{name:'Recenter',exact:true}).click();
    await page.getByRole('button',{name:'Replay arrival'}).click();
    await page.waitForFunction(()=>document.querySelector('.midnight-drivein').dataset.state==='arriving');
    await page.getByRole('button',{name:'Skip arrival'}).click();
    await page.waitForFunction(()=>document.querySelector('.midnight-drivein').dataset.state==='browsing');
    await page.locator('.nav-btn[data-view="movies"]').click();
    await page.locator('.nav-btn[data-view="home"]').click();
    await page.waitForSelector('.drivein-ready');
    assert.equal(await page.locator('.midnight-drivein').getAttribute('data-state'),'browsing');
    await page.locator('.drivein-car-target[data-media-key="movie:media_0"]').click();
    const playerHandle=await page.locator('#player').elementHandle();
    await page.locator('.drivein-screen-surface .theme-play').click();
    await page.waitForFunction(()=>document.querySelector('#player').readyState>=2&&!document.querySelector('#player').paused);
    await page.locator('#player').evaluate((video)=>{video.loop=true;});
    assert.equal(await page.locator('#playerView.drivein-player').count(),1);
    assert.ok(await page.locator('#playPauseBtn').evaluate((button)=>getComputedStyle(button).color!==getComputedStyle(button).backgroundColor),'Primary player icon must contrast with its background');
    assert.ok(await playerHandle.evaluate((element)=>element===document.getElementById('player')),'Reuse the original video element');
    await page.waitForFunction(()=>document.getElementById('playerStage').style.transform===document.querySelector('.drivein-screen-surface').style.transform);
    await page.screenshot({path:path.join(output,'midnight-on-screen-player.png')});
    await page.locator('#subtitleControls select').first().selectOption('0');
    await page.waitForFunction(()=>document.getElementById('player').textTracks[0]?.mode==='showing'&&document.getElementById('player').textTracks[0]?.activeCues?.length);
    await page.locator('#player').click();await page.waitForTimeout(350);
    assert.ok(await page.locator('#player').evaluate((video)=>video.paused));
    await page.keyboard.press('Space');await page.waitForTimeout(100);
    assert.equal(await page.locator('#player').evaluate((video)=>video.paused),false);
    await page.locator('#playerStage').hover();
    await page.locator('#qualityBtn').click();await page.locator('#qualityMenu.open').waitFor();
    await page.locator('#qualityBtn').click();
    for(const quality of ['720p','Auto','Original']){
      await page.locator('#player').evaluate((video)=>{video.currentTime=2;});
      await page.locator('#playerStage').hover();await page.locator('#qualityBtn').click();
      await page.locator(`#qualityMenu button[data-quality="${quality}"]`).click();
      await page.waitForFunction((label)=>document.querySelector('#qualityBtn').getAttribute('aria-label')===`Playback quality: ${label}`&&document.getElementById('player').readyState>=2&&!document.getElementById('player').paused&&document.getElementById('playerStatus').textContent==='',quality);
      assert.equal(await page.locator('#playerView.drivein-player').count(),1);
    }
    await page.locator('#fullscreenBtn').click();
    await page.waitForFunction(()=>document.fullscreenElement?.id==='playerStage');
    assert.equal(await page.locator('#playerStage').evaluate((node)=>getComputedStyle(node).transform),'none');
    await page.evaluate(()=>document.exitFullscreen());
    await page.waitForFunction(()=>!document.fullscreenElement);
    assert.equal(await page.locator('#playerView.drivein-player').count(),1);
    await page.locator('#backBtn').click();
    await page.waitForSelector('.drivein-ready');
    assert.ok(progress.length,'Browse saves account progress');
    assert.equal(await page.locator('body > #playerView.hidden').count(),1);
    await page.locator('.nav-btn[data-view="shows"]').click();await page.locator('.card').first().click();
    await page.locator('.episode-play').first().click();
    await page.waitForFunction(()=>document.getElementById('player').readyState>=2&&!document.getElementById('player').paused);
    await page.locator('#player').evaluate((video)=>{video.currentTime=.2;});
    await page.locator('#skipIntroBtn:not(.hidden)').click();
    assert.equal(await page.locator('#player').evaluate((video)=>video.paused),false);
    const previousSource=await page.locator('#player').evaluate((video)=>video.currentSrc);
    await page.locator('#player').evaluate((video)=>{video.currentTime=2;});
    await page.locator('#nextEpisodeBtn:not(.hidden)').click();
    await page.waitForFunction((source)=>document.getElementById('player').currentSrc!==source&&document.getElementById('player').readyState>=2,previousSource);
    assert.equal(await page.locator('#playerView.drivein-player').count(),1);
    await page.locator('#backBtn').click();await page.waitForSelector('.drivein-ready');
    for(const width of [360,390,768]){
      requests.length=0;await page.setViewportSize({width,height:850});await page.reload();
      await page.waitForSelector('.midnight-static');
      assert.equal(requests.some((url)=>url.endsWith('.glb')||url.endsWith('drive-in.bundle.js')),false,'Mobile must not load 3D');
      assert.equal(await page.locator('canvas.drivein-canvas').count(),0);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const nav=await page.locator('#mobileNav').boundingBox();assert.ok(nav.y+nav.height<=851&&nav.y>700);
      await page.screenshot({path:path.join(output,`midnight-static-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});await page.reload();
    await page.waitForSelector('.drivein-ready');assert.equal(await page.locator('.midnight-drivein').getAttribute('data-state'),'browsing');
    await page.locator('.drivein-car-target').first().focus();assert.ok(await page.locator('.drivein-car-preview').isVisible());
    await page.keyboard.press('Enter');assert.equal(await page.locator('.drivein-car-target').first().getAttribute('aria-pressed'),'true');
    await page.route('**/drive-in.glb',(route)=>route.abort());await page.reload();
    await page.waitForSelector('.drivein-simple');assert.ok(await page.locator('.drivein-screen-surface .theme-play').isVisible());
    await page.unroute('**/drive-in.glb');
    await page.reload();await page.waitForSelector('.drivein-ready');
    await page.locator('.drivein-screen-surface .theme-play').click();
    await page.waitForFunction(()=>document.getElementById('player').readyState>=2&&!document.getElementById('player').paused);
    const contextLossSource=await page.locator('#player').evaluate((video)=>video.currentSrc);
    await page.locator('.drivein-canvas').evaluate((canvas)=>canvas.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
    await page.waitForSelector('.drivein-simple');assert.equal(await page.locator('.drivein-canvas').count(),0);
    assert.equal(await page.locator('body > #playerView:not(.hidden)').count(),1);
    assert.equal(await page.locator('#player').evaluate((video)=>video.currentSrc),contextLossSource);
    await page.locator('#backBtn').click();
    for(const theme of ['archive','midnight','broadcast','midnight','the-shelf','midnight']){
      await page.locator('.nav-btn[data-view="settings"]').click();await page.locator(`.theme-choice input[value="${theme}"]`).check();
      await page.locator('.nav-btn[data-view="home"]').click();
      if(theme==='midnight')await page.waitForSelector('.drivein-ready');
      assert.equal(await page.locator('canvas.drivein-canvas').count(),theme==='midnight'?1:0);
      assert.equal(await page.locator('#player').count(),1);
      assert.equal(await page.locator('#mobileNav').count(),1);
    }
    catalog=[{...library[0],posterPath:'/missing-art.jpg'}];
    await page.route('https://image.tmdb.org/**',(route)=>route.fulfill({status:404,body:''}));
    await page.reload();await page.waitForSelector('.drivein-ready');
    await page.locator('.drivein-screen-surface .theme-art-fallback.is-visible').waitFor();
    assert.equal(await page.locator('.drivein-car-target').count(),1);
    catalog=[];await page.reload();await page.waitForSelector('.theme-empty');
    assert.equal(await page.locator('.drivein-canvas').count(),0);
    user=null;catalog=library.map((entry)=>({...entry,watchProgress:null}));await page.reload();await page.waitForSelector('.drivein-ready');
    assert.equal(await page.locator('.drivein-area-label[data-area="continue"]').count(),0);
    await page.locator('.nav-btn[data-view="settings"]').click();
    await page.getByLabel('Drive-in rendering',{exact:true}).selectOption('simple');
    requests.length=0;await page.reload();await page.locator('.nav-btn[data-view="home"]').click();await page.waitForSelector('.midnight-static');
    assert.equal(requests.some((url)=>url.endsWith('.glb')||url.endsWith('drive-in.bundle.js')),false);
    await page.locator('.nav-btn[data-view="settings"]').click();
    await page.getByLabel('Drive-in rendering',{exact:true}).selectOption('interactive');
    await page.addInitScript(()=>{
      const original=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl2'?null:original.call(this,type,...args);};
    });
    await page.reload();await page.locator('.nav-btn[data-view="home"]').click();await page.waitForSelector('.drivein-simple');
    assert.ok(await page.locator('.drivein-screen-surface .theme-play').isVisible());
    await context.close();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({ok:true,checked:'desktop composition, projection, idle rendering, car selection, arrival, drag, subtitles, media fullscreen, real HLS/manual/Auto/Original switching, keyboard playback, progress, intro/next episode, mobile/no-3D, reduced motion, failed assets, context loss during playback, theme switching, missing artwork, empty/guest lots, simplified preference and disabled graphics',screenshots:output},null,2));
  }catch(error){
    if(page&&!page.isClosed()){
      console.error('Midnight diagnostic',await page.evaluate(()=>({theme:document.body.dataset.appTheme,state:document.querySelector('.midnight-drivein')?.dataset.state,status:document.querySelector('.drivein-load-status')?.textContent,player:{ready:document.getElementById('player').readyState,time:document.getElementById('player').currentTime,src:document.getElementById('player').currentSrc,error:document.getElementById('player').error?.message},item:{id:currentPlayerItem?.id,showId:currentPlayerItem?.showId,markers:currentPlayerItem?.playbackMarkers,next:currentPlayerNextEpisode?.id}})).catch(()=>({})),errors);
      await page.screenshot({path:path.join(output,'midnight-failure.png')}).catch(()=>{});
    }
    throw error;
  }finally{await browser.close();await new Promise((resolve)=>server.close(resolve));}
})().catch((error)=>{console.error(error);server.close();process.exitCode=1;});
