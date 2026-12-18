const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  let viewer;
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      if (!location.origin.startsWith('http')) return;
      for (const owner of ['guest', 'user:1', 'user:2']) localStorage.setItem(`myflix:appearance:${owner}`, 'video-store');
      localStorage.setItem('myflix:appearance:active-owner', 'user:1');
    });
    let user = { id: 1, firstName: 'Alex', lastName: 'Viewer', isAdmin: false };
    let picks = { movies: [], shows: [] };
    const catalog = library.map((item) => ({ ...item, watchProgress: item.id === 'media_0' || item.showId === 'show_0'
      ? { percent: 98, updatedAt: Date.now() } : item.id === 'media_1' || item.id === 'media_112' ? { percent: 45, updatedAt: Date.now() } : null }));
    const publicCatalog = () => catalog.map((item) => ({ ...item,
      staffPickOrder: (item.isShow ? picks.shows.indexOf(item.showId) : picks.movies.indexOf(item.id)) < 0 ? null : item.isShow ? picks.shows.indexOf(item.showId) : picks.movies.indexOf(item.id),
      watchProgress: user?.id === 1 ? item.watchProgress : null,
    }));
    const management = () => ({
      movies: catalog.filter((item) => !item.isShow).map((item) => ({ id: item.id, title: item.title, hidden: false, available: true, unmatched: false, subtitles: [] })),
      shows: [...new Set(catalog.filter((item) => item.isShow).map((item) => item.showId))].map((id) => ({ id, title: catalog.find((item) => item.showId === id).showName, hidden: false, unmatched: false,
        seasons: [{ number: 1, episodes: catalog.filter((item) => item.showId === id).map((item) => ({ id: item.id, title: item.title, episode: item.episode.episode, available: true, subtitles: [] })) }] })),
      staffPicks: picks,
    });
    await context.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      let payload = { ok: true };
      if (pathname === '/api/account/me') payload = { authenticated: !!user, user, allowSignup: true };
      else if (pathname === '/api/library') payload = publicCatalog();
      else if (pathname === '/api/admin/library/manage') payload.library = management();
      else if (pathname === '/api/admin/library/staff-picks') {
        if (route.request().method() === 'PUT') picks = route.request().postDataJSON();
        payload.staffPicks = picks;
      } else if (pathname === '/api/admin/suggestions') payload.suggestions = [];
      else if (pathname === '/api/admin/overview') payload = { catalog: { movies: 100, shows: 10, episodes: 120 },
        storage: { volumes: { movies: { available: false }, tvShows: { available: false }, data: { available: false } } },
        system: { host: { hostname: 'Fixture server', uptimeSeconds: 60 }, memory: { usedPercent: 10 }, cpu: { cores: 4, model: 'Fixture CPU' }, tools: { ffmpeg: { available: true }, fingerprint: { available: true } } },
        streams: [], jobs: { active: [], recent: [] }, warnings: [] };
      else if (pathname.endsWith('/credits')) payload = creditsFixture;
      else if (pathname.includes('/tmdb/')) payload = { results: [] };
      await route.fulfill({ json: payload });
    });
    await context.route('https://image.tmdb.org/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: portraitFixture }));
    context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
    viewer = await context.newPage();
    await viewer.goto(`${base}/desktop`); await viewer.waitForSelector('.store-window');
    const shelf = (title) => viewer.locator('.store-shop-section').filter({ has: viewer.getByRole('heading', { name: title, exact: true }) });
    assert.equal(await shelf('Movies').locator('.store-media-card').count(), 0, 'No unselected movies silently appear in Lobby');
    assert.equal(await shelf('TV Shows').locator('.store-media-card').count(), 0);
    assert.equal(await viewer.locator('.store-picks-empty').count(), 2);

    const admin = await context.newPage(); await admin.goto(`${base}/admin`);
    await admin.locator('#adminNav [data-view="library"]').click();
    for (const id of ['media_0', 'media_7', 'media_2']) {
      await admin.locator(`[data-action="staff-pick"][data-id="${id}"]`).click();
      await admin.waitForSelector(`[data-action="staff-pick"][data-id="${id}"][aria-pressed="true"]`);
    }
    await admin.locator('[data-tab="shows"]').click();
    for (const id of ['show_1', 'show_0']) {
      const button = admin.locator(`[data-action="staff-pick"][data-id="${id}"]`);
      await button.evaluate((node) => { node.closest('details').open = true; }); await button.click();
      await admin.waitForSelector(`[data-action="staff-pick"][data-id="${id}"][aria-pressed="true"]`);
    }
    await admin.locator('[data-tab="staff"]').click();
    await admin.locator('.staff-pick-section .order-grip').nth(1).press('ArrowUp');
    await admin.waitForFunction(() => document.querySelector('.staff-pick-section .catalog-copy strong')?.textContent.startsWith('1. A Place Between'));
    assert.deepEqual(picks.movies, ['media_7', 'media_0', 'media_2']);
    await admin.screenshot({ path: path.join(output, 'store-staff-picks-admin-1440.png') });
    await admin.setViewportSize({ width: 390, height: 850 });
    await admin.waitForFunction(() => {
      const active = document.querySelector('.tab-strip .active');
      const tab = active.getBoundingClientRect(), strip = active.parentElement.getBoundingClientRect();
      return tab.left >= strip.left - 1 && tab.right <= strip.right + 1;
    }, null, { timeout: 3000 });
    assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await admin.screenshot({ path: path.join(output, 'store-staff-picks-admin-390.png') });
    await viewer.reload(); await viewer.waitForSelector('.store-window');
    const movieKeys = await shelf('Movies').locator('.store-media-card').evaluateAll((nodes) => nodes.map((node) => node.dataset.mediaKey));
    assert.deepEqual(movieKeys, ['movie:media_7', 'movie:media_0', 'movie:media_2']);
    assert.equal(await shelf('TV Shows').locator('.store-box-set').count(), 2);
    await viewer.screenshot({ path: path.join(output, 'store-curated-lobby-1440.png') });
    await viewer.bringToFront();
    const pick = shelf('Movies').locator('.store-media-card').first();
    await pick.evaluate(node => node.scrollIntoView({block:'center'}));
    const measure = () => pick.evaluate(node => ['.store-case','.store-card-information','.title'].map(
      selector => node.querySelector(selector).getBoundingClientRect().top));
    const [coverTop, infoTop, titleTop] = await measure();
    await pick.hover();
    await viewer.waitForFunction(top => {
      const node = document.querySelector('.store-media-card:hover .store-case');
      return node && Math.abs(node.getBoundingClientRect().top - top + 4) < .01;
    }, coverTop);
    assert.deepEqual((await measure()).slice(1), [infoTop, titleTop], 'Case lift keeps the captions stationary');
    assert.deepEqual(await pick.evaluate(node => {
      const style = getComputedStyle(node);
      return [style.backgroundColor,style.backgroundImage,style.boxShadow,getComputedStyle(node.querySelector('.store-case')).transform];
    }), ['rgba(0, 0, 0, 0)','none','none','none']);
    await viewer.screenshot({ path:path.join(output,'store-case-lift.png') });
    await viewer.mouse.move(0,0);
    await viewer.evaluate(() => {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = update => {
        const transition = start(update);
        window.lastPageTransition = transition.ready.then(() => document.getAnimations()
          .some(animation => animation.effect.pseudoElement === '::view-transition-new(root)'), () => false);
        return transition;
      };
    });
    await viewer.setViewportSize({ width: 390, height: 850 });
    await viewer.screenshot({ path: path.join(output, 'store-curated-lobby-390.png') });
    await viewer.setViewportSize({ width: 1440, height: 1000 });

    await viewer.locator('.nav-btn[data-view="movies"]').click();
    assert.equal(await viewer.evaluate(() => window.lastPageTransition),true,'Catalog transition is animated');
    await viewer.locator('#watchStatusFilter').selectOption('watched');
    await viewer.waitForFunction(() => document.querySelectorAll('.store-media-card').length === 1);
    assert.equal(await viewer.locator('.store-media-card').getAttribute('data-media-key'), 'movie:media_0');
    await viewer.locator('#watchStatusFilter').selectOption('unwatched');
    await viewer.waitForFunction(() => document.querySelector('.store-more-count')?.textContent === 'Showing 24 of 99 movies');
    assert.equal(await viewer.locator('.store-media-card[data-media-key="movie:media_1"]').count(), 1, 'Partially watched movies remain unfinished');
    await viewer.screenshot({ path: path.join(output, 'store-watch-filter-1440.png') });
    await viewer.locator('.nav-btn[data-view="shows"]').click();
    await viewer.locator('#watchStatusFilter').selectOption('watched');
    await viewer.waitForFunction(() => document.querySelectorAll('.store-media-card').length === 1);
    assert.equal(await viewer.locator('.store-media-card').getAttribute('data-media-key'), 'show:show_0');
    await viewer.locator('#watchStatusFilter').selectOption('unwatched');
    await viewer.waitForFunction(() => document.querySelectorAll('.store-media-card').length === 9);
    assert.equal(await viewer.locator('.store-media-card[data-media-key="show:show_1"]').count(), 1, 'A started but unfinished series remains unwatched');
    await viewer.locator('.store-media-card').first().click(); await viewer.waitForSelector('.store-case-back');
    assert.equal(await viewer.locator('.detail-poster-frame.store-box-set').count(), 1);
    assert.equal(await viewer.locator('.details-play-primary').count(), 1);
    await viewer.bringToFront();
    const back = viewer.locator('.detail-back-btn');
    const assertCenteredBack = async () => {
      const box = await back.boundingBox(), icon = await back.locator('svg').boundingBox();
      assert.equal(box.width, 44); assert.equal(box.height, 44);
      assert.ok(Math.abs(box.x + box.width / 2 - icon.x - icon.width / 2) < .5, 'Back icon is horizontally centered');
      assert.ok(Math.abs(box.y + box.height / 2 - icon.y - icon.height / 2) < .5, 'Back icon is vertically centered');
    };
    await assertCenteredBack();
    await back.hover();
    await viewer.waitForFunction(() => getComputedStyle(document.querySelector('.detail-back-btn')).filter === 'brightness(1.08)');
    assert.equal(await back.evaluate((node) => getComputedStyle(node).filter), 'brightness(1.08)');
    await viewer.screenshot({ path: path.join(output, 'store-back-hover-1440.png') });
    await viewer.mouse.down();
    await viewer.waitForFunction(() => getComputedStyle(document.querySelector('.detail-back-btn')).scale === '0.97');
    assert.equal(await back.evaluate((node) => Number(getComputedStyle(node).scale)), .97, 'Press feedback is visible');
    await viewer.screenshot({ path: path.join(output, 'store-back-pressed-1440.png') });
    await viewer.mouse.move(5, 5); await viewer.mouse.up(); await viewer.waitForTimeout(220);
    assert.ok(['1', 'none'].includes(await back.evaluate((node) => getComputedStyle(node).scale)), 'Release restores the button');
    await back.focus(); await viewer.keyboard.press('Tab'); await viewer.keyboard.press('Shift+Tab');
    assert.equal(await back.evaluate((node) => node.matches(':focus-visible')), true);
    assert.equal(await back.evaluate((node) => getComputedStyle(node).outlineStyle), 'solid');
    await viewer.setViewportSize({ width: 390, height: 850 });
    await assertCenteredBack();
    await viewer.screenshot({ path: path.join(output, 'store-back-centered-390.png') });
    await viewer.setViewportSize({ width: 1440, height: 1000 });
    await viewer.emulateMedia({ reducedMotion: 'reduce' });
    await back.hover(); await viewer.mouse.down();
    assert.equal(await back.evaluate((node) => getComputedStyle(node).scale), 'none');
    assert.equal(await back.evaluate((node) => getComputedStyle(node).transitionDuration), '0s');
    await viewer.mouse.move(5, 5); await viewer.mouse.up();
    await viewer.emulateMedia({ reducedMotion: 'no-preference' });
    await viewer.locator('.details-person-portrait').evaluateAll((nodes) => Promise.all(nodes.map((node) => node.decode().catch(() => {}))));
    await viewer.screenshot({ path: path.join(output, 'store-case-back-show-1440.png') });
    await viewer.locator('.detail-back-btn').click();

    await viewer.locator('.nav-btn[data-view="movies"]').click();
    await viewer.locator('#watchStatusFilter').selectOption('all');
    await viewer.waitForFunction(() => document.querySelectorAll('.store-media-card').length === 24);
    await viewer.getByRole('button', { name: 'Load more movies' }).click();
    await viewer.getByRole('button', { name: 'Load more movies' }).click();
    for (const width of [1440, 390]) {
      await viewer.setViewportSize({ width, height: 1000 }); await viewer.waitForTimeout(180);
      const card = viewer.locator('.store-media-card').nth(50);
      await card.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      const key = await card.getAttribute('data-media-key'), before = await card.boundingBox();
      await card.click(); await viewer.waitForSelector('.store-case-back');
      assert.equal(await viewer.locator('.store-technical-strip').count(), 1);
      assert.equal(await viewer.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await viewer.screenshot({ path: path.join(output, `store-case-back-movie-${width}.png`) });
      await viewer.locator('.detail-back-btn').click();
      await viewer.waitForFunction((id) => document.activeElement?.dataset.mediaKey === id, key);
      const after = await viewer.locator(`[data-media-key="${key}"]`).boundingBox();
      assert.ok(Math.abs(after.y - before.y) < 2, `Exact shelf/title position is restored at ${width}`);
      assert.equal(await viewer.locator('.store-media-card').count(), 72);
    }
    await viewer.locator('#watchStatusFilter').selectOption('watched');
    user = { ...user, id: 2 }; await viewer.evaluate(() => refreshSessionAndLibrary({ goHome: false }));
    assert.equal(await viewer.locator('#watchStatusFilter').inputValue(), 'all');
    await viewer.locator('#watchStatusFilter').selectOption('watched'); await viewer.waitForSelector('.store-empty');
    user = null; await viewer.evaluate(() => refreshSessionAndLibrary({ goHome: false }));
    assert.equal(await viewer.locator('#watchStatusFilter').isDisabled(), true);
    assert.equal(await viewer.locator('.store-media-card').count(), 24, 'Guests cannot inherit account watch filters');
    await admin.close(); await context.close(); assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checked: 'admin pick selection/order, curated/empty Lobby shelves, watched/unfinished movies and shows, box sets, case backs, exact desktop/mobile shelf restoration with 72 loaded titles, account and guest isolation', screenshots: output }, null, 2));
  } catch (error) {
    if (viewer && !viewer.isClosed()) await viewer.screenshot({ path: path.join(output, 'store-upgrades-failure.png') }).catch(() => {});
    throw error;
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
