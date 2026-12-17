const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  let page;
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await context.addInitScript(() => {
      for (const owner of ['guest', 'user:1']) localStorage.setItem(`myflix:appearance:${owner}`, 'video-store');
      localStorage.setItem('myflix:appearance:active-owner', 'user:1');
    });
    page = await context.newPage();
    const video = await require('./preview-video.cjs')(page, path.join(output, 'release-preview.webm'));
    const errors = [], requests = [], progress = [];
    let failure = false, empty = false, slow = false;
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await context.route('**/api/**', async (route) => {
      const name = new URL(route.request().url()).pathname;
      let payload = { ok: true }, status = 200;
      if (name === '/api/account/me') payload = { authenticated: true, user: { id: 1, firstName: 'Alex', lastName: 'Viewer', isAdmin: false }, allowSignup: true };
      else if (name === '/api/library') {
        if (slow) await new Promise((resolve) => setTimeout(resolve, 900));
        status = failure ? 503 : 200; payload = failure ? { error: 'Unavailable' } : empty ? [] : library;
      } else if (name === '/api/account/stats') {
        if (slow) await new Promise((resolve) => setTimeout(resolve, 900));
        payload.stats = { watchedHours: 12, moviesWatched: 2, episodesWatched: 4, showsStarted: 1 };
      } else if (name.endsWith('/credits')) {
        if (slow) await new Promise((resolve) => setTimeout(resolve, 900));
        payload = creditsFixture;
      } else if (name.endsWith('/stream')) { await require('./preview-video.cjs').fulfill(route, video); return; }
      else if (name === '/api/account/progress') progress.push(route.request().postDataJSON());
      else if (name.endsWith('/playback-options')) payload = { directPlay: true, hlsAvailable: false, qualities: [] };
      else if (name.endsWith('/images')) { await new Promise((resolve) => setTimeout(resolve, 900)); payload = { posters: [] }; }
      else if (name.includes('/tmdb/')) payload = { results: [] };
      await route.fulfill({ status, json: payload }).catch(() => {});
    });
    await context.route('https://image.tmdb.org/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: portraitFixture }));
    const fit = async (label) => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, label);
      if (await page.locator('.lounge-dialog').count()) assert.equal(await page.locator('.lounge-dialog').evaluate((node) => node.scrollWidth > node.clientWidth + 1), false, `${label}: dialog overflow`);
    };
    for (const width of [360, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of ['/mobile', '/mobile/movies', '/mobile/tv-shows', '/mobile/settings', '/mobile/account']) {
        await page.goto(base + route); await page.waitForFunction(() => document.querySelector('#content')?.getAttribute('aria-busy') !== 'true' && document.querySelector('#content')?.children.length);
        await page.evaluate(() => document.fonts.ready); await fit(`${route}/${width}`);
        if (width < 700) {
          const nav = await page.locator('#mobileNav').boundingBox();
          assert.ok(nav && nav.y + nav.height <= 901 && nav.y > 790, 'Bottom tabs stay inside the mobile viewport');
          assert.equal(await page.locator('.home-rail-btn:visible').count(), 0);
        }
        await page.screenshot({ path: path.join(output, `release-${route.split('/').pop() || 'home'}-${width}.png`) });
      }
    }
    await page.setViewportSize({ width: 360, height: 800 });
    slow = true;
    await page.goto(`${base}/mobile/movies`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ui-loading-catalog'); await fit('Catalog skeleton');
    assert.equal(await page.locator('.ui-skeleton').first().evaluate((node) => getComputedStyle(node).animationName), 'none');
    await page.screenshot({ path: path.join(output, 'release-loading-360.png') });
    await page.waitForSelector('.store-catalog-row');
    failure = true; await page.reload(); await page.waitForSelector('.ui-state'); await fit('Library failure');
    assert.equal(await page.evaluate(() => libraryItems.length), 0, 'Failed refreshes cannot retain another account collection');
    await page.screenshot({ path: path.join(output, 'release-error-360.png') });
    failure = false; await page.getByRole('button', { name: 'Try again', exact: true }).click(); await page.waitForSelector('.store-catalog-row');
    empty = true; await page.reload(); await page.waitForSelector('.store-empty'); await fit('Empty library');
    empty = false; await page.reload(); await page.waitForSelector('.store-media-card');
    await page.locator('.store-media-card').first().click(); await page.waitForSelector('.ui-loading-credits', { state: 'attached' });
    await page.locator('.mobile-details-disclosure summary').click(); await fit('Details skeleton');
    await page.waitForFunction(() => !detailState?.loading);
    await page.getByRole('button', { name: 'Edit Poster', exact: true }).click();
    await page.getByRole('button', { name: 'Choose from TMDB', exact: true }).click();
    await page.waitForSelector('.poster-picker-grid .ui-loading'); await fit('Poster skeleton');
    await page.waitForSelector('.poster-picker-grid .ui-loading', { state: 'detached' });
    await page.getByRole('button', { name: 'Close poster picker' }).click();
    await page.goto(`${base}/mobile/tv-shows`); await page.waitForSelector('.store-media-card');
    await page.locator('.store-media-card').first().click(); await page.waitForSelector('.episode-play');
    await page.waitForFunction(() => !detailState?.loading); await fit('Episode details');
    await page.screenshot({ path: path.join(output, 'release-episodes-360.png') });
    await page.locator('.episode-play').first().click();
    await page.waitForFunction(() => player.readyState >= 2 && player.currentTime > 0);
    await page.evaluate(() => { player.pause(); player.currentTime = 0.2; updatePlayerMarkerActions(); });
    const stage = await page.locator('#playerStage').boundingBox(), marker = await page.locator('#skipIntroBtn').boundingBox();
    assert.ok(marker && marker.x >= stage.x && marker.y >= stage.y && marker.x + marker.width <= stage.x + stage.width + 1, 'Intro button fits mobile video');
    await page.locator('#skipIntroBtn').click();
    await page.waitForFunction(() => !player.paused && player.currentTime >= 1);
    await page.evaluate(() => { player.pause(); player.currentTime = 1.7; updatePlayerMarkerActions(); });
    await page.locator('#nextEpisodeBtn:not(.hidden)').waitFor();
    const previous = await page.evaluate(() => currentPlayerItem.id), next = await page.evaluate(() => currentPlayerNextEpisode.id);
    await page.screenshot({ path: path.join(output, 'release-next-episode-360.png') });
    await page.locator('#nextEpisodeBtn').click();
    await page.waitForFunction((id) => currentPlayerItem.id === id && player.readyState >= 2, next);
    await page.waitForFunction(() => player.readyState >= 2);
    assert.ok(progress.some((item) => item.mediaId === previous && item.position >= 1.6), 'Next episode saves outgoing position immediately');
    // The fixture shows Skip Intro before 1s and Next Episode after 1.5s.
    await page.evaluate(() => { player.pause(); player.currentTime = 1.2; updatePlayerMarkerActions(); });
    await page.waitForFunction(() => !player.seeking);
    const videoBox = await page.locator('#player').boundingBox();
    const tap = () => page.touchscreen.tap(videoBox.x + videoBox.width * 0.85, videoBox.y + videoBox.height * 0.42);
    await tap();
    await tap();
    await page.waitForTimeout(400);
    const tapped = await page.evaluate(() => ({ paused: player.paused, time: player.currentTime, fullscreen: !!document.fullscreenElement }));
    assert.ok(tapped.paused && tapped.time >= 11 && !tapped.fullscreen, 'Double tap seeks without changing play or fullscreen: ' + JSON.stringify(tapped));
    await page.evaluate(() => { playback.write('autoplay', '1'); player.currentTime = player.duration - 0.2; player.play(); });
    await page.locator('#cancelNext').waitFor({ timeout: 4000 });
    await page.locator('#cancelNext').tap();
    assert.ok(await page.evaluate(() => nextCountdown === null && player.ended));
    await page.evaluate(() => { player.currentTime = 0.5; updatePlayerMarkerActions(); });
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await page.setViewportSize({ width, height }); await fit('Playback');
      await page.evaluate(() => { showPlayerControls(false); player.pause(); });
      assert.equal(await page.locator('.player-range-shell').isVisible(), false, 'Touch playback uses mute and device volume, not a sticky hover slider');
      const controls = await page.locator('.player-controls').boundingBox(), screen = await page.locator('#playerStage').boundingBox();
      assert.ok(controls.x >= screen.x && controls.y >= screen.y && controls.x + controls.width <= screen.x + screen.width + 1, 'Controls fit inside the video');
      await page.screenshot({ path: path.join(output, `release-player-${width}.png`) });
    }
    await page.evaluate(() => closePlayer());
    assert.equal(requests.some((name) => name.endsWith('.glb') || name.endsWith('drive-in.bundle.js')), false, 'Video Store does not download Midnight graphics');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, checked: 'Touch/mobile 360/390/tablet768 pages, bottom navigation, no overflow, reduced-motion skeletons, load failure/retry, empty library, cast/poster loading, real episode playback, Skip Intro, Next Episode and outgoing progress, landscape player, no 3D downloads', screenshots: output }, null, 2));
    await context.close();
  } catch (error) {
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'release-failure.png') }).catch(() => {});
    throw error;
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
