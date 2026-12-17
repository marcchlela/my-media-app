// Playback state is scoped to the signed-in viewer and to one browser tab.
const playback = (() => {
  let session = null;
  let ownerId = null;
  let pending = new Map();
  let retryTimer;
  let sending = false;
  let delay = 2000;
  const notice = document.createElement('div');
  notice.className = 'progress-sync-warning';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  document.body.append(notice);

  function prefsKey(name) {
    return 'myflix:player:' + (ownerId ?? 'guest') + ':' + name;
  }
  function read(name) { return localStorage.getItem(prefsKey(name)); }
  function write(name, value) { localStorage.setItem(prefsKey(name), value); }
  function storeQueue() {
    try {
      if (pending.size) sessionStorage.setItem(prefsKey('pending'), JSON.stringify([...pending]));
      else sessionStorage.removeItem(prefsKey('pending'));
    } catch { /* In-memory retries still work in private browsing. */ }
  }
  function setOwner(id) {
    if (id === ownerId) return;
    clearTimeout(retryTimer);
    ownerId = id;
    notice.hidden = true;
    pending = new Map();
    delay = 2000;
    if (!ownerId) return;
    try {
      pending = new Map(JSON.parse(sessionStorage.getItem(prefsKey('pending')) || '[]'));
    } catch { /* Invalid or expired tab data. */ }
  }
  async function flush() {
    if (sending || !ownerId || !pending.size) return;
    clearTimeout(retryTimer);
    const queue = pending;
    sending = true;
    try {
      while (queue === pending && queue.size) {
        const [key, body] = queue.entries().next().value;
        const response = await fetch('/api/account/progress', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.timeout(12000), keepalive: true,
        });
        if (queue !== pending) break;
        if (!response.ok) throw new Error('Progress not saved');
        if (queue.get(key) === body) queue.delete(key);
        storeQueue();
        delay = 2000;
        notice.hidden = true;
      }
    } catch {
      if (queue !== pending) return;
      notice.textContent = 'Progress not synced. Retrying automatically...';
      notice.hidden = false;
      retryTimer = setTimeout(flush, delay);
      delay = Math.min(30000, delay * 2);
    } finally {
      sending = false;
      if (queue !== pending) flush();
    }
  }
  function restore() {
    for (const body of pending.values()) {
      const item = libraryItems.find((entry) => entry.id === body.mediaId);
      if (item && body.updatedAt > (item.watchProgress?.updatedAt || 0)) item.watchProgress = body;
    }
    flush();
  }
  function start(item, restart) {
    const position = getWatchPercent(item) < 100 ? Number(item.watchProgress?.position) || 0 : 0;
    session = {
      id: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
      ownerId, seconds: 0, previous: null, resume: restart ? 0 : position, ready: false,
    };
  }
  function restorePosition() {
    if (!session || !Number.isFinite(player.duration) || player.duration <= 0) return;
    if (session.resume > 0) player.currentTime = Math.min(session.resume, player.duration - 0.1);
    session.resume = 0;
    session.ready = true;
  }
  function switching() {
    if (!session?.ready) return;
    session.resume = player.currentTime;
    session.ready = false;
    session.previous = null;
  }
  function sample() {
    if (!session?.ready || player.seeking) return;
    const previous = session.previous;
    const now = performance.now();
    if (previous) {
      const elapsed = (now - previous.at) / 1000;
      const advanced = Math.max(0, player.currentTime - previous.time);
      session.seconds += Math.min(elapsed, advanced / (player.playbackRate || 1));
    }
    session.previous = player.paused ? null : { at: now, time: player.currentTime };
  }
  function save(mediaId, progress) {
    if (!session?.ready || session.ownerId !== ownerId || !ownerId) return;
    sample();
    applyLocalWatchProgress(mediaId, progress);
    pending.set(session.id, { ...progress, mediaId, ownerId, playbackId: session.id, playedSeconds: session.seconds });
    storeQueue();
    if (notice.hidden) flush();
  }
  function checkpoint() {
    if (currentPlayerItem) saveWatchProgress(currentPlayerItem, player.currentTime, player.duration, player.ended);
  }
  {
    const video = document.getElementById('player');
    video.addEventListener('playing', sample);
    video.addEventListener('timeupdate', sample);
    video.addEventListener('seeking', () => { if (session) session.previous = null; });
    video.addEventListener('seeked', sample);
    video.addEventListener('loadedmetadata', restorePosition);
    video.addEventListener('durationchange', () => {
      if (video.readyState >= 1 && session && !session.ready) restorePosition();
    });
    window.addEventListener('online', flush);
    window.addEventListener('pagehide', checkpoint);
    document.addEventListener('visibilitychange', () => { if (document.hidden) checkpoint(); });
    document.addEventListener('fullscreenchange', () => (document.fullscreenElement === playerStage ? playerStage : document.body).append(notice));
  }
  return { start, setOwner, read, write, restore, save, switching, stop() { session = null; } };
})();
