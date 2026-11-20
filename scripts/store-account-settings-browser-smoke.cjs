const assert = require('node:assert/strict');
const path = require('node:path');
const { server, library, creditsFixture, portraitFixture } = require('./theme-browser-smoke.cjs');
const { chromium } = require(process.env.MYFLIX_PLAYWRIGHT_PATH || '../.data/theme-tools/package');
const output = path.resolve(__dirname, '../.data/theme-previews');

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.MYFLIX_BROWSER_PATH || 'C:/Users/User/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe', headless: true });
  let page;
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
    await context.addInitScript(() => {
      if (!location.origin.startsWith('http')) return;
      for (const owner of ['guest', 'user:1']) localStorage.setItem(`myflix:appearance:${owner}`, 'video-store');
      localStorage.setItem('myflix:appearance:active-owner', 'user:1');
    });
    let user = { id: 1, firstName: 'Alex', lastName: 'Viewer', email: 'alex.viewer@example.test', isAdmin: true };
    let noFavorites = false, profileDelay = false, scanCount = 0, metadataCount = 0;
    const requests = [], errors = [];
    await context.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      requests.push(pathname);
      let payload = { ok: true }, status = 200;
      if (pathname === '/api/account/me') payload = { authenticated: !!user, user, allowSignup: true };
      else if (pathname === '/api/account/logout') user = null;
      else if (pathname === '/api/library') payload = library.map((item) => ({ ...item, isFavorite: !!user && !noFavorites && (['media_0', 'media_2'].includes(item.id) || item.showId === 'show_0'), customPosterTmdbPath: item.id === 'media_0' ? library[4].posterPath : null }));
      else if (pathname === '/api/account/stats') payload.stats = { watchedHours: 42.5, moviesWatched: 8, showsStarted: 3, episodesWatched: 12 };
      else if (pathname === '/api/admin/status') payload = { catalog: { movies: 100, shows: 10, episodes: 120 }, mediaSources: [{ available: true }, { available: false }], scan: { running: false, filesScanned: 220, new: scanCount, updated: 2, unavailable: 0 }, metadata: { running: false, matched: metadataCount, unmatched: 2, failed: 0 } };
      else if (pathname === '/api/admin/library/scan') scanCount++;
      else if (pathname === '/api/admin/library/metadata/refresh') metadataCount++;
      else if (pathname === '/api/account/profile') {
        const body = route.request().postDataJSON(), saved = user && { ...user, ...body };
        if (!body.firstName.trim()) { status = 400; payload = { error: 'First name is required.', fieldErrors: { firstName: 'First name is required.' } }; }
        else { if (profileDelay) await new Promise((resolve) => setTimeout(resolve, 500)); if (user) user = saved; payload.user = saved; }
      } else if (pathname === '/api/account/password') {
        if (route.request().postDataJSON().currentPassword !== 'correct-password') { status = 400; payload = { error: 'Current password is incorrect.', fieldErrors: { currentPassword: 'Current password is incorrect.' } }; }
      } else if (pathname.endsWith('/credits')) payload = creditsFixture;
      else if (pathname.includes('/tmdb/')) payload = { results: [] };
      await route.fulfill({ status, json: payload }).catch(() => {});
    });
    await context.route('https://image.tmdb.org/**', (route) => route.fulfill({ contentType: 'image/svg+xml', body: portraitFixture }));
    page = await context.newPage(); page.on('pageerror', (error) => errors.push(error.message));
    const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.goto(`${base}/settings`); await page.waitForSelector('.admin-stat-grid strong');
    await page.evaluate(() => document.fonts.ready);
    const sound = page.getByLabel('Cinema sound effects', { exact: true });
    await sound.check();
    await page.getByLabel('Default subtitle size', { exact: true }).selectOption('24px');
    await page.reload(); await page.waitForSelector('.admin-stat-grid strong');
    assert.equal(await sound.isChecked(), true);
    assert.equal(await page.getByLabel('Default subtitle size', { exact: true }).inputValue(), '24px');
    assert.deepEqual(await page.locator('.admin-stat-grid strong').allTextContents(), ['100', '10', '120', '1/2']);
    for (const width of [1918, 1440, 768, 390, 360]) {
      await page.setViewportSize({ width, height: width >= 1440 ? 1100 : 900 });
      await page.locator('.main').evaluate((node) => { node.scrollTop = 0; }); await page.evaluate(() => scrollTo(0, 0));
      await noOverflow();
      const appearance = await page.locator('.appearance-panel').boundingBox(), prefs = await page.locator('.playback-preferences-panel').boundingBox();
      assert.ok(prefs.width <= 640.5 && prefs.width <= appearance.width);
      if (width >= 1440) assert.ok(prefs.width < appearance.width * .7, 'Playback controls do not stretch across the page');
      for (const item of await page.locator('.admin-stat-grid > span').all()) {
        const value = await item.locator('strong').boundingBox(), label = await item.locator('small').boundingBox();
        assert.ok(label.y >= value.y + value.height, 'Count and label remain separate');
      }
      await page.screenshot({ path: path.join(output, `store-settings-${width}.png`) });
      await page.locator('.library-management-panel').screenshot({ path: path.join(output, `store-library-controls-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.getByRole('button', { name: 'Rescan Library', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.admin-library-status')?.textContent.includes('1 new'));
    assert.equal(scanCount, 1);
    await page.getByRole('button', { name: 'Refresh Missing Metadata', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.admin-library-status')?.textContent.includes('1 matched'));
    assert.equal(metadataCount, 1);
    await page.locator('.nav-btn[data-view="account"]').click(); await page.waitForSelector('.viewing-stat-card');
    assert.ok(await page.locator('.account-collection-section').evaluate((node) => !!(node.compareDocumentPosition(document.querySelector('.viewing-stats-panel')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    assert.equal(await page.locator('.account-favorites-grid .store-media-card').count(), 3);
    assert.equal(await page.locator('.account-favorites-grid .store-shelf-board').count(), 1);
    assert.equal(await page.locator('.account-favorites-grid .store-box-set').count(), 1);
    const image = page.locator('.account-favorites-grid [data-media-key="movie:media_0"] .store-case-poster');
    assert.equal(await image.getAttribute('src'), library[4].posterPath, 'Personal poster is preserved on the shelf');
    for (const width of [1918, 1440, 768, 390, 360]) {
      await page.setViewportSize({ width, height: width >= 1440 ? 1100 : 900 });
      await page.locator('.main').evaluate((node) => { node.scrollTop = 0; }); await page.evaluate(() => scrollTo(0, 0));
      await noOverflow(); await page.screenshot({ path: path.join(output, `store-account-${width}.png`) });
      await page.locator('.viewing-stats-panel').screenshot({ path: path.join(output, `store-account-statistics-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1100 });
    const family = await page.locator('.membership-card .account-title').evaluate((node) => getComputedStyle(node).fontFamily);
    await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'First name', exact: true }).evaluate((node) => getComputedStyle(node).fontFamily), family);
    assert.equal(await page.locator('.profile-name-editor .account-actions').count(), 0, 'Buttons stay outside name fields');
    await page.getByRole('textbox', { name: 'First name', exact: true }).fill('');
    await page.getByRole('button', { name: 'Save Profile', exact: true }).click();
    await page.waitForSelector('.profile-name-input.has-error');
    await page.getByRole('textbox', { name: 'First name', exact: true }).fill('Alexis');
    await page.getByRole('button', { name: 'Save Profile', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.account-title')?.textContent === 'Alexis Viewer');
    await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 900 });
    await noOverflow(); await page.screenshot({ path: path.join(output, 'store-account-edit-390.png') });
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Change Password', exact: true }).click();
    await page.locator('[name="currentPassword"]').fill('incorrect');
    await page.locator('[name="newPassword"]').fill('new-password'); await page.locator('[name="confirmPassword"]').fill('new-password');
    await page.getByRole('button', { name: 'Update Password', exact: true }).click();
    await page.waitForSelector('.password-modal .auth-input.has-error');
    await page.screenshot({ path: path.join(output, 'store-password-error-390.png') });
    await page.locator('[name="currentPassword"]').fill('correct-password');
    await page.getByRole('button', { name: 'Update Password', exact: true }).click();
    await page.waitForSelector('.password-modal', { state: 'detached' });
    const key = await page.locator('.account-favorites-grid .store-media-card').first().getAttribute('data-media-key');
    await page.locator('.account-favorites-grid .store-media-card').first().click(); await page.waitForSelector('.detail-title');
    await page.locator('.detail-back-btn').click(); await page.waitForSelector('.account-favorites-grid');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.mediaKey), key);
    noFavorites = true; await page.reload(); await page.waitForSelector('.account-collection-empty');
    assert.equal(await page.locator('.viewing-stats-panel').isVisible(), true, 'Empty collections do not suppress statistics');
    user.isAdmin = false;
    const normalStart = requests.length; await page.goto(`${base}/settings`); await page.waitForSelector('.playback-preferences-panel');
    assert.equal(await page.locator('.library-management-panel').count(), 0);
    assert.equal(requests.slice(normalStart).some((path) => path.startsWith('/api/admin/')), false, 'Normal settings do not request admin APIs');
    await page.goto(`${base}/account`); await page.waitForSelector('.membership-card');
    profileDelay = true;
    await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
    await page.getByRole('textbox', { name: 'First name', exact: true }).fill('Late save');
    await page.getByRole('button', { name: 'Save Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Log Out', exact: true }).click();
    await page.getByRole('button', { name: 'Log In', exact: true }).waitFor(); await page.waitForTimeout(650);
    assert.equal(await page.evaluate(() => currentUser), null, 'A delayed profile save cannot restore a logged-out account');
    assert.equal(await page.locator('.viewing-stats-panel,.account-collection-section').count(), 0);
    await noOverflow(); await page.screenshot({ path: path.join(output, 'store-account-guest-390.png') });
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    await page.waitForSelector('.auth-modal'); await noOverflow();
    assert.deepEqual(errors, []); await context.close();
    console.log(JSON.stringify({ ok: true, checked: '1918/1440/768/390/360 layouts, compact persistent preferences, admin counts/scans/permissions, membership editing and validation, password flow, collection-before-statistics including empty/guest states, custom posters, shelf Back position and delayed-save logout safety', screenshots: output }, null, 2));
  } catch (error) {
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'store-account-settings-failure.png') }).catch(() => {});
    throw error;
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
})().catch((error) => { console.error(error); server.close(); process.exitCode = 1; });
