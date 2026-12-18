const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      if (!location.origin.startsWith('http')) return;
      localStorage.setItem('myflix:appearance:user:1', 'video-store');
      localStorage.setItem('myflix:appearance:active-owner', 'user:1');
      window.pageFades = 0;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.id === 'content') window.pageFades++;
        return animate.apply(this, args);
      };
    });
    let delayCredits = false;
    await context.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      let payload = { ok: true };
      if (pathname === '/api/account/me') payload = { authenticated: true, user: { id: 1, firstName: 'Alex', lastName: 'Viewer', isAdmin: false }, allowSignup: true };
      else if (pathname === '/api/library') payload = library;
      else if (pathname.endsWith('/credits')) {
        if (delayCredits) await new Promise((resolve) => setTimeout(resolve, 500));
        payload = creditsFixture;
      } else if (pathname.includes('/tmdb/')) payload = { results: [] };
      await route.fulfill({ json: payload }).catch(() => {});
    });
    await context.route('https://image.tmdb.org/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: portraitFixture }));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/desktop`); await page.waitForSelector('.store-window');
    await page.locator('.nav-btn[data-view="movies"]').click();
    assert.equal(new URL(page.url()).pathname, '/movies');
    await page.locator('.store-media-card').first().click(); await page.waitForSelector('.detail-card');
    const title = await page.locator('.detail-title').innerText(), movieUrl = page.url();
    assert.match(movieUrl, /\/movies\/media_0\/the-quiet-coast$/);
    await page.reload(); await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('.detail-title').innerText(), title, 'Movie details survive refresh');
    assert.match(await page.title(), /The Quiet Coast/);
    await page.locator('.detail-back-btn').click(); await page.waitForSelector('.store-catalog-row');
    assert.equal(new URL(page.url()).pathname, '/movies');
    await page.goForward(); await page.waitForSelector('.detail-title'); assert.equal(page.url(), movieUrl);
    // Fresh tabs have no origin state and still resolve the stable media ID.
    const direct = await context.newPage(); await direct.goto(movieUrl); await direct.waitForSelector('.detail-title');
    assert.equal(await direct.locator('.detail-title').innerText(), title);
    await direct.locator('.detail-back-btn').click(); await direct.waitForSelector('.store-catalog-row');
    assert.equal(new URL(direct.url()).pathname, '/movies'); await direct.close();

    await page.locator('.nav-btn[data-view="shows"]').click();
    assert.equal(new URL(page.url()).pathname, '/tv-shows');
    await page.locator('.store-media-card').first().click(); await page.waitForSelector('.detail-title');
    const showTitle = await page.locator('.detail-title').innerText(), showUrl = page.url();
    assert.match(showUrl, /\/tv-shows\/show_0\/the-observatory-1$/);
    await page.reload(); await page.waitForSelector('.episode-row');
    assert.equal(await page.locator('.detail-title').innerText(), showTitle);
    await page.screenshot({ path: path.join(output, 'store-show-deep-link-1440.png') });
    for (const [view, expected] of [['settings', '/settings'], ['account', '/account']]) {
      await page.locator(`.nav-btn[data-view="${view}"]`).click();
      assert.equal(new URL(page.url()).pathname, expected);
      await page.reload(); await page.waitForFunction((view) => document.body.dataset.view === view && document.querySelector('#content').children.length > 0, view);
      assert.equal(new URL(page.url()).pathname, expected);
    }
    await page.locator('.nav-btn[data-view="movies"]').click();
    await page.locator('#searchInput').fill('Quiet Coast'); await page.locator('#searchInput').press('Enter');
    await page.waitForFunction(() => document.body.dataset.view === 'search');
    const searchUrl = page.url(); assert.match(searchUrl, /\/search\?q=/);
    await page.locator('.store-media-card').first().click(); await page.waitForSelector('.detail-title');
    await page.reload(); await page.waitForSelector('.detail-title');
    await page.locator('.detail-back-btn').click(); await page.waitForFunction(() => document.body.dataset.view === 'search');
    assert.equal(page.url(), searchUrl); assert.equal(await page.locator('#searchInput').inputValue(), 'Quiet Coast');
    await page.goto(`${base}/movies/missing/not-in-library`); await page.getByRole('heading', { name: 'Title unavailable' }).waitFor();
    assert.match(page.url(), /\/movies\/missing\/not-in-library$/);
    await page.getByRole('button', { name: 'Browse Movies' }).click(); await page.waitForSelector('.store-catalog-row');
    // A slow metadata request cannot resurrect a detail page after navigation.
    delayCredits = true;
    await page.locator('.store-media-card').nth(8).click(); await page.waitForSelector('.detail-title');
    await page.locator('.nav-btn[data-view="settings"]').click(); await page.waitForTimeout(650);
    assert.equal(new URL(page.url()).pathname, '/settings'); assert.equal(await page.locator('.detail-card').count(), 0);
    delayCredits = false;
    // The native crossfade is covered in store-upgrades. Exercise the fallback here.
    await page.evaluate(() => { document.startViewTransition = undefined; });
    const before = await page.evaluate(() => window.pageFades);
    await page.locator('.nav-btn[data-view="account"]').click();
    assert.ok(await page.evaluate(() => window.pageFades) > before, 'Page navigation uses the short reveal');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedBefore = await page.evaluate(() => window.pageFades);
    await page.locator('.nav-btn[data-view="settings"]').click();
    assert.equal(await page.evaluate(() => window.pageFades), reducedBefore, 'Reduced motion disables the reveal');

    await page.setViewportSize({ width: 390, height: 850 });
    await page.goto(`${base}/mobile/tv-shows/show_0/the-observatory-1`); await page.waitForSelector('.detail-title');
    await page.reload(); await page.waitForSelector('.episode-row');
    assert.equal(await page.locator('.detail-title').innerText(), showTitle);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: path.join(output, 'store-show-deep-link-390.png') });
    await page.locator('.nav-btn[data-view="movies"]').click();
    assert.equal(new URL(page.url()).pathname, '/mobile/movies');
    await page.reload(); await page.waitForSelector('.store-catalog-row');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(JSON.stringify({ ok: true, checked: 'movie/show refresh and fresh-tab links, Back/Forward, settings/account routes, search origin after detail refresh, missing titles, stale metadata guards, short fade/reduced motion, mobile prefixes and overflow', screenshots: output }, null, 2));
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
