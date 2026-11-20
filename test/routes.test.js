const test = require('node:test');
const assert = require('node:assert/strict');
const routes = require('../web/routes');
const read = (path, state) => routes.read(new URL(path, 'https://myflix.test'), state);

test('page routes are addressable and preserve mobile links', () => {
  for (const [view, path] of Object.entries({ home: '/desktop', movies: '/movies', shows: '/tv-shows', settings: '/settings', account: '/account', search: '/search' })) {
    assert.equal(routes.pagePath(view), path);
    assert.equal(read(path).view, view);
    assert.equal(routes.clientPath.test(path), true);
    const mobile = routes.pagePath(view, '/mobile/movies');
    assert.equal(read(mobile).view, view);
    assert.equal(routes.clientPath.test(mobile), true);
  }
  assert.deepEqual(read('/mobile/search?q=The+Invite'), { view: 'search', query: 'The Invite' });
  assert.deepEqual(read('/desktop?q=The+Invite'), { view: 'search', query: 'The Invite' });
  assert.equal(read('/desktop#account').view, 'account');
});

test('readable title routes use stable IDs rather than ambiguous names', () => {
  const path = routes.detailPath('movie', 'movie:123', 'The Invité! (2026)');
  assert.equal(path, '/movies/movie%3A123/the-invite-2026');
  assert.deepEqual(read(path), { view: 'movies', query: '', type: 'movie', id: 'movie:123' });
  assert.equal(routes.clientPath.test(path), true);
  const show = routes.detailPath('show', 'show_a', 'السلسلة', '/mobile');
  assert.equal(read(show).id, 'show_a');
  assert.equal(read(show).type, 'show');
  assert.equal(routes.clientPath.test(show), true);
  assert.equal(routes.slug(''), 'untitled');
  assert.notEqual(routes.detailPath('show', '2012', 'TMNT'), routes.detailPath('show', '1987', 'TMNT'));
  assert.equal(read('/movies/%ZZ/title').id, '');
});

test('detail links restore their local search origin but do not trust arbitrary views', () => {
  const path = '/movies/123/the-invite';
  assert.deepEqual(read(path, { myflixView: 'search', myflixQuery: 'Invite' }), { view: 'search', query: 'Invite', type: 'movie', id: '123' });
  assert.equal(read(path, { myflixView: 'constructor' }).view, 'movies');
  for (const path of ['/api/no-such-route', '/web/missing.js', '/admin/foo', '/movies/id', '/movies/id/title/extra']) {
    assert.equal(routes.clientPath.test(path), false, `${path} must not become a client route`);
  }
});
