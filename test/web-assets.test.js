const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWebAssets } = require('../web-assets');

test('web release hashes are deterministic, content-sensitive and leave branding paths unchanged', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myflix-assets-'));
  try {
    fs.mkdirSync(path.join(root, 'web'));
    fs.writeFileSync(path.join(root, 'package-lock.json'), '{}');
    fs.writeFileSync(path.join(root, 'web', 'index.html'), '<link href="/web/style.css"><script src="/vendor/hls.min.js"></script><link href="/web/manifest.webmanifest"><link href="/web/icons/apple-touch-icon-v2.png">');
    fs.writeFileSync(path.join(root, 'web', 'style.css'), 'body{}');
    const assets = createWebAssets(root);
    assert.equal(createWebAssets(root).version, assets.version);
    assert.match(assets.html('index.html'), new RegExp(`/web/style.css\\?v=${assets.version}`));
    assert.match(assets.html('index.html'), new RegExp(`/vendor/hls.min.js\\?v=${assets.version}`));
    assert.match(assets.html('index.html'), /href="\/web\/icons\/apple-touch-icon-v2.png"/);
    assert.match(assets.html('index.html'), /href="\/web\/manifest.webmanifest"/);
    assert.match(assets.cacheControl({ query: { v: assets.version } }), /immutable/);
    for (const query of [{}, { v: 'old-release' }]) assert.match(assets.cacheControl({ query }), /max-age=0, must-revalidate/);
    fs.writeFileSync(path.join(root, 'web', 'style.css'), 'body{color:red}');
    assert.notEqual(createWebAssets(root).version, assets.version);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
