/* Shared by submitted searches and their local-library suggestions. */
(function (root) {
  function normalize(value) {
    return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  function matches(values, query) {
    const tokens = normalize(query).split(' ').filter(Boolean);
    return !tokens.length || values.some((value) => {
      const title = normalize(value);
      return tokens.every((token) => title.includes(token));
    });
  }
  function rank(title, query) {
    const text = normalize(title), search = normalize(query);
    return text === search ? 0 : text.startsWith(search) ? 1 : text.includes(search) ? 2 : 3;
  }
  const api = { matches, rank };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LibrarySearch = api;
})(typeof window === 'undefined' ? globalThis : window);
