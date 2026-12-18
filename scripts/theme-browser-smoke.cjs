// Optional visual/integration audit; the browser driver is a development tool, not an app dependency.
// MYFLIX_PLAYWRIGHT_PATH points to playwright-core; MYFLIX_BROWSER_PATH can override the browser.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.data', 'theme-previews');
fs.mkdirSync(output, { recursive: true });
const titleNames = ['The Quiet Coast', 'A Map of Sunday', 'North of the Orchard', 'After the Last Train', 'The Observatory', 'A Very Long Title About the Small and Unexpected Things That Make a Life', 'Night Windows', 'A Place Between', 'Another Summer', 'The Far Shore'];
const colors = ['#687a70', '#8c665b', '#566674', '#9b8566', '#6d667e'];
const creditsFixture = {
  cast: Array.from({ length: 8 }, (_, index) => ({ name: ['Casey Vale', 'Morgan Reed', 'Jamie Flores', 'Sam Laurent'][index % 4] + (index > 3 ? ' Jr.' : ''), character: ['The Traveller', 'Alex', 'The Captain', 'Robin'][index % 4], profile_path: `/fixture-person-${index}.jpg` })),
  crew: [{ name: 'Taylor Monroe', job: 'Director', profile_path: '/fixture-person-director.jpg' }],
};
const portraitFixture = '<svg xmlns="http://www.w3.org/2000/svg" width="370" height="555"><rect width="370" height="555" fill="#c1b5a0"/><ellipse cx="185" cy="555" rx="180" ry="220" fill="#3b4f63"/><ellipse cx="185" cy="214" rx="98" ry="127" fill="#d3a680"/><path d="M87 210Q50 48 185 61Q327 48 283 210L270 150Q205 180 102 132Z" fill="#4e3d33"/><path d="M143 220h22m40 0h22" stroke="#4e3d33" stroke-width="9"/><path d="M159 282q26 15 52 0" fill="none" stroke="#8c5945" stroke-width="6"/></svg>';
function poster(index, title) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="${colors[index % colors.length]}"/><circle cx="300" cy="340" r="170" fill="#e4ddc6" opacity=".65"/><path d="M0 650 230 330 450 650 600 460V900H0Z" fill="#182125" opacity=".8"/><text x="40" y="780" fill="#f4f1ea" font-size="35" font-family="serif">${title.slice(0, 26)}</text><text x="40" y="825" fill="#f4f1ea" font-size="16" letter-spacing="4">MYFLIX / TEST COLLECTION</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
let user = { id: 1, firstName: 'Alex', lastName: 'Viewer', email: 'viewer@example.test', isAdmin: false };
const library = Array.from({ length: 220 }, (_, index) => {
  const isShow = index >= 100;
  const series = Math.floor((index - 100) / 12);
  const name = isShow ? `The Observatory ${series + 1}` : `${titleNames[index % titleNames.length]}${index >= 10 ? ` / ${index + 1}` : ''}`;
  return {
    id: `media_${index}`, title: name, name, isShow, tmdbId: isShow ? 500 + series : 1000 + index,
    showId: isShow ? `show_${series}` : undefined, showName: isShow ? name : undefined,
    episode: isShow ? { season: 1, episode: ((index - 100) % 12) + 1 } : null,
    posterPath: poster(index, name), releaseDate: `${2000 + (index % 25)}-01-01`,
    runtime: isShow ? 45 : 108, rating: 7.6, genreNames: [index % 2 ? 'Drama' : 'Adventure'],
    overview: 'Some journeys begin where the road ends. A small, human story from your personal collection, for an evening worth keeping.',
    addedAt: Date.now() - (220 - index) * 3600000,
    staffPickOrder: isShow ? (series < 3 ? series : null) : ([2, 0, 7].includes(index) ? [2, 0, 7].indexOf(index) : null),
    qualityTags: ['1080p'], subtitles: [], streamUrl: `/api/media/media_${index}/stream`, mimeType: 'video/webm',
    watchProgress: index % 19 === 0 ? { percent: 34, currentTime: 204, duration: 600, updatedAt: Date.now() - index * 1000 } : null,
    playbackMarkers: { introStart: 0, introEnd: 1, creditsStart: 1.5 },
  };
});
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (process.argv.includes('--serve') && url.pathname.startsWith('/api/')) {
    let payload = { ok: true };
    if (url.pathname === '/api/account/me') payload = { authenticated: !!user, user, allowSignup: false };
    else if (url.pathname === '/api/library') payload = library;
    else if (url.pathname === '/api/account/logout') user = null;
    else if (url.pathname === '/api/account/stats') payload.stats = { watchedHours: 42, moviesWatched: 8, episodesWatched: 12, showsStarted: 3 };
    else if (url.pathname.endsWith('/playback-options')) payload = { directPlay: true, hlsAvailable: false, qualities: [] };
    else if (url.pathname.endsWith('/stream')) {
      const sample = path.join(output, 'preview.webm');
      if (!fs.existsSync(sample)) { res.writeHead(404).end(); return; }
      const length=fs.statSync(sample).size;
      const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      if(range){
        const start=Number(range[1]),end=Math.min(Number(range[2])||length-1,length-1);
        if(start>=length){res.writeHead(416,{'Content-Range':`bytes */${length}`}).end();return;}
        res.writeHead(206,{'Content-Type':'video/webm','Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${end}/${length}`,'Content-Length':end-start+1});
        fs.createReadStream(sample,{start,end}).pipe(res);
      }else{
        res.writeHead(200,{'Content-Type':'video/webm','Accept-Ranges':'bytes','Content-Length':length});
        fs.createReadStream(sample).pipe(res);
      }
      return;
    }
    else if (url.pathname.includes('/tmdb/')) payload.results = [];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
    return;
  }
  let file;
  if (require('../web/routes').clientPath.test(url.pathname)) file = path.join(root, 'web', 'index.html');
  else if (url.pathname === '/admin') file = path.join(root, 'web', 'admin.html');
  else if (url.pathname.startsWith('/electric-assets/')) file = path.join(root, 'myflix-electric', 'assets', 'generated-3d', path.basename(url.pathname));
  else if (url.pathname === '/vendor/hls.min.js') file = path.join(root, 'node_modules/hls.js/dist/hls.min.js');
  else if (url.pathname.startsWith('/web/')) {
    file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(path.join(root, 'web') + path.sep)) { res.writeHead(403).end(); return; }
  } else { res.writeHead(404).end(); return; }
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  if (process.argv.includes('--serve') && require('../web/routes').clientPath.test(url.pathname)) {
    res.end(fs.readFileSync(file, 'utf8').replace('<title>MyFlix</title>', '<title>MyFlix - design preview</title>').replace('>MyFlix</h1>', '>MyFlix <small style="font:9px system-ui;letter-spacing:.1em;vertical-align:middle">DESIGN PREVIEW</small></h1>'));
    return;
  }
  fs.createReadStream(file).pipe(res);
});

module.exports = { server, library, creditsFixture, portraitFixture };
if (require.main === module && process.argv.includes('--serve')) {
  const port = Number(process.env.MYFLIX_THEME_PREVIEW_PORT) || 4173;
  server.listen(port, '127.0.0.1', () => console.log(`MyFlix design preview: http://localhost:${port}/desktop\nSample library only. Choose Settings > Appearance to compare themes.\nUse npm run server for your real local library.`));
} else if (require.main === module) (async () => {
  const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const errors = [];
  const failures = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    const video = await require('./preview-video.cjs')(page,path.join(output,'preview.webm'));
    assert.ok(video.length > 1000, 'The browser test video must contain encoded frames, not only a WebM header');
    fs.writeFileSync(path.join(output, 'preview.webm'), video);
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      let payload = { ok: true };
      if (pathname === '/api/account/me') payload = { authenticated: !!user, user, allowSignup: true };
      else if (pathname === '/api/library') payload = library;
      else if (pathname === '/api/account/logout') user = null;
      else if (pathname === '/api/account/stats') payload.stats = { watchedHours: 42, moviesWatched: 8, episodesWatched: 12, showsStarted: 3 };
      else if (pathname.endsWith('/playback-options')) payload = { directPlay: true, hlsAvailable: true, qualities: [{ label: '720p', height: 720 }], compatibilityFallback: { available: false } };
      else if (pathname.includes('/stream')) { await require('./preview-video.cjs').fulfill(route,video); return; }
      else if (pathname.includes('/tmdb/')) {
        if (pathname.endsWith('/credits')) payload = creditsFixture;
        else if (pathname.endsWith('/search')) payload.results = [{ id: 99, title: 'The Quiet Coast', name: 'The Quiet Coast', poster_path: '/test.png', release_date: '2024-01-01' }];
        else payload = { details: { title: 'The Quiet Coast', name: 'The Observatory', overview: library[0].overview, vote_average: 7.6, runtime: 108, genres: [{ name: 'Drama' }] }, credits: creditsFixture, results: [] };
      }
      else if (pathname === '/api/account/favorite') {
        const body = request.postDataJSON();
        library.filter((entry) => body.mediaId === entry.id || body.showId === entry.showId).forEach((entry) => { entry.isFavorite = request.method() === 'POST'; });
      }
      await route.fulfill({ json: payload });
    });
    await page.route('https://image.tmdb.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: route.request().url().includes('/fixture-person-') ? portraitFixture : Buffer.from(poster(0, 'The Quiet Coast').split(',')[1], 'base64') }));
    await page.goto(`${base}/desktop`);
    await page.waitForFunction(() => document.querySelector('#content .home-shelf'));
    if (process.argv.includes('--compare-lounge')) {
      const { execFileSync } = require('node:child_process');
      await page.waitForLoadState('networkidle');
      const currentLounge = await page.screenshot({ path: path.join(output, 'lounge-current.png'), animations: 'disabled' });
      const html = execFileSync('git', ['show', 'main:web/index.html'], { cwd: root, encoding: 'utf8' });
      const app = execFileSync('git', ['show', 'main:web/app.js'], { cwd: root, encoding: 'utf8' });
      const originalHtml = (route) => route.fulfill({ contentType: 'text/html', body: html });
      const originalApp = (route) => route.fulfill({ contentType: 'text/javascript', body: app });
      await page.route(`${base}/desktop`, originalHtml);
      await page.route(`${base}/web/app.js`, originalApp);
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#content .home-shelf'));
      await page.waitForLoadState('networkidle');
      const originalLounge = await page.screenshot({ path: path.join(output, 'lounge-main.png'), animations: 'disabled' });
      if (!currentLounge.equals(originalLounge)) {
        // GPU compositing can round a few channel values by one between captures.
        const difference = await page.evaluate(async (sources) => {
          const images = await Promise.all(sources.map((source) => new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.src = source;
          })));
          const canvas = document.createElement('canvas');
          canvas.width = images[0].width;
          canvas.height = images[0].height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(images[0], 0, 0);
          const first = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(images[1], 0, 0);
          const second = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let maximum = 0;
          for (let index = 0; index < first.length; index += 1) maximum = Math.max(maximum, Math.abs(first[index] - second[index]));
          return maximum;
        }, [currentLounge, originalLounge].map((buffer) => `data:image/png;base64,${buffer.toString('base64')}`));
        assert.ok(difference <= 1, `The default Lounge screenshot changed relative to main (maximum channel difference ${difference})`);
      }
      await page.unroute(`${base}/desktop`, originalHtml);
      await page.unroute(`${base}/web/app.js`, originalApp);
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#content .home-shelf'));
    }
    const originalIds = await page.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id));
    const themes = ['video-store', 'archive', 'broadcast', 'midnight', 'the-shelf', 'electric-lounge'];
    const report = [];
    for (const theme of themes) {
      await page.locator('.nav-btn[data-view="settings"]').click();
      await page.locator(`.theme-choice input[value="${theme}"]`).check();
      assert.equal(await page.locator('body').getAttribute('data-app-theme'), theme);
      await page.reload();
      await page.waitForFunction((id) => document.body.dataset.appTheme === id && document.querySelector('#content').children.length > 0, theme);
      for (const width of [1440, 768, 360]) {
        await page.setViewportSize({ width, height: width === 360 ? 850 : 1000 });
        await page.locator('.nav-btn[data-view="home"]').click();
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        if (overflow) failures.push(`${theme} horizontal page overflow at ${width}`);
        if (theme==='midnight' && width>=1024 && await page.locator('body.midnight-scene-active').count()) {
          const stage=await page.locator('.midnight-drivein').boundingBox();
          assert.ok(stage.y+stage.height<=1001,'Wrapped banner must leave the whole drive-in visible');
        }
        if (theme !== 'electric-lounge') {
          if (theme === 'video-store' && width === 360) {
            assert.ok(await page.locator('.store-window').isVisible());
            const firstCase = await page.locator('.store-shop-section .store-case').first().boundingBox();
            assert.ok(firstCase && firstCase.y < 710, 'First shelf should be visible below the compact storefront');
          } else {
            assert.ok(await page.locator(theme === 'midnight' && width >= 1024 ? '.midnight-drivein' : '.theme-library-heading').isVisible());
          }
          for (const view of ['movies', 'shows']) {
            await page.locator(`.nav-btn[data-view="${view}"]`).click();
            const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
            if (over) failures.push(`${theme}/${view} horizontal page overflow at ${width}`);
          }
          await page.locator('.nav-btn[data-view="home"]').click();
        }
        if (width === 360) {
          const nav = await page.locator('#mobileNav').boundingBox();
          assert.ok(nav.y + nav.height <= 851 && nav.y > 700, `${theme}: mobile nav must stay at the bottom`);
        }
        await page.screenshot({ path: path.join(output, `${theme}-${width}.png`), fullPage: false });
        report.push({ theme, width, overflow });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      // Exercise the existing detail/favorite actions through the new layouts.
      await page.locator('.nav-btn[data-view="movies"]').click();
      if (theme === 'archive' || theme === 'broadcast') await page.locator('.collection-open').first().click();
      else if (theme === 'the-shelf') await page.locator('.theme-spine').first().click();
      else await page.locator('.card').first().click();
      await page.locator('.detail-card').waitFor();
      await page.locator('.details-person-portrait').first().waitFor();
      const portraits = await page.locator('.details-person-portrait').evaluateAll((nodes) => nodes.map((node) => { const r=node.getBoundingClientRect();return {width:r.width,height:r.height}; }));
      assert.ok(portraits.every((portrait) => portrait.width <= 40 && portrait.height <= 50), `${theme}: cast and director portraits must stay compact`);
      await page.locator('.favorite-toggle').click();
      await page.locator('.detail-card .favorite-toggle').waitFor();
      assert.equal(await page.locator('.metadata-fix-btn').count(), 0, 'Normal users must not see metadata administration');
      await page.getByRole('button', { name: 'Edit Poster', exact: true }).click();
      const posterDialog = await page.locator('.poster-picker-dialog').boundingBox();
      assert.ok(posterDialog.x >= 0 && posterDialog.y >= 0 && posterDialog.width < 800);
      await page.getByRole('button', { name: 'Close poster picker' }).click();
      await page.screenshot({ path: path.join(output, `${theme}-details.png`) });
      await page.locator('.detail-card .details-play-primary').click();
      await page.locator('#playerView:not(.hidden)').waitFor();
      await page.waitForFunction(() => document.getElementById('player').readyState >= 2 && document.getElementById('player').currentTime > 0).catch(async (error) => {
        console.error('Playback diagnostic', await page.evaluate(() => { const v=document.getElementById('player');return {state:v.readyState,time:v.currentTime,paused:v.paused,error:v.error?.message,src:v.currentSrc,status:document.getElementById('playerStatus').textContent}; }),errors);
        throw error;
      });
      await page.locator('#qualityBtn').click();
      await page.locator('#qualityMenu.open').waitFor();
      assert.ok(await page.locator('#qualityMenu').innerText());
      if (await page.evaluate(() => !!document.fullscreenElement)) await page.locator('#fullscreenBackBtn').click();
      else await page.locator('#backBtn').click();
      await page.locator('#movieNightBtn').click();
      await page.locator('.movie-night-wheel').waitFor();
      await page.locator('.movie-night-wheel').click();
      await page.locator('.movie-night-result.has-poster').waitFor();
      await page.screenshot({ path: path.join(output, `${theme}-movie-night.png`) });
      await page.locator('.lounge-dialog-close').click();
      await page.locator('#suggestionBtn').click();
      await page.locator('.suggestion-form').waitFor();
      await page.locator('.suggestion-form input').fill('The Quiet Coast');
      await page.getByRole('button', { name: 'Search TMDB', exact: true }).click();
      await page.locator('.suggestion-result').first().click();
      await page.locator('.suggestion-note').fill('A suggestion from the theme browser test.');
      await page.screenshot({ path: path.join(output, `${theme}-suggestion.png`) });
      await page.getByRole('button', { name: 'Send suggestion', exact: true }).click();
      await page.locator('.lounge-modal-overlay').waitFor({ state: 'detached' });
      await page.locator('.nav-btn[data-view="shows"]').click();
      if (theme === 'archive' || theme === 'broadcast') await page.locator('.collection-open').first().click();
      else if (theme === 'the-shelf') await page.locator('.theme-spine').first().click();
      else await page.locator('.card').first().click();
      await page.locator('.episode-row').first().waitFor();
      await page.waitForFunction(() => !detailState?.loading);
      await page.setViewportSize({ width: 360, height: 850 });
      await page.locator('.episode-row').first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, `${theme}-episodes-mobile.png`) });
      const detailsOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      if (detailsOverflow) failures.push(`${theme} episode detail overflow at 360`);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.locator('.nav-btn[data-view="account"]').click();
      await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
      assert.ok(await page.getByRole('button', { name: 'Save Profile', exact: true }).isVisible());
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await page.screenshot({ path: path.join(output, `${theme}-account.png`) });
      await page.locator('.nav-btn[data-view="settings"]').click();
      await page.screenshot({ path: path.join(output, `${theme}-settings.png`) });
      await page.locator('.nav-btn[data-view="home"]').click();
      if (theme === 'midnight') await page.getByRole('button', { name: 'Search and filter library' }).click();
      await page.locator('#searchInput').fill('zzzz-no-matching-test-title');
      await page.locator('#searchInput').press('Enter');
      await page.locator('.theme-empty').waitFor();
      await page.locator('.nav-btn[data-view="home"]').click();
      await page.waitForFunction(() => !document.querySelector('.theme-empty'));
      const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((node) => node.id));
      for (const id of originalIds.filter((id) => !['cinemaTransition'].includes(id))) assert.ok(ids.includes(id), `Missing original hook: ${id}`);
    }
    // Selecting another account must not inherit the last account's theme.
    user = { ...user, id: 2 };
    await page.reload();
    await page.waitForFunction(() => document.body.dataset.appTheme === 'electric-lounge' && document.querySelector('#content').children.length);
    assert.equal(await page.locator('body').getAttribute('data-theme'), 'dark');
    // Guest defaults and auth forms still work after leaving a themed account.
    user = null;
    await page.reload();
    await page.locator('.nav-btn[data-view="account"]').click();
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    assert.ok(await page.locator('.auth-modal').isVisible());
    await context.close();
    assert.deepEqual(errors, [], `Browser JavaScript errors: ${errors.join('; ')}`);
    assert.deepEqual(failures, [], failures.join('; '));
    console.log(JSON.stringify({ ok: true, librarySize: library.length, checked: report, errors, failures, screenshots: output }, null, 2));
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
