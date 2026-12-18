const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

async function drag(page, selector, from, to) {
  const list=page.locator(selector);
  await list.evaluate(node=>node.scrollIntoView({block:'center'}));
  const grips=list.locator('.order-grip');
  const start=await grips.nth(from).boundingBox(), end=await grips.nth(to).boundingBox();
  const x=start.x+start.width/2;
  const y=start.y+start.height/2, target=end.y+end.height/2+Math.sign(to-from)*10;
  if (page.viewportSize().width < 700) {
    const session=await page.context().newCDPSession(page);
    await session.send('Emulation.setTouchEmulationEnabled',{enabled:true});
    const touch=(type,at)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:at==null?[]:[{x,y:at}]});
    try {
      await touch('touchStart',y);
      for (let i=1;i<=8;i++) await touch('touchMove',y+(target-y)*i/8);
      await touch('touchEnd');
    } finally {
      await session.send('Emulation.setTouchEmulationEnabled',{enabled:false});
      await session.detach();
    }
    return;
  }
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,target,{steps:8});
  await page.mouse.up();
}

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless:true });
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.setDefaultTimeout(5500);
    const movies = library.slice(0, 12).map((item) => ({ ...item, available:true }));
    const collections = [];
    const preferences = { theme:'video-store', spoilers:true };
    const user = { id:1, firstName:'Alex', lastName:'Viewer', email:'viewer@example.test', isAdmin:true };
    const people=['Morgan','Taylor','Jamie'].map((name,i)=>({name,photo:'/person.jpg',count:5-i}));
    const recap={first:Date.UTC(2026,9,12),plays:90,seconds:456789,movies:27,episodes:54,shows:5,
      genres:['Mystery','Science Fiction','Action','Animation','Adventure'].map((name,i)=>({name,seconds:140000-i*23510})),
      actors:people,directors:people,binge:{start:Date.UTC(2026,11,2),seconds:18000,plays:3},personality:['The marathon host','You made time for a double feature and then some.']};
    const api = {
      '/api/account/wrapped/2026':recap,
      '/api/account/portraits':{portraits:[{name:'Morgan',character:'Captain Sky',title:'The Quiet Coast',photo:'/person.jpg'}]},
      '/api/account/me': { user, authenticated:true, preferences },
      '/api/account/activity': { history:[{title:'The Quiet Coast',playback_id:'test-session',started_at:Date.now()-640000,ended_at:Date.now(),watched_seconds:605}],
        searches:[{query:'Adventure'}],ratings:[],devices:[{device:'Safari on iOS',current:true,last_seen_at:Date.now()}] },
      '/api/library': library,
      '/api/collections': { collections },
      '/api/admin/collections': { collections, movies },
      '/api/admin/library/checks': { missing:[{title:'The Observatory / Season 3', gaps:['2','6-8']}], duplicates:[{title:'The Quiet Coast', files:['Sample.mp4','Sample.mkv']}] },
      '/api/admin/deployments': { deployments:[{id:1, version:'0.3.1',build:'a98922d4', notes:'Collections and account preferences',started:Date.now()}] },
      '/api/account/suggestions': { suggestions:[{title:'The Quiet Coast', mediaType:'movie', tmdbId:1000,status:'approved',createdAt:Date.now()},{title:'The Lighthouse',mediaType:'movie',status:'pending',createdAt:Date.now()}] },
      '/api/admin/overview': { catalog:{movies:100,shows:10,episodes:120},storage:{volumes:Object.fromEntries(['movies','tvShows','data'].map((key)=>[key,{available:true,usedPercent:46,totalBytes:1e12,freeBytes:5.4e11,usedBytes:4.6e11}]))},
        system:{host:{hostname:'Bunker',uptimeSeconds:7800},memory:{usedPercent:27,usedBytes:4e9,totalBytes:16e9},cpu:{cores:4,model:'Intel Core'},tools:{ffmpeg:{available:true},fingerprint:{available:true}}},
        streams:[],jobs:{active:[],recent:[]},warnings:[{level:'warning',title:'New requests',detail:'Two titles are waiting for review.'}] },
    };
    await page.route('**/api/**', async (route) => {
      const req = route.request(), name = new URL(req.url()).pathname;
      if (name === '/api/account/wrapped/2026' && api[name] === null)
        return route.fulfill({status:503,json:{error:'Temporarily unavailable'}});
      if (name === '/api/admin/collections' && req.method() === 'PUT') {
        const {art,...group}=req.postDataJSON();
        api['/api/collections/1/art']=art;
        collections.push({...group,id:1,hasArt:true});
      }
      if (name === '/api/account/preferences') Object.assign(preferences,req.postDataJSON().patch);
      if (name.includes('/episode/')) return route.fulfill({json:{overview:'An unexpected guest arrives at the coast.', still_path:'/episode.jpg'}});
      await route.fulfill({ json:api[name] || (name.endsWith('/credits') ? creditsFixture : {ok:true,results:[]}) });
    });
    await page.route('https://image.tmdb.org/**', (route)=>route.fulfill({contentType:'image/svg+xml',body:portraitFixture}));
    const shot = async (name, selector) => {
      await page.locator(selector).first().waitFor();
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), name+' overflow');
      await page.screenshot({path:path.join(output,'club-'+name+'.png')});
    };
    for(const width of [1366, 360]) {
      await page.setViewportSize({width,height:850});
      await page.goto(base+'/admin');
      await shot('admin-'+width,'.metric-grid');
      const view = (id) => page.locator('#adminNav [data-view='+id+']').click();
      await view('collections');
      if (!collections.length) {
        await page.locator('#newCollection').click();
        await page.locator('#collectionName').fill('Marvel');
        for (const i of [0,1,2]) await page.locator('.collection-options input').nth(i).check();
        for (const key of ['banner','logo']) {
          const row=page.locator('[data-art='+key+']');
          await row.locator('input').setInputFiles(path.resolve(__dirname,'../web/icons/apple-touch-icon-v2.png'));
          await row.locator('img').waitFor();
        }
        await drag(page,'.collection-order',0,1);
        await shot('editor-'+width,'.collection-options');
        await page.getByText('Save collection').click();
        await page.waitForSelector('[data-edit]');
        assert.equal(collections[0].movies[0],movies[1].id);
      } else {
        await page.locator('[data-edit]').first().click();
        await shot('editor-'+width,'.collection-options');
        await page.locator('[data-close]').click();
      }
      await view('checks'); await shot('checks-'+width,'.compact-row');
      await view('deployments'); await shot('deployments-'+width,'[data-notes]');
      const site = width>700 ? '' : '/mobile';
      await page.goto(base+(site || '/desktop'));
      await shot('recap-lobby-'+width,'.recap-ticket');
      api['/api/account/wrapped/2026']={first:null,plays:0};
      await page.locator('.recap-ticket').click();
      await shot('wrapped-empty-'+width,'.recap-action');
      await page.getByRole('button',{name:'Back to Lobby',exact:true}).click();
      api['/api/account/wrapped/2026']=null;
      await page.locator('.recap-ticket').click();
      await page.getByRole('heading',{name:'Intermission'}).waitFor();
      api['/api/account/wrapped/2026']=recap;
      await page.getByRole('button',{name:'Try again'}).click();
      await shot('intro-'+width,'.recap-big');
      assert.equal(await page.locator('.recap-page').count(),9);
      for (const index of [4,5,8]) {
        await page.locator('.recap-dots button').nth(index).click();
        await page.waitForFunction(i=>Math.abs(document.querySelectorAll('.recap-page')[i].getBoundingClientRect().top)<2,index);
        await shot('chapter-'+index+'-'+width,'.recap-save');
      }
      const downloading=page.waitForEvent('download');
      await page.locator('.recap-save').click();
      const file=await downloading;
      assert.equal(file.suggestedFilename(),'MyFlix-Wrapped-2026.png');
      const png=require('node:fs').readFileSync(await file.path());
      assert.equal(png.readUInt32BE(16),1080);
      assert.equal(png.readUInt32BE(20),1350);
      await page.locator('.recap-close').click();
      await page.locator('.club-stack').scrollIntoViewIfNeeded();
      await shot('home-'+width,'.club-stack');
      assert.equal(await page.locator('.club-stack .store-case').count(),3);
      await page.locator('.club-stack').click();
      await page.waitForURL(base+site+'/collections/1/marvel');
      await page.reload();
      await shot('collection-'+width,'.collection-hero .collection-logo');
      assert.equal(await page.locator('.store-media-card').count(),3);
      await page.locator('.store-media-card').last().click();
      const atTop=()=>page.waitForFunction(()=>!detailState?.loading && !window.scrollY && !document.querySelector('.main').scrollTop);
      await atTop();
      await page.locator('.detail-back-btn').click();
      await page.locator('.collection-hero').waitFor();
      await page.locator('.store-media-card').first().click();
      await page.locator('.club-rating select').selectOption('9');
      await page.locator('.club-rating small').getByText('Saved').waitFor();
      await page.locator('.club-rail').last().scrollIntoViewIfNeeded();
      await shot('related-'+width,'.club-tile');
      await page.locator('.club-rail .club-tile').first().click();
      await atTop();
      await page.goto(base+site+'/account');
      await page.locator('.club-portrait').click();
      await page.locator('.club-character').click();
      await page.locator('.club-dialog').waitFor({state:'detached'});
      assert.equal(preferences.avatar,'/person.jpg');
      await page.locator('.club-portrait').click();
      await page.locator('.club-tools input[type=file]').setInputFiles(path.resolve(__dirname,'../web/icons/apple-touch-icon-v2.png'));
      await page.locator('.club-dialog').waitFor({state:'detached'});
      assert.ok(preferences.avatar.startsWith('data:image/jpeg;base64,'));
      await page.reload();
      await shot('avatar-'+width,'.club-portrait img');
      await page.locator('.club-change').click();
      await page.locator('.club-grid button').first().click();
      await page.locator('.club-banner').scrollIntoViewIfNeeded();
      await shot('banner-'+width,'.club-banner.with-art');
      await page.locator('.club-requests summary').first().click();
      await shot('account-'+width,'.club-status');
      await page.locator('.club-activity summary').click();
      const panel = page.locator('.club-activity');
      await panel.getByText('Clear history').waitFor();
      await panel.evaluate(node=>node.scrollIntoView({block:'center'}));
      await shot('activity-'+width,'.club-activity .club-request');
      let confirmed = false;
      page.once('dialog', async dialog => { confirmed = dialog.type()==='confirm'; await dialog.dismiss(); });
      await panel.getByText('Clear history').click();
      assert.ok(confirmed);
      await panel.getByText('Searches',{exact:true}).click();
      await panel.getByText('Adventure').waitFor();
      await panel.getByText('Devices',{exact:true}).click();
      await panel.getByText('Safari on iOS',{exact:false}).waitFor();
      await page.goto(base+site+'/settings');
      await page.locator('.club-order .order-grip').first().waitFor();
      await drag(page,'.club-order ol',2,1);
      await page.locator('.club-order small').getByText('Saved').waitFor();
      await page.locator('.club-order').evaluate(node=>node.scrollIntoView({block:'center'}));
      await shot('order-'+width,'.club-order');
      await page.goto(base+(site||'/desktop'));
      await page.waitForSelector('[data-home-section=shows]');
      const order=await page.locator('[data-home-section]').evaluateAll(nodes=>nodes.map(n=>n.dataset.homeSection));
      assert.ok(order.indexOf('shows')<order.indexOf('movies'));
      delete preferences.homeOrder;
      await page.goto(base+site+'/tv-shows');
      await page.locator('.store-media-card').first().click();
      await atTop();
      const reveal = page.locator('.episode-reveal').first();
      await reveal.scrollIntoViewIfNeeded();
      await shot('episode-'+width,'.episode-reveal');
      await reveal.click();
      assert.equal(await page.locator('.episode-row').first().evaluate((node)=>node.classList.contains('spoiler-safe')),false);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: Wrapped chapters & PNG, avatars, shelf order, admin, collections, recommendations, account and spoilers at 1366 and 360.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
})().catch((error)=>{console.error(error);process.exitCode=1;});
