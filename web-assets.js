const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function createWebAssets(root) {
  const hash = crypto.createHash('sha256');
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) hash.update(path.relative(root, file).replace(/\\/g, '/')).update(fs.readFileSync(file));
    }
  }
  visit(path.join(root, 'web'));
  hash.update(fs.readFileSync(path.join(root, 'package-lock.json')));
  const version = hash.digest('hex').slice(0, 16);
  const cacheControl = (request) => request.query.v === version
    ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate';
  function html(filename) {
    return fs.readFileSync(path.join(root, 'web', filename), 'utf8').replace(
      /((?:src|href)=["'])(\/(?:web|vendor)\/[^"'?]+\.(?:js|css))(["'])/g,
      (_match, before, url, after) => `${before}${url}?v=${version}${after}`,
    );
  }
  return { version, html, cacheControl };
}

module.exports = { createWebAssets };
