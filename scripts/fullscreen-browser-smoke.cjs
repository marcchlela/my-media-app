const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library } = require('./theme-browser-smoke.cjs');
const preview = require('./preview-video.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    const installed = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1234/chrome-win64/chrome.exe');
    const executablePath = process.env.MYFLIX_BROWSER_PATH || (require('node:fs').existsSync(installed) ? installed : undefined);
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const video = await preview(page, path.join(output, 'fullscreen-preview.webm'));
    const item = { ...library[1], playbackMarkers: {}, subtitles: [{ name: 'English', language: 'en', src: '/api/english.vtt' }] };
    await page.route('**/api/**', async (route) => {
      const name = new URL(route.request().url()).pathname;
      if (name.endsWith('/stream')) return preview.fulfill(route, video);
      if (name.endsWith('.vtt')) return route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00:00.000 --> 00:00:11.900\nA subtitle on the screen\n' });
      const json = name === '/api/library' ? [item] : name === '/api/account/me' ? { authenticated: false } : { directPlay: true, qualities: [] };
      await route.fulfill({ json });
    });
    await page.addInitScript(() => localStorage.setItem('myflix:appearance:guest', 'video-store'));
    await page.goto(base + '/movies');
    await page.locator('.store-media-card').first().click();
    await page.locator('.details-play-primary').click();
    await page.waitForFunction(() => player.readyState >= 2 && !player.paused);
    await page.evaluate(() => { player.loop = true; });
    await page.locator('#subtitleControls select').first().selectOption('0');
    await page.waitForFunction(() => player.textTracks[0]?.activeCues?.length);
    await page.locator('#fullscreenBtn').click();
    const fullscreen = (active) => page.waitForFunction((expected) => (document.fullscreenElement === playerStage) === expected, active, { timeout: 3000 });
    await fullscreen(true);
    await page.mouse.move(100, 100);
    await page.waitForFunction(() => getComputedStyle(playerControls).opacity === '0', null, { timeout: 8000 });
    const inspect = () => page.evaluate(() => {
      const bar = document.getElementById('playerControls');
      const box = (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return { x, y, width, height };
      };
      return {
        stage: box(playerStage), video: box(player), bar: box(bar), time: box(currentTimeLabel),
        opacity: getComputedStyle(bar).opacity, active: document.activeElement.id,
        subtitles: box(subtitleControls), activeCues: player.textTracks[0]?.activeCues?.length,
        line: player.textTracks[0]?.activeCues?.[0]?.line,
        visible: playerStage.classList.contains('controls-visible'),
      };
    });
    const idle = await inspect();
    await page.mouse.move(470, 260);
    await page.waitForTimeout(350);
    const awake = await inspect();
    await page.screenshot({ path: path.join(output, 'fullscreen-controls.png') });
    assert.equal(idle.opacity, '0');
    assert.equal(awake.opacity, '1');
    assert.ok(awake.time.y + awake.time.height <= awake.stage.height);
    assert.ok(awake.activeCues);
    assert.equal(idle.line, 'auto');
    assert.ok(awake.line < -1);
    assert.ok(await page.locator('#playerStage #subtitleControls select').first().isVisible());
    await page.getByLabel('Subtitle size', { exact: true }).selectOption('24px');
    await page.keyboard.press('f');
    await fullscreen(false);
    await page.waitForSelector('.player-panel > #subtitleControls');
    assert.equal(await page.locator('#subtitleControls select').first().inputValue(), '0');
    await page.locator('#timelineRange').focus();
    await page.keyboard.press('f');
    await fullscreen(true);
    await page.getByLabel('Subtitles', { exact: true }).selectOption('off');
    await page.getByLabel('Subtitles', { exact: true }).selectOption('0');
    await page.waitForFunction(() => player.textTracks[0]?.activeCues?.length);
    await page.locator('#player').dblclick();
    await fullscreen(false);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => player.paused), false, 'Double-click does not pause');
    await page.locator('#player').dblclick();
    await fullscreen(true);
    await page.mouse.move(120, 190);
    await page.waitForFunction(() => getComputedStyle(playerControls).opacity === '0', null, { timeout: 8000 });
    await page.mouse.move(220, 190);
    await page.locator('#playPauseBtn').click();
    await page.waitForFunction(() => player.paused);
    await page.locator('#fullscreenBtn').click();
    await fullscreen(false);
    assert.deepEqual(errors, []);
    console.log('PASS: fullscreen controls wake twice, subtitles stay visible and selectable, F, button and double-click toggle without interrupting playback.');
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
