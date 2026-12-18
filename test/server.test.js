const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myflix-server-test-'));
const movies = path.join(root, 'Movies');
const tv = path.join(root, 'TV Shows');
fs.mkdirSync(movies, { recursive: true });
fs.mkdirSync(tv, { recursive: true });
fs.writeFileSync(path.join(movies, 'Range.Test.mp4'), Buffer.alloc(128, 7));
process.env.DATA_DIR = path.join(root, 'data');
process.env.MOVIES_DIR = movies;
process.env.TV_SHOWS_DIR = tv;
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.ALLOW_SIGNUP = 'true';
process.env.SCAN_ON_STARTUP = 'false';
process.env.TMDB_API_KEY = '';

const { closeDatabase } = require('../account-store');
const { MediaScanner } = require('../media-scanner');
const { createApp } = require('../server');

let server;
let baseUrl;
let normalSessionToken;
let adminSessionToken;

test.before(async () => {
  const scanner = new MediaScanner({
    moviesDir: movies,
    tvShowsDir: tv,
    tmdb: { configured: false },
    inspectMedia: async () => ({ durationSeconds: 60, width: 1280, height: 720 }),
  });
  await scanner.scan();
  const created = createApp({
    scanner,
    tools: {
      ffmpeg: { available: false, path: 'ffmpeg' },
      fingerprint: { available: false, path: 'fpcalc' },
      encoders: { software: false, intelQsv: false, nvidiaNvenc: false, vaapi: false },
      gpuDeviceAvailable: false,
      recommendedEncoder: 'libx264',
    },
  });
  server = await new Promise((resolve) => {
    const listener = created.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  closeDatabase();
  fs.rmSync(root, { recursive: true, force: true });
});

test('health and library responses are safe', async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  const library = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  assert.equal(library.length, 1);
  assert.ok(library[0].addedAt > 0);
  assert.equal(Object.hasOwn(library[0], 'path'), false);
  assert.equal(JSON.stringify(library).includes(root), false);
});

test('daily snapshots include posters and never rotate manual backups', async () => {
  const { dailyBackup, createDatabaseBackup } = require('../account-store');
  const backups = path.join(root, 'snapshots');
  const posters = path.join(root, 'posters');
  fs.mkdirSync(posters);
  fs.writeFileSync(path.join(posters, 'example.png'), 'test');
  const manual = createDatabaseBackup(backups);
  for (let day = 1; day <= 8; day++) {
    const snapshot = await dailyBackup(backups, posters);
    assert.equal(fs.readFileSync(path.join(snapshot.path + '.posters', 'example.png'), 'utf8'), 'test');
    assert.equal(await dailyBackup(backups, posters), undefined);
    fs.utimesSync(snapshot.path, day, day);
  }
  assert.ok(fs.existsSync(manual.path));
  assert.equal(fs.readdirSync(backups).filter((name) => name.endsWith('.posters')).length, 7);
});

test('cache trimming skips streaming sessions and incomplete encodes', async () => {
  const { HlsManager } = require('../hls-manager');
  const cacheDir = path.join(root, 'temporary-hls');
  const manager = new HlsManager({ cacheDir });
  const file = path.join(cacheDir, 'media_test', 'manual-720', 'source.json');
  const incomplete = path.join(cacheDir, 'media_test', 'adaptive');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(incomplete);
  fs.writeFileSync(file, '{}');
  fs.utimesSync(file, 1, 1);
  await manager.trimCache(1, () => true);
  assert.ok(fs.existsSync(file));
  await manager.trimCache(1, () => false);
  assert.ok(!fs.existsSync(file));
  assert.ok(fs.existsSync(incomplete));
});

test('the installer does not distribute environment files', () => {
  const build = require('../package.json').build;
  assert.doesNotMatch(JSON.stringify(build), /\.env/);
});

test('browser page and title deep links serve the client without masking API errors', async () => {
  for (const path of ['/movies', '/tv-shows', '/account', '/settings', '/search?q=Invite', '/movies/media_123/the-invite', '/tv-shows/show_123/the-rookie', '/mobile/movies/media_123/the-invite', '/mobile/settings']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), /text\/html/);
    assert.match(await response.text(), /\/web\/routes\.js/);
  }
  assert.equal((await fetch(`${baseUrl}/api/not-a-route`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/web/not-a-file.js`)).status, 404);
});

test('public capabilities expose client-safe playback support', async () => {
  const response = await fetch(`${baseUrl}/api/capabilities`);
  const capabilities = await response.json();
  assert.equal(response.status, 200);
  assert.equal(capabilities.ok, true);
  assert.equal(capabilities.hlsAvailable, false);
  assert.equal(capabilities.playback.default, 'direct');
  assert.equal(capabilities.playback.compatibilityFallback, false);
  assert.equal(typeof capabilities.serverVersion, 'string');
  assert.equal(JSON.stringify(capabilities).includes(root), false);
});

test('client HTML revalidates and release-specific JS/CSS get immutable caching', async () => {
  const response = await fetch(`${baseUrl}/movies`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const html = await response.text();
  const scripts = [...html.matchAll(/(?:src|href)="((?:\/web|\/vendor)\/[^"?]+\.(?:js|css)\?v=([a-f0-9]{16}))"/g)];
  assert.ok(scripts.length > 10);
  assert.equal(new Set(scripts.map((match) => match[2])).size, 1);
  const asset = scripts.find((match) => match[1].includes('/web/app.js'))[1];
  assert.match((await fetch(`${baseUrl}${asset}`)).headers.get('cache-control'), /immutable/);
  for (const suffix of ['', '?v=old-release']) {
    assert.match((await fetch(`${baseUrl}/web/app.js${suffix}`)).headers.get('cache-control'), /max-age=0, must-revalidate/);
  }
  assert.match(await fetch(`${baseUrl}/mobile`).then((res) => res.text()), new RegExp(scripts[0][2]));
});

test('database backups are independent, readable SQLite snapshots', () => {
  const { createDatabaseBackup, listDatabaseBackups } = require('../account-store');
  const { DatabaseSync } = require('node:sqlite');
  const directory = path.join(root, 'backups');
  const backup = createDatabaseBackup(directory);
  assert.ok(backup.sizeBytes > 0);
  const database = new DatabaseSync(backup.path, { readOnly: true });
  try {
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get());
  } finally { database.close(); }
  assert.equal(listDatabaseBackups(directory)[0].filename, backup.filename);
});

test('HLS API forwards compatibility, adaptive, and manual mode requests', async () => {
  const starts = [];
  const statuses = [];
  const fakeHlsManager = {
    playbackOptions: () => ({ directPlay: true, hlsAvailable: true, qualities: [{ label: '720p', height: 720 }] }),
    start: (item, input) => {
      starts.push({ mediaId: item.id, ...input });
      const mode = input.mode || 'adaptive';
      const cacheKey = mode === 'manual' ? `manual-${input.quality}` : mode === 'compatibility' ? 'compatibility-720' : 'adaptive';
      return { state: 'ready', progress: 100, mode, cacheKey, qualities: mode === 'adaptive' ? ['720p', '480p', '360p'] : ['720p'], masterUrl: `/api/media/${item.id}/hls/${cacheKey}/master.m3u8` };
    },
    getStatus: (mediaId, input) => {
      statuses.push({ mediaId, ...input });
      return { state: 'ready', progress: 100, cacheKey: input.cacheKey, masterUrl: `/api/media/${mediaId}/hls/${input.cacheKey}/master.m3u8` };
    },
    resolveAsset: () => null,
    clearCache: async () => {},
  };
  const created = createApp({
    scanner: { getStatus: () => ({ state: 'idle' }), getSources: () => [] },
    hlsManager: fakeHlsManager,
    tools: {
      ffmpeg: { available: true, path: 'ffmpeg' }, fingerprint: { available: false, path: 'fpcalc' },
      encoders: {}, gpuDeviceAvailable: false, recommendedEncoder: 'libx264',
    },
  });
  const listener = await new Promise((resolve) => {
    const instance = created.app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const url = `http://127.0.0.1:${listener.address().port}`;
  try {
    const [item] = await fetch(`${url}/api/library`).then((response) => response.json());
    for (const body of [{ mode: 'compatibility' }, { mode: 'adaptive' }, { mode: 'manual', quality: 720 }]) {
      const response = await fetch(`${url}/api/media/${item.id}/hls`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
    }
    const status = await fetch(`${url}/api/media/${item.id}/hls/status?cacheKey=compatibility-720`);
    assert.equal(status.status, 200);
    assert.deepEqual(starts.map(({ mode, quality }) => ({ mode, quality })), [
      { mode: 'compatibility', quality: undefined },
      { mode: 'adaptive', quality: undefined },
      { mode: 'manual', quality: 720 },
    ]);
    assert.equal(statuses[0].cacheKey, 'compatibility-720');
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test('mobile and desktop serve the same responsive Electric Lounge client', async () => {
  const [desktop, mobile] = await Promise.all([
    fetch(`${baseUrl}/desktop`).then((response) => response.text()),
    fetch(`${baseUrl}/mobile`).then((response) => response.text()),
  ]);
  assert.equal(mobile, desktop);
  assert.match(mobile, /\/web\/themes\.js/);
  assert.match(mobile, /\/web\/theme-bootstrap\.js/);
  assert.match(mobile, /app\.js/);
});

test('versioned and root Apple touch icon routes serve the same artwork', async () => {
  const [versionedResponse, rootResponse] = await Promise.all([
    fetch(`${baseUrl}/web/icons/apple-touch-icon-v2.png`),
    fetch(`${baseUrl}/apple-touch-icon.png`),
  ]);
  assert.equal(versionedResponse.status, 200);
  assert.equal(rootResponse.status, 200);
  assert.equal(versionedResponse.headers.get('content-type'), 'image/png');
  assert.equal(rootResponse.headers.get('content-type'), 'image/png');
  const versionedIcon = Buffer.from(await versionedResponse.arrayBuffer());
  const rootIcon = Buffer.from(await rootResponse.arrayBuffer());
  assert.deepEqual(rootIcon, versionedIcon);
  assert.deepEqual(versionedIcon, fs.readFileSync(path.join(__dirname, '..', 'web', 'icons', 'apple-touch-icon-v2.png')));
});

test('ID streaming supports Range and rejects legacy path routes', async () => {
  const [item] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const response = await fetch(`${baseUrl}${item.streamUrl}`, { headers: { Range: 'bytes=5-14' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-length'), '10');
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal((await response.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(`${baseUrl}/video?path=${encodeURIComponent(path.join(movies, 'Range.Test.mp4'))}`)).status, 404);
});

test('admin scan APIs enforce account permissions', async () => {
  const signup = async (email) => fetch(`${baseUrl}/api/account/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ firstName: 'Test', lastName: 'User', email, password: 'strong-pass-123', confirmPassword: 'strong-pass-123' }),
  }).then((response) => response.json());
  const normal = await signup('viewer@example.com');
  const reserved = await signup('ADMIN@example.com');
  assert.ok(reserved.fieldErrors.email);
  assert.equal(reserved.sessionToken, undefined);
  const admin = require('../account-store').provisionAdmin({
    firstName: 'Test', lastName: 'Admin', email: 'admin@example.com',
    password: 'strong-pass-123', confirmPassword: 'strong-pass-123',
  });
  normalSessionToken = normal.sessionToken;
  adminSessionToken = admin.sessionToken;
  assert.equal(normal.user.isAdmin, false);
  assert.equal(admin.user.isAdmin, true);
  const denied = await fetch(`${baseUrl}/api/admin/library/scan/status`, { headers: { Authorization: `Bearer ${normal.sessionToken}` } });
  const allowed = await fetch(`${baseUrl}/api/admin/library/scan/status`, { headers: { Authorization: `Bearer ${admin.sessionToken}` } });
  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200);
});

test('metadata management endpoints are admin-only', async () => {
  const [item] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const path = `/api/admin/metadata/search?type=movie&id=${encodeURIComponent(item.id)}&q=Range%20Test`;
  const anonymous = await fetch(`${baseUrl}${path}`);
  const denied = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${normalSessionToken}` } });
  const admin = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${adminSessionToken}` } });
  const metadataStatus = await fetch(`${baseUrl}/api/admin/library/metadata/status`, {
    headers: { Authorization: `Bearer ${adminSessionToken}` },
  });
  assert.equal(anonymous.status, 401);
  assert.equal(denied.status, 403);
  assert.equal(admin.status, 503);
  assert.equal(metadataStatus.status, 200);
});

test('signed-in users can update their profile name', async () => {
  const response = await fetch(`${baseUrl}/api/account/profile`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${normalSessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ firstName: 'Updated', lastName: 'Viewer' }),
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.user.fullName, 'Updated Viewer');
  assert.equal(payload.user.email, 'viewer@example.com');
});

test('session history separates time, playheads, rewatch completion and per-user resume', () => {
  const { getDb, saveMediaProgress, getViewingStats } = require('../media-store');
  const db = getDb();
  const viewer = require('../account-store').getUserBySessionToken(normalSessionToken).id;
  const admin = require('../account-store').getUserBySessionToken(adminSessionToken).id;
  const movie = db.prepare("SELECT id, title FROM media_items WHERE media_type = 'movie' LIMIT 1").get();
  const history = db.prepare('SELECT * FROM viewing_history WHERE user_id = ? ORDER BY started_at');
  const t = Date.now() - 100000;
  const first = { playbackId: 'session-test-001', startedAt: t, endedAt: t + 12000,
    updatedAt: t + 15000, duration: 600, startPosition: 80, endPosition: 300, position: 350, playedSeconds: 8 };
  db.exec('SAVEPOINT session_test');
  try {
    saveMediaProgress(viewer, movie.id, first);
    saveMediaProgress(viewer, movie.id, first);
    saveMediaProgress(viewer, movie.id, { ...first, position: 100, endPosition: 100, playedSeconds: 2,
      updatedAt: t + 2500, endedAt: t + 2500 });
    assert.equal(history.all(admin).length, 0);
    const [entry] = history.all(viewer);
    assert.equal(entry.title, movie.title);
    assert.equal(entry.started_at, t);
    assert.equal(entry.ended_at, t + 12000);
    assert.equal(entry.watched_seconds, 8);
    assert.equal(entry.start_position, 80);
    assert.equal(entry.end_position, 300);
    assert.equal(entry.current_resume_position, 350);
    saveMediaProgress(viewer, movie.id, { ...first, playedSeconds: 15, endedAt: t + 30000,
      updatedAt: t + 30000, endPosition: 599, position: 599 });
    assert.equal(history.get(viewer).current_resume_position, 0);
    saveMediaProgress(viewer, movie.id, { ...first, playbackId: 'session-test-002',
      startedAt: t + 40000, endedAt: t + 50000, updatedAt: t + 50000, startPosition: 0,
      endPosition: 9, position: 9, playedSeconds: 9 });
    assert.deepEqual(history.all(viewer).map(row => [row.completed, row.current_resume_position]), [[1, 9], [0, 9]]);
    assert.equal(getViewingStats(viewer).moviesWatched, 1);
    assert.equal(getViewingStats(viewer).watchedSeconds, 24);
    saveMediaProgress(admin, movie.id, { ...first, playedSeconds: 400 });
    assert.equal(history.get(admin).watched_seconds, 12);
    assert.equal(history.get(viewer).watched_seconds, 15);
    db.prepare('DELETE FROM users WHERE id = ?').run(admin);
    assert.equal(history.all(admin).length, 0);
    assert.equal(history.all(viewer).length, 2);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.exec('ROLLBACK TO session_test; RELEASE session_test');
  }
});

test('schema 9 upgrade preserves undated totals and resume; a failed save rolls back all writes', () => {
  const { getDb, migrateCatalogSchema, saveMediaProgress, getViewingStats } = require('../media-store');
  const db = getDb();
  const viewer = require('../account-store').getUserBySessionToken(normalSessionToken).id;
  const { id } = db.prepare("SELECT id FROM media_items WHERE media_type = 'movie' LIMIT 1").get();
  db.exec('SAVEPOINT history_upgrade');
  try {
    db.exec(`DROP TRIGGER preserve_plays; DROP VIEW viewing_history; DROP TABLE viewing_sessions;
      ALTER TABLE media_watch_progress DROP COLUMN last_playback_id;
      ALTER TABLE media_watch_progress DROP COLUMN ever_completed; PRAGMA user_version = 9`);
    db.prepare('INSERT INTO playback_totals VALUES (?, ?, ?, ?)').run(viewer, id, 'old-playback', 20);
    db.prepare('INSERT INTO media_watch_progress VALUES (?, ?, 99, 100, 100, 1, 12345)').run(viewer, id);
    migrateCatalogSchema(db);
    migrateCatalogSchema(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 12);
    assert.equal(getViewingStats(viewer).moviesWatched, 1);
    assert.equal(getViewingStats(viewer).watchedSeconds, 20);
    assert.equal(db.prepare('SELECT position FROM media_watch_progress WHERE user_id = ?').get(viewer).position, 99);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM viewing_sessions').get().n, 0);
    db.exec("CREATE TEMP TRIGGER fail_save BEFORE UPDATE ON media_watch_progress BEGIN SELECT RAISE(ABORT, 'test failure'); END");
    assert.throws(() => saveMediaProgress(viewer, id, {
      playbackId: 'new-playback', playedSeconds: 3, duration: 100, position: 3,
      startedAt: 20000, endedAt: 23000, startPosition: 0, endPosition: 3,
    }), /test failure/);
    assert.equal(getViewingStats(viewer).watchedSeconds, 20);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM viewing_sessions').get().n, 0);
  } finally {
    db.exec('ROLLBACK TO history_upgrade; RELEASE history_upgrade');
  }
});

test('account password changes and viewing statistics are account-scoped', async () => {
  const [movie] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const progress = await fetch(`${baseUrl}/api/account/progress`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${normalSessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ mediaId: movie.id, position: 30, duration: 60 }),
  });
  assert.equal(progress.status, 200);

  const statsResponse = await fetch(`${baseUrl}/api/account/stats`, {
    headers: { Authorization: `Bearer ${normalSessionToken}` },
  });
  const stats = await statsResponse.json();
  assert.equal(statsResponse.status, 200);
  assert.equal(stats.stats.watchedSeconds, 0, 'seeking alone does not count as watching');
  const { saveMediaProgress, getViewingStats } = require('../media-store');
  const viewer = require('../account-store').getUserBySessionToken(normalSessionToken);
  for (const [playbackId, playedSeconds] of [['first-session', 4], ['first-session', 4], ['first-session', 8], ['second-session', 6]]) {
    saveMediaProgress(viewer.id, movie.id, { playbackId, playedSeconds, position: 1, duration: 60 });
  }
  assert.equal(getViewingStats(viewer.id).watchedSeconds, 14);
  const { getDb, migrateCatalogSchema } = require('../media-store');
  const db = getDb();
  db.exec('SAVEPOINT migration_test');
  try {
    db.exec('DROP TABLE playback_totals; PRAGMA user_version = 7;');
    migrateCatalogSchema(db);
    migrateCatalogSchema(db);
    assert.equal(getViewingStats(viewer.id).watchedSeconds, 1, 'legacy time is imported only once');
  } finally {
    db.exec('ROLLBACK TO migration_test; RELEASE migration_test');
  }
  const wrongOwner = await fetch(`${baseUrl}/api/account/progress`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalSessionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerId: viewer.id + 1, mediaId: movie.id, position: 51, duration: 60 }),
  });
  assert.equal(wrongOwner.status, 409);
  assert.equal(stats.stats.moviesWatched, 0);

  const change = await fetch(`${baseUrl}/api/account/password`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${normalSessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      currentPassword: 'strong-pass-123',
      newPassword: 'even-stronger-pass-456',
      confirmPassword: 'even-stronger-pass-456',
    }),
  });
  assert.equal(change.status, 200);

  const login = (password) => fetch(`${baseUrl}/api/account/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'viewer@example.com', password }),
  });
  assert.equal((await login('strong-pass-123')).status, 401);
  assert.equal((await login('even-stronger-pass-456')).status, 200);
});

test('TMDB poster image routes are installed', async () => {
  const movie = await fetch(`${baseUrl}/api/tmdb/movie/1/images`);
  const show = await fetch(`${baseUrl}/api/tmdb/tv/1/images`);
  assert.notEqual(movie.status, 404);
  assert.notEqual(show.status, 404);
});

test('custom poster uploads are account-scoped and resettable', async () => {
  const [movie] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const upload = await fetch(`${baseUrl}/api/account/poster-upload?type=movie&id=${encodeURIComponent(movie.id)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${normalSessionToken}`,
      'Content-Type': 'image/png',
    },
    body: png,
  });
  const payload = await upload.json();
  assert.equal(upload.status, 200);
  assert.match(payload.posterPath, /^\/api\/account\/poster-file\//);
  const poster = await fetch(`${baseUrl}${payload.posterPath}`, {
    headers: { Authorization: `Bearer ${normalSessionToken}` },
  });
  assert.equal(poster.status, 200);

  const reset = await fetch(`${baseUrl}/api/account/poster`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${normalSessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ mediaId: movie.id }),
  });
  assert.equal(reset.status, 200);
});

test('catalog management is admin-only and visibility is reversible', async () => {
  const denied = await fetch(`${baseUrl}/api/admin/library/manage`, {
    headers: { Authorization: `Bearer ${normalSessionToken}` },
  });
  const allowed = await fetch(`${baseUrl}/api/admin/library/manage`, {
    headers: { Authorization: `Bearer ${adminSessionToken}` },
  });
  const payload = await allowed.json();
  const movie = payload.library.movies[0];
  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200);
  assert.ok(movie.id);

  const setVisibility = (hidden) => fetch(`${baseUrl}/api/admin/library/visibility`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminSessionToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ scope: 'movie', id: movie.id, hidden }),
  });
  assert.equal((await setVisibility(true)).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/library`).then((response) => response.json())).length, 0);
  assert.equal((await setVisibility(false)).status, 200);
  assert.equal((await fetch(`${baseUrl}/api/library`).then((response) => response.json())).length, 1);
});

test('playback quality options preserve direct play when FFmpeg is unavailable', async () => {
  const [movie] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const optionsResponse = await fetch(`${baseUrl}/api/media/${movie.id}/playback-options`);
  const options = await optionsResponse.json();
  assert.equal(optionsResponse.status, 200);
  assert.equal(options.directPlay, true);
  assert.equal(options.hlsAvailable, false);
  assert.deepEqual(options.qualities.map((quality) => quality.label), ['720p', '480p', '360p']);
  const hls = await fetch(`${baseUrl}/api/media/${movie.id}/hls`, { method: 'POST' });
  assert.equal(hls.status, 503);
});

test('stream heartbeats appear only in the admin stream monitor', async () => {
  const [movie] = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const heartbeat = await fetch(`${baseUrl}/api/playback/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalSessionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaId: movie.id, title: movie.title, mode: 'direct', quality: 'Original', position: 12, duration: 60 }),
  }).then((response) => response.json());
  assert.match(heartbeat.sessionId, /^stream_/);
  await fetch(`${baseUrl}/api/playback/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalSessionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: heartbeat.sessionId, mediaId: movie.id, title: movie.title, mode: 'hls-fallback', quality: '720p', position: 15, duration: 60 }),
  });
  assert.equal((await fetch(`${baseUrl}/api/admin/streams`, { headers: { Authorization: `Bearer ${normalSessionToken}` } })).status, 403);
  const admin = await fetch(`${baseUrl}/api/admin/streams`, { headers: { Authorization: `Bearer ${adminSessionToken}` } }).then((response) => response.json());
  assert.equal(admin.streams.length, 1);
  assert.equal(admin.streams[0].userName, 'Updated Viewer');
  assert.equal(admin.streams[0].mode, 'hls-fallback');
  assert.equal(admin.streams[0].quality, '720p');
});

test('title suggestions are account-scoped and reviewable by administrators', async () => {
  const submitted = await fetch(`${baseUrl}/api/account/suggestions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${normalSessionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mediaType: 'movie', title: 'Example Feature', tmdbId: 123, posterPath: '/poster.jpg', releaseDate: '2026-01-01' }),
  });
  assert.equal(submitted.status, 201);
  const mine = await fetch(`${baseUrl}/api/account/suggestions`, { headers: { Authorization: `Bearer ${normalSessionToken}` } }).then((response) => response.json());
  assert.equal(mine.suggestions.length, 1);
  assert.equal(mine.suggestions[0].title, 'Example Feature');
  assert.equal((await fetch(`${baseUrl}/api/admin/suggestions`, { headers: { Authorization: `Bearer ${normalSessionToken}` } })).status, 403);
  const admin = await fetch(`${baseUrl}/api/admin/suggestions`, { headers: { Authorization: `Bearer ${adminSessionToken}` } }).then((response) => response.json());
  const suggestion = admin.suggestions.find((entry) => entry.title === 'Example Feature');
  assert.ok(suggestion);
  const approved = await fetch(`${baseUrl}/api/admin/suggestions/${suggestion.id}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminSessionToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'approved' }),
  });
  assert.equal(approved.status, 200);
});

test('admin overview is protected and reports server capabilities', async () => {
  assert.equal((await fetch(`${baseUrl}/api/admin/overview`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${normalSessionToken}` } })).status, 403);
  const response = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${adminSessionToken}` } });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.system.tools.ffmpeg.available, false);
  assert.ok(Array.isArray(payload.warnings));
  assert.ok(payload.storage.database.sizeBytes > 0);
});

test('cross-origin requests are denied unless configured', async () => {
  const response = await fetch(`${baseUrl}/api/library`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(response.status, 403);
});

test('Staff Picks are admin-only, validated, ordered and persisted for all viewers', async () => {
  const { getStaffPicks, getSetting } = require('../media-store');
  fs.writeFileSync(path.join(tv, 'Staff.Show.S01E01.mp4'), Buffer.alloc(64, 4));
  fs.writeFileSync(path.join(movies, 'Second.Pick.mp4'), Buffer.alloc(64, 5));
  const scanner = new MediaScanner({ moviesDir: movies, tvShowsDir: tv, tmdb: { configured: false }, inspectMedia: async () => ({ durationSeconds: 60, width: 1280, height: 720 }) });
  await scanner.scan();
  const items = await fetch(`${baseUrl}/api/library`).then((response) => response.json());
  const movie = items.find((item) => !item.isShow), episode = items.find((item) => item.isShow);
  const second = items.find((item) => !item.isShow && item.id !== movie.id);
  const url = `${baseUrl}/api/admin/library/staff-picks`;
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: baseUrl, 'Access-Control-Request-Method': 'PUT' } });
  assert.equal(preflight.status, 204);
  assert.ok(preflight.headers.get('access-control-allow-methods').includes('PUT'));
  const picks = { movies: [second.id, movie.id], shows: [episode.showId] };
  const put = (body, token = adminSessionToken) => fetch(url, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${normalSessionToken}` } })).status, 403);
  assert.equal((await put(picks, normalSessionToken)).status, 403);
  assert.equal((await put(picks)).status, 200);
  assert.deepEqual(getStaffPicks(), picks);
  assert.deepEqual(JSON.parse(getSetting('lobby_staff_picks')), picks);
  const management = await fetch(`${baseUrl}/api/admin/library/manage`, { headers: { Authorization: `Bearer ${adminSessionToken}` } }).then((response) => response.json());
  assert.deepEqual(management.library.staffPicks, picks);
  for (const input of [null, {}, { movies: [movie.id, movie.id], shows: [] }, { movies: [episode.id], shows: [] }, { movies: [], shows: [movie.id] }, { movies: ['missing'], shows: [] }, { movies: Array.from({ length: 13 }, (_, index) => `fake_${index}`), shows: [] }]) {
    assert.equal((await put(input)).status, 400);
    assert.deepEqual(getStaffPicks(), picks, 'Rejected changes must not overwrite the existing selections');
  }
  closeDatabase();
  const stored = await fetch(url, { headers: { Authorization: `Bearer ${adminSessionToken}` } }).then((response) => response.json());
  assert.deepEqual(stored.staffPicks, picks, 'Selections survive reopening the database');
  for (const token of [null, normalSessionToken, adminSessionToken]) {
    const library = await fetch(`${baseUrl}/api/library`, token ? { headers: { Authorization: `Bearer ${token}` } } : {}).then((response) => response.json());
    assert.equal(library.find((item) => item.id === movie.id).staffPickOrder, 1);
    assert.equal(library.find((item) => item.id === second.id).staffPickOrder, 0);
    assert.equal(library.find((item) => item.id === episode.id).staffPickOrder, 0);
  }
  const hidden = await fetch(`${baseUrl}/api/admin/library/visibility`, { method: 'PATCH', headers: { Authorization: `Bearer ${adminSessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'movie', id: movie.id, hidden: true }) });
  assert.equal(hidden.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/library`).then((response) => response.json())).some((item) => item.id === movie.id), false, 'Staff Picks cannot expose hidden media');
  await fetch(`${baseUrl}/api/admin/library/visibility`, { method: 'PATCH', headers: { Authorization: `Bearer ${adminSessionToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'movie', id: movie.id, hidden: false }) });
  require('../media-store').deleteCatalogEntry({ scope: 'movie', id: second.id });
  assert.deepEqual(getStaffPicks(), { movies: [movie.id], shows: [episode.showId] }, 'Deleted titles are pruned without breaking the remaining selections');
  assert.equal((await put({ movies: [], shows: [] })).status, 200);
  assert.ok((await fetch(`${baseUrl}/api/library`).then((response) => response.json())).every((item) => item.staffPickOrder === null));
});

async function clubRequest(url, token, method = 'GET', body) {
  return fetch(baseUrl + url, {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

test('account activity isolates searches, ratings, devices, removed sessions and archived plays', async () => {
  const { getDb, saveMediaProgress, getViewingStats } = require('../media-store');
  const db = getDb();
  const { getUserBySessionToken } = require('../account-store');
  const ownerId = getUserBySessionToken(normalSessionToken).id;
  const base = '/api/account/activity';
  const request = (route, method, body={}) => clubRequest(base+route,normalSessionToken,method,{ownerId,...body});
  const read = async (token=normalSessionToken) => (await clubRequest(base,token)).json();
  const { id, title } = db.prepare("SELECT id,title FROM media_items WHERE media_type='movie' LIMIT 1").get();
  db.exec('SAVEPOINT account_activity');
  try {
    assert.equal((await fetch(baseUrl+base)).status,401);
    assert.equal((await clubRequest(base+'/history',adminSessionToken,'DELETE',{ownerId,all:true})).status,409);
    assert.equal((await request('/searches','POST',{query:'Adventure'})).status,200);
    assert.equal((await request('/rating','PUT',{kind:'movie',id,rating:11})).status,400);
    assert.equal((await request('/rating','PUT',{kind:'movie',id,rating:9})).status,200);
    const data = await read();
    assert.equal(data.devices.some(row=>row.current && !row.token),true);
    assert.equal(data.searches[0].query,'Adventure');
    assert.equal(data.ratings[0].rating,9);
    assert.equal((await read(adminSessionToken)).searches.length,0);
    assert.equal((await read(adminSessionToken)).ratings.length,0);
    assert.equal((await request('/searches','DELETE',{all:true})).status,200);
    assert.deepEqual((await read()).searches,[]);
    db.prepare("INSERT INTO sessions SELECT 'alternate',user_id,created_at,last_seen_at,expires_at,device FROM sessions WHERE token=?").run(normalSessionToken);
    assert.equal((await request('/devices','DELETE')).status,200);
    assert.equal((await read()).devices.length,1);
    const t = Date.now()-20000;
    const play = {playbackId:'session-activity-1',startedAt:t,endedAt:t+4000,startPosition:0,
      endPosition:4,playedSeconds:4,position:4,duration:600};
    saveMediaProgress(ownerId,id,play);
    const again = {...play,playbackId:'session-activity-2',startedAt:t+5000,endedAt:t+9000,position:20};
    saveMediaProgress(ownerId,id,again);
    assert.equal((await read()).history.length,2);
    assert.equal((await request('/history','DELETE',{playbackId:again.playbackId})).status,200);
    saveMediaProgress(ownerId,id,again);
    assert.equal((await read()).history.length,1);
    assert.equal(db.prepare('SELECT current_resume_position FROM viewing_history WHERE user_id=?').get(ownerId).current_resume_position,4);
    const total = getViewingStats(ownerId).watchedSeconds;
    db.prepare('DELETE FROM media_items WHERE id=?').run(id);
    assert.equal(getViewingStats(ownerId).watchedSeconds,total);
    const archived = (await read()).history[0];
    assert.equal(archived.title,title);
    assert.equal(archived.archived,1);
    assert.equal((await request('/history','DELETE',{all:true})).status,200);
    assert.deepEqual((await read()).history,[]);
    assert.equal(getViewingStats(ownerId).watchedSeconds,0);
  } finally {
    db.exec('ROLLBACK TO account_activity; RELEASE account_activity');
  }
});

test('genre and cast links follow corrected metadata without duplicating people', () => {
  const db = require('../media-store').getDb();
  const { storeCredits } = require('../library-schema');
  const { id } = db.prepare("SELECT id FROM media_items WHERE media_type='movie' LIMIT 1").get();
  db.exec('SAVEPOINT people');
  try {
    const change = db.prepare('UPDATE media_items SET genres_json=? WHERE id=?');
    change.run('["Drama","Drama","Adventure"]',id);
    change.run('["Mystery"]',id);
    assert.deepEqual(db.prepare('SELECT name FROM title_genres t JOIN genres g ON t.genre_id=g.id WHERE title_id=?').all(id).map(r=>r.name),['Mystery']);
    const credits = {cast:[{id:222,name:'Test',character:'Pilot'}],crew:[{id:222,name:'Test',job:'Director'}]};
    storeCredits(db,'movie',123,credits);
    storeCredits(db,'movie',123,credits);
    assert.equal(db.prepare('SELECT count(*) n FROM people WHERE tmdb_id=222').get().n,1);
    assert.equal(db.prepare('SELECT count(*) n FROM title_credits WHERE person_id=222').get().n,2);
  } finally {
    db.exec('ROLLBACK TO people; RELEASE people');
  }
});

test('Wrapped counts only dated 2026 activity, groups a ten-minute intermission and isolates accounts', async () => {
  const { getDb } = require('../media-store');
  const { getUserBySessionToken } = require('../account-store');
  const db=getDb();
  const owner=getUserBySessionToken(normalSessionToken).id;
  const url='/api/account/wrapped/2026';
  assert.equal((await fetch(baseUrl+url)).status,401);
  db.exec('SAVEPOINT wrapped_test');
  try {
    const start=Date.UTC(2026,4,8,10);
    const add=(id,media,minutes,duration,show=null)=>{
      const at=start+minutes*60000;
      db.prepare(`INSERT INTO archived_plays(user_id,media_id,playback_id,media_type,title,show_id,
        season_number,episode_number,episode_end_number,started_at,ended_at,watched_seconds,completed,genres_json,tmdb_id)
        VALUES (?,?,?,?,?,?,1,11,12,?,?,?,1,'["Adventure"]',?)`).run(owner,media,id,show?'episode':'movie',
          'Test',show,at,at+duration*60000,duration*60,show?44:media==='one'?11:22);
    };
    add('prev','other',-400*1440,300);
    add('a','one',0,90);
    add('b','two',100,120);
    add('replay','one',255,90);
    add('episode','ep',400,40,'series');
    add('next','other',400*1440,300);
    const credits={cast:[{id:88,name:'Taylor'}],crew:[{id:89,name:'Morgan',job:'Director'}]};
    for (const id of [11,22]) require('../library-schema').storeCredits(db,'movie',id,credits);
    const data=await (await clubRequest(url,normalSessionToken)).json();
    assert.equal(data.movies,2);
    assert.equal(data.episodes,2);
    assert.equal(data.shows,1);
    assert.equal(data.plays,4);
    assert.equal(data.seconds,340*60);
    assert.equal(data.binge.seconds,210*60);
    assert.equal(data.binge.plays,2);
    assert.equal(data.actors[0].count,2);
    assert.equal(data.directors[0].count,2);
    assert.equal(data.genres[0].seconds,340*60);
    const other=await (await clubRequest(url,adminSessionToken)).json();
    assert.equal(other.seconds,0);
    assert.equal(other.first,null);
  } finally {
    db.exec('ROLLBACK TO wrapped_test; RELEASE wrapped_test');
  }
});

test('avatars and shelf order are account-scoped and validated',async()=>{
  const get=async token=>(await clubRequest('/api/account/me',token)).json();
  const ownerId=(await get(normalSessionToken)).user.id;
  const patch=fields=>clubRequest('/api/account/preferences',normalSessionToken,'PATCH',{ownerId,patch:fields});
  const db=require('../media-store').getDb();
  db.exec('SAVEPOINT profile_test');
  try {
    const homeOrder=['shows','movies','personal','collections','continue'];
    assert.equal((await patch({homeOrder:[...homeOrder,'movies']})).status,400);
    assert.equal((await patch({avatar:'https://untrusted.test/photo.jpg'})).status,400);
    assert.equal((await patch({avatar:'data:image/svg+xml;base64,abcdef'})).status,400);
    const movie=db.prepare("SELECT id FROM media_items WHERE media_type='movie' LIMIT 1").get();
    db.prepare('UPDATE media_items SET tmdb_id=99,available=1,hidden=0 WHERE id=?').run(movie.id);
    require('../library-schema').storeCredits(db,'movie',99,{cast:[{name:'Finn',id:3,character:'Pilot',profile_path:'/f.jpg'}],crew:[]});
    const result=await (await clubRequest('/api/account/portraits',normalSessionToken)).json();
    assert.equal(result.portraits[0].character,'Pilot');
    assert.equal((await patch({homeOrder,avatar:'/f.jpg'})).status,200);
    const me=await get(normalSessionToken);
    assert.equal(me.preferences.avatar,'/f.jpg');
    assert.deepEqual(me.preferences.homeOrder,homeOrder);
    assert.equal((await get(adminSessionToken)).preferences.avatar,undefined);
    assert.equal((await patch({avatar:null})).status,200);
  } finally { db.exec('ROLLBACK TO profile_test; RELEASE profile_test'); }
});

test('schema 11 upgrade adds artwork without rewriting collections or their order', () => {
  const { getDb, migrateCatalogSchema } = require('../media-store');
  const db = getDb();
  db.exec('SAVEPOINT collection_upgrade');
  try {
    db.exec(`DROP TABLE collection_art; DELETE FROM schema_migrations WHERE version = 12;
      PRAGMA user_version = 11; INSERT INTO movie_collections(name) VALUES ('Old collection');
      INSERT INTO collection_movies SELECT last_insert_rowid(), id, 0 FROM media_items WHERE media_type='movie' LIMIT 1`);
    const before = db.prepare('SELECT * FROM collection_movies').all();
    assert.ok(before.length);
    migrateCatalogSchema(db);
    assert.deepEqual(db.prepare('SELECT * FROM collection_movies').all(),before);
    assert.equal(db.prepare('SELECT previous_version FROM schema_migrations WHERE version=12').get().previous_version,11);
    assert.equal(db.prepare('SELECT count(*) AS n FROM collection_art').get().n,0);
  } finally { db.exec('ROLLBACK TO collection_upgrade; RELEASE collection_upgrade'); }
});

test('shared collections require an admin, preserve order, and omit hidden movies', async () => {
  const url = '/api/admin/collections';
  const { movies } = await (await clubRequest(url, adminSessionToken)).json();
  const ids = movies.map((item) => item.id).reverse();
  assert.ok(ids.length);
  const group = { name: 'Sample collection', movies: ids };
  assert.equal((await clubRequest(url, normalSessionToken, 'PUT', group)).status, 403);
  assert.equal((await clubRequest(url, adminSessionToken, 'PUT', { ...group, movies: ['invalid'] })).status, 400);
  assert.equal((await clubRequest(url, adminSessionToken, 'PUT', group)).status, 200);
  const list = async () => (await fetch(baseUrl+'/api/collections').then((res) => res.json())).collections;
  const [saved] = await list();
  assert.deepEqual(saved.movies, ids);
  const artUrl = baseUrl + '/api/collections/' + saved.id + '/art';
  const logo = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname,'../web/icons/apple-touch-icon-v2.png')).toString('base64');
  const art = { banner:null, logo };
  assert.equal((await clubRequest(url, adminSessionToken, 'PUT', { ...saved, art:{ ...art, logo:'data:image/svg+xml;base64,AAAA' } })).status,400);
  assert.equal((await clubRequest(url, adminSessionToken, 'PUT', { ...saved, art })).status,200);
  assert.equal((await list())[0].hasArt,true);
  assert.equal((await clubRequest(url, adminSessionToken, 'PUT', saved)).status,200);
  assert.deepEqual(await fetch(artUrl).then(res=>res.json()), art);
  assert.equal((await fetch(baseUrl+'/mobile/collections/'+saved.id+'/sample-collection')).status,200);
  const { setCatalogVisibility } = require('../media-store');
  setCatalogVisibility({ scope: 'movie', id: ids[0] }, true);
  assert.deepEqual((await list())[0]?.movies || [], ids.slice(1));
  setCatalogVisibility({ scope: 'movie', id: ids[0] }, false);
  assert.equal((await clubRequest(url + '/' + saved.id, adminSessionToken, 'DELETE')).status, 200);
  assert.equal((await fetch(artUrl)).status,404);
  assert.deepEqual(await list(), []);
  assert.equal((await (await clubRequest(url, adminSessionToken)).json()).movies.length, ids.length);
});

test('theme, banner and spoiler preferences belong only to the signed-in user', async () => {
  const me = async (token) => (await clubRequest('/api/account/me', token)).json();
  const ownerId = (await me(normalSessionToken)).user.id;
  const banner = (await (await clubRequest('/api/admin/collections', adminSessionToken)).json()).movies[0].id;
  const patch = { theme:'video-store', banner, personalized:false, spoilers:true };
  const save = (token, fields) => clubRequest('/api/account/preferences', token, 'PATCH', { ownerId, patch:fields });
  assert.equal((await save(adminSessionToken, patch)).status, 409);
  assert.equal((await save(normalSessionToken, { banner:'invalid' })).status, 400);
  assert.equal((await save(normalSessionToken, patch)).status, 200);
  assert.deepEqual((await me(normalSessionToken)).preferences, patch);
  assert.deepEqual((await me(adminSessionToken)).preferences, {});
});

test('library checks handle overlapping double episodes, missing numbers and duplicate movies', async () => {
  const url = '/api/admin/library/checks';
  assert.equal((await clubRequest(url, normalSessionToken)).status, 403);
  const { getDb } = require('../media-store');
  const db = getDb();
  db.exec('SAVEPOINT checks_test');
  try {
    const item = db.prepare("SELECT * FROM media_items WHERE media_type='episode' LIMIT 1").get();
    const film = db.prepare("SELECT * FROM media_items WHERE media_type='movie' LIMIT 1").get();
    const duplicate = (source, id, values) => {
      const row = { ...source, id, filename:id, file_path:id, relative_path:id, ...values };
      db.prepare('INSERT INTO media_items ('+Object.keys(row).join(',')+') VALUES ('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row));
    };
    duplicate(item, 'double', { season_number:9, episode_number:1, episode_end_number:2 });
    duplicate(item, 'overlap', { season_number:9, episode_number:2 });
    duplicate(item, 'later', { season_number:9, episode_number:5 });
    duplicate(film, 'secondCopy', {});
    const check = await (await clubRequest(url, adminSessionToken)).json();
    assert.deepEqual(check.missing.find((entry) => entry.title.endsWith('Season 9')).gaps, ['3-4']);
    assert.ok(check.duplicates.some((entry) => entry.files.includes('secondCopy')));
    assert.ok(check.duplicates.some((entry) => entry.files.includes('overlap') && entry.files.includes('double')));
  } finally { db.exec('ROLLBACK TO checks_test; RELEASE checks_test'); }
});

test('production history coalesces restarts and supports admin release notes', async () => {
  const { recordDeployment } = require('../club-store');
  const url = '/api/admin/deployments';
  const sample = { version:'1', revision:null, build:'test1' };
  recordDeployment(sample);
  recordDeployment(sample);
  recordDeployment({ ...sample, build:'test2' });
  const get = async () => (await (await clubRequest(url, adminSessionToken)).json()).deployments;
  const saved = await get();
  assert.equal(saved.length, 2);
  assert.equal((await clubRequest(url, normalSessionToken)).status, 403);
  await clubRequest(url + '/' + saved[0].id, adminSessionToken, 'PATCH', { notes:'Updated collection editor' });
  assert.equal((await get())[0].notes, 'Updated collection editor');
});

test('import notifications are opt-in and summarize new titles only', async () => {
  const { notifyImports } = require('../club-store');
  const messages = [];
  const mock = async (_, options) => { messages.push(JSON.parse(options.body)); return { ok:true }; };
  const config = { token:'test', chat:'example' };
  await notifyImports({}, { new:1 }, ['A'], mock);
  await notifyImports(config, { new:0 }, [], mock);
  await notifyImports(config, { new:2 }, ['Film','Series S1E2'], mock);
  assert.equal(messages.length,1);
  assert.match(messages[0].text,/Film\nSeries S1E2/);
});
