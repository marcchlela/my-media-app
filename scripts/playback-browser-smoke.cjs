const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library } = require('./theme-browser-smoke.cjs');
const preview = require('./preview-video.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const installed = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1234/chrome-win64/chrome.exe');
    const executablePath = process.env.MYFLIX_BROWSER_PATH || (require('node:fs').existsSync(installed) ? installed : undefined);
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const video = await preview(page, path.resolve(__dirname, '../.data/theme-previews/resume.webm'));
    const watchProgress = { position: 6, duration: 12, percent: 50, updatedAt: Date.now() };
    const items = [
      { ...library[1], watchProgress, runtime: null },
      { ...library[100], watchProgress, runtime: 135, playbackMarkers: { creditsStart: 6 } },
      { ...library[101], watchProgress: null, available: false, streamUrl: null },
      { ...library[102], watchProgress: null, runtime: 110 },
    ];
    const saves = [];
    let offline = true;
    await page.route('**/api/**', async (route) => {
      const name = new URL(route.request().url()).pathname;
      if (name.endsWith('/stream')) return preview.fulfill(route, video);
      if (name === '/api/account/progress') {
        saves.push(route.request().postDataJSON());
        if (offline) return route.fulfill({ status: 503, json: {} });
      }
      const json = name === '/api/library' ? items : name === '/api/account/me'
        ? { authenticated: true, user: { id: 1, firstName: 'Test' } } : { ok: true, directPlay: true, qualities: [] };
      await route.fulfill({ json });
    });
    await page.addInitScript(() => localStorage.setItem('myflix:appearance:user:1', 'video-store'));
    await page.goto(base + '/movies');
    await page.locator('.store-media-card').first().click();
    const primary = page.locator('.details-play-primary');
    assert.equal(await primary.innerText(), 'Resume');
    await primary.click();
    await page.waitForSelector('.progress-sync-warning:not([hidden])');
    assert.ok(saves[0].position >= 6);
    await page.waitForFunction(() => player.currentTime > 6.6);
    await page.evaluate(() => player.pause());
    offline = false;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await page.waitForSelector('.progress-sync-warning[hidden]', { state: 'attached' });
    assert.ok(saves.length >= 2);
    assert.equal(saves[1].playbackId, saves[0].playbackId);
    assert.ok(saves[1].playedSeconds < 5);
    const paused = saves.at(-1);
    assert.ok(paused.startedAt > 0 && paused.endedAt > paused.startedAt);
    assert.ok(paused.startPosition >= 5.95 && paused.startPosition < 6.5);
    assert.ok(paused.endPosition > 6.5 && paused.playedSeconds > 0);
    const seekSave = page.waitForRequest(request => request.url().endsWith('/api/account/progress')
      && request.postDataJSON().position < 3);
    await page.evaluate(async () => {
      const done = new Promise(resolve => player.addEventListener('seeked', resolve, { once: true }));
      player.currentTime = 2;
      await done;
      window.dispatchEvent(new Event('pagehide'));
    });
    const seek = (await seekSave).postDataJSON();
    assert.equal(seek.endedAt, paused.endedAt);
    assert.equal(seek.endPosition, paused.endPosition);
    assert.equal(seek.playedSeconds, paused.playedSeconds);
    assert.equal(seek.playbackId, paused.playbackId);
    await page.evaluate(() => player.play());
    await page.waitForFunction(() => player.currentTime > 2.5);
    const resumedSave = page.waitForRequest(request => request.url().endsWith('/api/account/progress')
      && request.postDataJSON().playedSeconds > seek.playedSeconds);
    await page.evaluate(() => player.pause());
    const resumed = (await resumedSave).postDataJSON();
    assert.equal(resumed.playbackId, paused.playbackId);
    assert.equal(resumed.startedAt, paused.startedAt);
    assert.ok(resumed.endPosition < paused.endPosition);
    assert.ok(resumed.endedAt > paused.endedAt);
    const nextSession = page.waitForRequest(request => {
      if (!request.url().endsWith('/api/account/progress')) return false;
      const body = request.postDataJSON();
      return body.playbackId !== resumed.playbackId && body.playedSeconds > 0;
    });
    await page.evaluate(async () => {
      const realNow = Date.now;
      Date.now = () => realNow() + 31 * 60 * 1000;
      await player.play();
    });
    await page.waitForFunction(() => player.currentTime > 3.2);
    await page.evaluate(() => player.pause());
    const afterBreak = (await nextSession).postDataJSON();
    assert.ok(afterBreak.startedAt - resumed.endedAt >= 30 * 60 * 1000);
    assert.ok(afterBreak.playedSeconds < 3);
    assert.ok(Math.abs(afterBreak.startPosition - resumed.position) < 0.3);
    await page.locator('#timelineRange').hover();
    await page.waitForSelector('#seekPreview video:not([hidden])');
    await page.evaluate(() => closePlayer());
    await page.getByText('Start Over', { exact: true }).click();
    await page.waitForFunction(() => player.readyState >= 2 && !player.paused);
    assert.ok(await page.evaluate(() => player.currentTime < 3));
    await page.evaluate(() => closePlayer());
    await page.goto(base + '/tv-shows');
    await page.locator('.store-media-card').first().click();
    await primary.click();
    await page.locator('#nextEpisodeBtn').click();
    await page.waitForFunction((id) => currentPlayerItem?.id === id && player.readyState >= 2, items[3].id);
    assert.ok(saves.some((save) => save.mediaId === items[1].id && save.percent === 100));
    await page.evaluate(() => closePlayer());
    await page.evaluate(() => openMovieNight());
    await page.locator('select').filter({ has: page.locator('option[value="90"]') }).selectOption('90');
    await page.locator('.movie-night-wheel').click();
    await page.getByText('NO MATCHES').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: Resume, failed sync/retry, session timestamps, paused seek, played time, scrub preview, Start Over, missing episode, credits completion, runtime limits.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
