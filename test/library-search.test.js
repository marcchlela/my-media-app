const test = require('node:test');
const assert = require('node:assert/strict');
const search = require('../web/library-search.js');

test('library search handles accents, punctuation, reordered tokens and non-Latin titles', () => {
  assert.ok(search.matches(['Spider-Man: Homecoming'], 'spider man'));
  assert.ok(search.matches(['Am\u00e9lie'], 'amelie'));
  assert.ok(search.matches(['The Dark Knight'], 'knight dark'));
  assert.ok(search.matches(['\u0628\u064a\u062a \u0627\u0644\u0648\u0631\u0642'], '\u0627\u0644\u0648\u0631\u0642'));
  assert.ok(search.matches(['Anything'], ''));
  assert.equal(search.matches(['Spider-Man'], 'batman'), false);
});

test('library suggestions prefer exact titles, then prefixes, then substrings', () => {
  const names = ['Behind the Dark', 'Dark', 'A Dark Night', 'Dark Waters'];
  assert.deepEqual(names.sort((a, b) => search.rank(a, 'dark') - search.rank(b, 'dark')),
    ['Dark', 'Dark Waters', 'Behind the Dark', 'A Dark Night']);
});
