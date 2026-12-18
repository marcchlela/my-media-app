// Run inside the production image with disposable /data and a read-only root.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const app = spawn(process.execPath, ['server.js'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SCAN_ON_STARTUP: 'false', PORT: '3000' } });
let logs = '';
app.stdout.on('data', (chunk) => { logs += chunk; });
app.stderr.on('data', (chunk) => { logs += chunk; });
(async () => {
  const base = 'http://127.0.0.1:3000';
  try {
    let healthy = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      healthy = await fetch(`${base}/health`).then((response) => response.ok).catch(() => false);
      if (healthy) break;
      if (app.exitCode !== null) throw new Error(logs);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.ok(healthy, logs);
    for (const route of ['/desktop', '/mobile', '/movies', '/tv-shows', '/settings', '/account', '/search?q=test', '/collections/1/test', '/mobile/collections/1/test']) {
      const response = await fetch(base + route);
      assert.equal(response.status, 200, route);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const html = await response.text();
      const assets = [...html.matchAll(/(?:src|href)="((?:\/web|\/vendor)\/[^"?]+\.(?:js|css)\?v=[a-f0-9]{16})"/g)];
      assert.ok(assets.length > 10, 'Versioned runtime assets');
      for (const [, asset] of assets) {
        const result = await fetch(base + asset);
        assert.equal(result.status, 200, asset);
        assert.match(result.headers.get('cache-control'), /immutable/, asset);
      }
    }
    for (const asset of ['/web/themes/assets/blu-ray-case.png', '/web/themes/assets/drive-in.glb', '/web/themes/midnight/drive-in.bundle.js', '/web/fonts/barlow-condensed-latin-800-normal.woff2', '/apple-touch-icon.png', '/web/icons/apple-touch-icon-v2.png']) {
      const response = await fetch(base + asset);
      assert.equal(response.status, 200, asset);
      assert.ok((await response.arrayBuffer()).byteLength > 1000, asset);
    }
    assert.deepEqual(await fetch(`${base}/api/library`).then((res) => res.json()), []);
    assert.equal((await fetch(`${base}/api/admin/status`)).status, 401);
    assert.equal((await fetch(`${base}/api/not-a-route`)).status, 404);
    assert.equal(fs.existsSync('node_modules/electron'), false);
    assert.equal(fs.existsSync('.env'), false);
    assert.equal(fs.existsSync('design-sources'), false);
    console.log('PASS: production boot, read-only filesystem, all client routes and versioned JS/CSS, case/font/3D/icons, empty library, admin protection and no secrets/dev dependencies.');
  } catch (error) { console.error(logs); throw error; }
  finally { app.kill('SIGTERM'); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
