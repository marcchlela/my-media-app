/* Loaded in the head so the saved palette is applied before the first paint. */
(function (root) {
  'use strict';
  const themes = [
    { id: 'electric-lounge', name: 'Electric Lounge', description: 'Walnut, warm brass, and your own private screening room.', colors: ['#180d0a', '#811f2a', '#c9a35e'], mode: 'dark', chrome: '#100b0b' },
    { id: 'archive', name: 'Archive', description: 'A film society catalogue, printed on warm paper.', colors: ['#f4f1ea', '#d6d0c2', '#7a1f24'], mode: 'light', chrome: '#f4f1ea' },
    { id: 'broadcast', name: 'Broadcast', description: 'Graphite equipment, precise type, and a programme guide.', colors: ['#0e0f11', '#26282b', '#d9a441'], mode: 'dark', chrome: '#0e0f11' },
    { id: 'midnight', name: 'Midnight', description: 'One more film under the open sky. Welcome to the drive-in.', colors: ['#060814', '#372d3d', '#efece4'], mode: 'dark', chrome: '#060814' },
    { id: 'the-shelf', name: 'The Shelf', description: 'A personal collection of clothbound films and series.', colors: ['#12100e', '#2b3a34', '#c9b48a'], mode: 'dark', chrome: '#12100e' },
    { id: 'video-store', name: 'Video Store', description: 'Blue cases, warm shelves and a whole evening to browse.', colors: ['#153d85', '#f2ecd9', '#f3c94e'], mode: 'light', chrome: '#153d85' },
  ];
  const prefix = 'myflix:appearance:';
  const ownerKey = `${prefix}active-owner`;
  const valid = (id) => themes.find((theme) => theme.id === id) || themes[0];
  const owner = (user) => user?.id != null ? `user:${user.id}` : 'guest';
  const read = (key) => { try { return root.localStorage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { root.localStorage.setItem(key, value); } catch { /* Private browsing can disable storage. */ } };
  let activeOwner = read(ownerKey) || 'guest';
  let current = valid(read(`${prefix}${activeOwner}`));

  function apply(id) {
    current = valid(id);
    if (root.document) {
      const html = root.document.documentElement;
      html.dataset.appTheme = current.id;
      html.style.colorScheme = current.mode;
      html.style.backgroundColor = current.chrome;
      if (root.document.body) {
        root.document.body.dataset.appTheme = current.id;
        root.document.body.dataset.theme = current.mode;
      }
      const meta = root.document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = current.chrome;
    }
    return current;
  }

  const api = {
    themes, valid,
    get current() { return current; },
    apply,
    useAccount(user) {
      activeOwner = owner(user);
      write(ownerKey, activeOwner);
      return apply(read(`${prefix}${activeOwner}`));
    },
    select(id) {
      const theme = apply(id);
      write(`${prefix}${activeOwner}`, theme.id);
      return theme;
    },
    get driveInMode() { return read(`${prefix}${activeOwner}:drive-in-v2`) === 'simple' ? 'simple' : 'interactive'; },
    set driveInMode(mode) { write(`${prefix}${activeOwner}:drive-in-v2`, mode === 'simple' ? 'simple' : 'interactive'); },
  };
  root.MyFlixThemes = api;
  // Start the sign font before the store stylesheet and navbar are parsed.
  if (current.id === 'video-store' && root.document?.head) {
    const preload = root.document.createElement('link');
    preload.rel = 'preload';
    preload.as = 'font';
    preload.type = 'font/woff2';
    preload.crossOrigin = 'anonymous';
    preload.href = '/web/fonts/barlow-condensed-latin-800-normal.woff2';
    root.document.head.append(preload);
  }
  apply(current.id);
})(typeof window === 'undefined' ? globalThis : window);
