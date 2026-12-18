(function (root, factory) {
  const routes = factory();
  if (typeof module === 'object' && module.exports) module.exports = routes;
  else root.MyFlixRoutes = routes;
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  const pages = { home: '', movies: 'movies', shows: 'tv-shows', settings: 'settings', account: 'account', search: 'search' };
  const clientPath = /^\/(?:desktop|mobile)(?:\/)?$|^\/(?:desktop\/|mobile\/)?(?:movies|tv-shows|settings|account|search)\/?$|^\/(?:desktop\/|mobile\/)?(?:movies|tv-shows|collections)\/[^/]+\/[^/]+\/?$/;
  const mobile = (pathname) => /^\/mobile(?:\/|$)/.test(pathname);
  const slug = (title) => String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 100).replace(/-$/g, '') || 'untitled';
  function pagePath(view, pathname = '') {
    const name = pages[view] ?? '';
    return mobile(pathname) ? `/mobile${name ? `/${name}` : ''}` : name ? `/${name}` : '/desktop';
  }
  function detailPath(type, id, title, pathname = '') {
    if (type === 'collection') return `${mobile(pathname)?'/mobile':''}/collections/${encodeURIComponent(id)}/${slug(title)}`;
    return `${pagePath(type === 'show' ? 'shows' : 'movies', pathname)}/${encodeURIComponent(id)}/${slug(title)}`;
  }
  function read(location, state = null) {
    const url = new URL(location.href || String(location), 'http://localhost');
    const parts = url.pathname.replace(/^\/(?:desktop|mobile)(?=\/|$)/, '').split('/').filter(Boolean);
    const view = Object.keys(pages).find((key) => pages[key] === (parts[0] || '')) || 'home';
    if (parts[0] === 'collections' && parts.length === 3) {
      return { view:'home',query:'',type:'collection',id:parts[1] };
    }
    if (['movies', 'shows'].includes(view) && parts.length === 3) {
      let id;
      try { id = decodeURIComponent(parts[1]); } catch { id = ''; }
      const origin = Object.hasOwn(pages, state?.myflixView) ? state.myflixView : view;
      return { view: origin, query: origin === 'search' ? String(state?.myflixQuery || '').slice(0, 200) : '', type: view === 'shows' ? 'show' : 'movie', id };
    }
    const query = (url.searchParams.get('q') || '').trim().slice(0, 200);
    // Old search links and the former /desktop#account admin redirect still work.
    if (!parts.length && query) return { view: 'search', query };
    if (!parts.length && url.hash === '#account') return { view: 'account', query: '' };
    return { view, query: view === 'search' ? query : '' };
  }
  return { clientPath, pagePath, detailPath, read, slug };
});
