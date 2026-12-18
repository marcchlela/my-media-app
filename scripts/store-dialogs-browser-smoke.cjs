const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');
const csp = "default-src 'self'; img-src 'self' data: https://image.tmdb.org; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src https://www.youtube.com https://www.youtube-nocookie.com";

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  let releaseApp, releaseFont;
  const gate = new Promise((resolve) => { releaseApp = resolve; });
  let page;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      if (!location.origin.startsWith('http')) return;
      localStorage.setItem('myflix:appearance:user:1', 'video-store');
      localStorage.setItem('myflix:appearance:active-owner', 'user:1');
      window.themeFrames = []; window.cspViolations = [];
      addEventListener('securitypolicyviolation', (event) => window.cspViolations.push(event.violatedDirective));
      const observe = () => {
        if (document.body && getComputedStyle(document.body).visibility !== 'hidden') window.themeFrames.push(document.body.dataset.appTheme || 'uninitialized');
        if (window.themeFrames.length < 600) requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
      setInterval(() => {
        if (document.body && getComputedStyle(document.body).visibility !== 'hidden' && window.themeFrames.length < 600) window.themeFrames.push(document.body.dataset.appTheme || 'uninitialized');
      }, 25);
    });
    let submitted;
    await context.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      let payload = { ok: true };
      if (pathname === '/api/account/me') payload = { authenticated: true, user: { id: 1, firstName: 'Alex', lastName: 'Viewer', isAdmin: false }, allowSignup: true };
      else if (pathname === '/api/library') payload = library;
      else if (pathname.endsWith('/credits')) payload = creditsFixture;
      else if (pathname === '/api/account/suggestions') submitted = route.request().postDataJSON();
      else if (pathname.endsWith('/search')) payload = { results: Array.from({ length: 6 }, (_, index) => ({ id: 90 + index, title: index === 0 ? 'The Quiet Coast' : index === 1 ? 'A Longer Title for an Evening at the Video Club' : `Another Discovery ${index}`, release_date: '2024-01-01', poster_path: index === 2 ? null : index === 3 ? '/broken.png' : '/poster.png' })) };
      await route.fulfill({ json: payload });
    });
    await context.route('https://image.tmdb.org/**', (route) => route.fulfill(route.request().url().endsWith('/broken.png') ? { status: 404, body: '' }
      : { contentType: 'image/svg+xml', body: route.request().url().includes('fixture-person') ? portraitFixture : Buffer.from(library[0].posterPath.split(',')[1], 'base64') }));
    await context.route('**/*', async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp } });
    });
    await context.route('**/web/app.js', async (route) => { await gate; await route.continue(); });
    const fontGate = new Promise(resolve => { releaseFont = resolve; });
    await context.route('**/barlow-condensed-latin-800-normal.woff2', async route => {
      await fontGate;
      await route.continue();
    });
    page = await context.newPage(); const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${base}/desktop`, { waitUntil: 'commit' });
    await page.waitForSelector('.navbar'); await page.waitForTimeout(180);
    assert.equal(await page.locator('body').getAttribute('data-app-theme'), 'video-store', 'Saved body theme is applied before app.js or account fetch');
    assert.equal(await page.locator('.navbar').evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(21, 61, 133)');
    assert.deepEqual(await page.evaluate(() => [...new Set(window.themeFrames)]), ['video-store']);
    const checkLabels = () => page.locator('.nav-label').evaluateAll(labels => labels.every(label => {
      const rect = label.getBoundingClientRect();
      const button = label.closest('button').getBoundingClientRect();
      return rect.right <= button.right && rect.height <= parseFloat(getComputedStyle(label).lineHeight) + 1;
    }));
    assert.equal(await page.evaluate(() => document.fonts.check('800 21px "MyFlix Store Sign"')), false);
    // Playwright screenshots wait for document.fonts.ready, which would deadlock the gate.
    const session = await context.newCDPSession(page);
    const frame = await session.send('Page.captureScreenshot', { format:'png' });
    await session.detach();
    require('node:fs').writeFileSync(path.join(output, 'store-startup-fallback-1440.png'), Buffer.from(frame.data,'base64'));
    assert.equal(await checkLabels(), true, 'Labels fit on one line before the display font arrives');
    releaseFont();
    await page.evaluate(() => document.fonts.load('800 21px "MyFlix Store Sign"'));
    assert.equal(await checkLabels(), true, 'Labels still fit with the display font');
    await page.screenshot({ path: path.join(output, 'store-startup-before-app-1440.png') });
    releaseApp(); await page.waitForSelector('.store-window');
    await page.reload(); await page.waitForSelector('.store-window');
    assert.deepEqual(await page.evaluate(() => [...new Set(window.themeFrames)]), ['video-store']);
    await page.evaluate(() => document.fonts.ready);

    const noOverflow = async () => assert.equal(await page.locator('.lounge-dialog').evaluate((node) => node.scrollWidth > node.clientWidth + 1), false);
    for (const width of [1440, 390, 360]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 850 });
      await page.locator('#movieNightBtn').click(); await page.waitForSelector('.movie-night-wheel');
      const wheel = page.locator('.movie-night-wheel');
      assert.match(await wheel.evaluate((node) => getComputedStyle(node).backgroundImage), /conic-gradient/);
      assert.equal(await wheel.evaluate((node) => getComputedStyle(node, '::before').backgroundColor), 'rgb(243, 201, 78)');
      const checkWheel = async () => {
        // Capture both rectangles in the same frame while the dialog is moving.
        const [dx,dy,skew] = await wheel.evaluate(node => {
          const range = document.createRange();
          range.selectNodeContents(node.querySelector('span'));
          const label = range.getBoundingClientRect(), circle = node.getBoundingClientRect();
          return [label.x-circle.x+(label.width-circle.width)/2, label.y-circle.y+(label.height-circle.height)/2,
            circle.width-circle.height];
        });
        assert.ok(Math.abs(skew) < 1);
        assert.ok(Math.abs(dx) < 1 && Math.abs(dy) < 3, 'Spin text is centered');
      };
      await checkWheel();
      await page.locator('.lounge-dialog').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
      await checkWheel();
      await noOverflow(); await page.screenshot({ path: path.join(output, `store-wheel-ready-${width}.png`) });
      await wheel.click(); await page.waitForTimeout(250);
      assert.equal(await wheel.getAttribute('aria-busy'), 'true');
      assert.equal(await wheel.locator('.movie-night-wheel-disc').evaluate((node) => getComputedStyle(node).transitionDuration), '2.2s');
      assert.equal(await wheel.evaluate((node) => getComputedStyle(node).transform), 'none', 'Hub and label do not rotate');
      await page.waitForSelector('.movie-night-result.has-poster');
      await page.locator('.movie-night-result-poster').evaluate((node) => node.decode());
      await noOverflow(); await page.screenshot({ path: path.join(output, `store-wheel-result-${width}.png`) });
      await page.getByRole('button', { name: 'View selection' }).hover();
      assert.equal(await page.getByRole('button', { name: 'View selection' }).evaluate((node) => getComputedStyle(node).backgroundImage), 'none');
      await page.locator('.lounge-dialog-close').click();
      await page.locator('#suggestionBtn').click();
      await page.locator('.suggestion-form input').fill('Coast');
      await page.getByRole('button', { name: 'Search TMDB' }).click();
      await page.waitForFunction(() => document.querySelectorAll('.suggestion-poster-fallback').length === 2);
      await noOverflow(); await page.screenshot({ path: path.join(output, `store-suggestion-results-${width}.png`) });
      await page.locator('.suggestion-result').nth(2).click();
      assert.equal(await page.locator('.suggestion-selected-empty').isVisible(), true);
      await page.getByRole('button', { name: 'Choose another' }).click();
      await page.locator('.suggestion-result').first().click();
      await page.locator('img.suggestion-selected-poster').evaluate((node) => node.decode());
      await page.locator('.suggestion-note').fill('A good one for the club.');
      const submit = page.getByRole('button', { name: 'Send suggestion' });
      await submit.hover(); await page.waitForTimeout(200);
      assert.equal(await submit.evaluate((node) => getComputedStyle(node).backgroundImage), 'none');
      assert.equal(await submit.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(21, 58, 121)');
      if (width < 700) assert.ok((await page.locator('img.suggestion-selected-poster').boundingBox()).width >= 130);
      await noOverflow(); await page.screenshot({ path: path.join(output, `store-suggestion-selected-${width}.png`) });
      await submit.click(); await page.waitForSelector('.lounge-modal-overlay', { state: 'detached' });
      assert.equal(submitted.title, 'The Quiet Coast'); assert.equal(submitted.note, 'A good one for the club.');
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('#movieNightBtn').click(); await page.locator('.movie-night-wheel').click();
    await page.waitForSelector('.movie-night-result.has-poster');
    assert.equal(await page.locator('.movie-night-wheel-disc').evaluate((node) => getComputedStyle(node).transitionDuration), '0s');
    assert.deepEqual(await page.evaluate(() => window.cspViolations), []);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(JSON.stringify({ ok: true, checked: 'strict-CSP saved-theme first paint and refresh, Video Store wheel/hub/spin timing, centered text, responsive result posters, suggestion hover/submission and missing artwork, 1440/390/360 layouts, reduced motion', screenshots: output }, null, 2));
  } catch (error) {
    releaseFont?.();
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'store-dialog-failure.png') }).catch(() => {});
    throw error;
  } finally { releaseApp(); await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
