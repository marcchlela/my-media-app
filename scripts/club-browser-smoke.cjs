const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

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
    const api = {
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
      if (name === '/api/admin/collections' && req.method() === 'PUT') collections.push({ ...req.postDataJSON(),id:1 });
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
        await page.locator('.collection-order button').nth(1).click();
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
      await page.locator('.club-stack').scrollIntoViewIfNeeded();
      await shot('home-'+width,'.club-stack');
      await page.locator('.club-stack').click();
      await shot('collection-'+width,'.club-dialog');
      await page.locator('.club-grid button').first().click();
      await page.locator('.club-rating select').selectOption('9');
      await page.locator('.club-rating small').getByText('Saved').waitFor();
      await page.locator('.club-rail').last().scrollIntoViewIfNeeded();
      await shot('related-'+width,'.club-tile');
      await page.goto(base+site+'/account');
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
      await page.goto(base+site+'/tv-shows');
      await page.locator('.store-media-card').first().click();
      await page.waitForFunction(()=>!detailState?.loading);
      const reveal = page.locator('.episode-reveal').first();
      await reveal.scrollIntoViewIfNeeded();
      await shot('episode-'+width,'.episode-reveal');
      await reveal.click();
      assert.equal(await page.locator('.episode-row').first().evaluate((node)=>node.classList.contains('spoiler-safe')),false);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: admin, collection order & navigation, related titles, account banner, requests, spoiler reveal at 1366 and 360.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
})().catch((error)=>{console.error(error);process.exitCode=1;});
