const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'web', 'themes.js'), 'utf8');

function client(saved = new Map(), blocked = false) {
  const element = { dataset: {}, style: {} };
  const body = { dataset: {} };
  const meta = {};
  const window = {
    localStorage: {
      getItem(key) { if (blocked) throw new Error('Storage blocked'); return saved.get(key) || null; },
      setItem(key, value) { if (blocked) throw new Error('Storage blocked'); saved.set(key, value); },
    },
    document: { documentElement: element, body, querySelector: () => meta },
  };
  vm.runInNewContext(source, { window });
  return { api: window.MyFlixThemes, element, body, meta };
}

test('theme preferences are isolated between accounts and guest sessions', () => {
  const saved = new Map();
  const { api, body, meta } = client(saved);
  assert.equal(api.current.id, 'electric-lounge');
  api.select('midnight');
  api.useAccount({ id: 1 });
  assert.equal(api.current.id, 'electric-lounge');
  api.select('archive');
  api.driveInMode = 'simple';
  assert.equal(body.dataset.appTheme, 'archive');
  assert.equal(body.dataset.theme, 'light');
  assert.equal(meta.content, '#f4f1ea');
  api.useAccount({ id: 2 });
  assert.equal(api.current.id, 'electric-lounge');
  assert.equal(api.driveInMode, 'interactive');
  api.select('broadcast');
  api.useAccount(null);
  assert.equal(api.current.id, 'midnight');
  api.useAccount({ id: 1 });
  assert.equal(api.current.id, 'archive');
  assert.equal(api.driveInMode, 'simple');
  const reloaded = client(saved);
  assert.equal(reloaded.element.dataset.appTheme, 'archive');
});

test('unknown themes and unavailable storage safely fall back to Electric Lounge', () => {
  const saved = new Map([['myflix:appearance:guest', 'not-a-theme']]);
  assert.equal(client(saved).api.current.id, 'electric-lounge');
  const { api } = client(new Map(), true);
  assert.equal(api.current.id, 'electric-lounge');
  api.select('the-shelf');
  assert.equal(api.current.id, 'the-shelf');
  api.useAccount({ id: 1 });
  assert.equal(api.current.id, 'electric-lounge');
});

test('Video Store is an independent, account-local theme and does not replace existing designs', () => {
  const saved=new Map();
  const {api,body,meta}=client(saved);
  assert.ok(api.themes.some((theme)=>theme.id==='midnight'));
  assert.ok(api.themes.some((theme)=>theme.id==='the-shelf'));
  api.useAccount({id:3});api.select('video-store');
  assert.equal(body.dataset.appTheme,'video-store');
  assert.equal(body.dataset.theme,'light');
  assert.equal(meta.content,'#153d85');
  assert.equal(client(saved).api.current.id,'video-store');
  api.useAccount(null);assert.equal(api.current.id,'electric-lounge');
});

test('saved theme bootstraps on the body before app markup without inline scripts', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<body[^>]*data-app-theme=/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.ok(html.indexOf('/web/theme-bootstrap.js') < html.indexOf('<div class="app-shell">'));
  const saved = new Map([['myflix:appearance:active-owner', 'user:3'], ['myflix:appearance:user:3', 'video-store']]);
  const body = { dataset: {} }, element = { dataset: {}, style: {} };
  const window = { localStorage: { getItem: (key) => saved.get(key) || null },
    document: { body: null, documentElement: element, querySelector: () => ({}) } };
  vm.runInNewContext(source, { window });
  assert.equal(element.dataset.appTheme, 'video-store');
  window.document.body = body;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'web', 'theme-bootstrap.js'), 'utf8'), { MyFlixThemes: window.MyFlixThemes });
  assert.equal(body.dataset.appTheme, 'video-store');
  assert.equal(body.dataset.theme, 'light');
});
