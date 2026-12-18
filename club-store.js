const { getDb, atomic } = require('./media-store');

function preferences(userId) {
  if (!userId) return {};
  const row = getDb().prepare('SELECT preferences FROM viewer_preferences WHERE user_id = ?').get(userId);
  return row ? JSON.parse(row.preferences) : {};
}

function savePreferences(userId, patch) {
  const prefs = preferences(userId);
  const db = getDb();
  if (!patch || !Object.keys(patch).length) return null;
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'theme') {
      if (!['archive','electric-lounge','video-store','the-shelf','midnight','broadcast'].includes(value)) return null;
    } else if (key === 'spoilers' || key === 'personalized' || key === 'searchHistory') {
      if (typeof value !== 'boolean') return null;
    } else if (key === 'homeOrder') {
      const sections = ['continue','movies','shows','collections','personal'];
      if (!Array.isArray(value) || value.length !== sections.length || !sections.every(id=>value.includes(id))) return null;
    } else if (key === 'avatar') {
      if (value !== null && (typeof value !== 'string' || value.length>48000 ||
          !(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(value) ||
            (/^\/[a-zA-Z0-9_.-]+$/.test(value) && db.prepare('SELECT 1 FROM people WHERE photo=?').get(value))))) return null;
    } else if (key === 'banner') {
      if (value !== null && (typeof value !== 'string' || !db.prepare(`
        SELECT id FROM media_items WHERE id = ? AND hidden=0 AND media_type='movie'
        UNION SELECT id FROM shows WHERE id = ? AND hidden=0
      `).get(value, value))) return null;
    } else return null;
    prefs[key] = value;
  }
  db.prepare('INSERT OR REPLACE INTO viewer_preferences (user_id,preferences) VALUES (?,?)')
    .run(userId, JSON.stringify(prefs));
  return prefs;
}

function collections(admin = false) {
  const db = getDb();
  const rows = db.prepare(`SELECT id,name,collection_id IS NOT NULL AS hasArt FROM movie_collections
    LEFT JOIN collection_art ON collection_id=id ORDER BY id`).all();
  const groups = new Map(rows.map(row => [row.id, { ...row, hasArt: !!row.hasArt, movies: [] }]));
  for (const link of db.prepare(`SELECT collection_id,media_id FROM collection_movies
    JOIN media_items m ON m.id=media_id WHERE ? OR (m.hidden=0 AND m.available=1)
    ORDER BY collection_id,ordinal`).all(Number(admin))) {
    groups.get(link.collection_id).movies.push(link.media_id);
  }
  return [...groups.values()].filter(row => admin || row.movies.length);
}

function collectionArt(id, admin) {
  return getDb().prepare(`SELECT banner,logo FROM collection_art a WHERE a.collection_id=? AND
    (? OR EXISTS (SELECT 1 FROM collection_movies c JOIN media_items m ON m.id=c.media_id
      WHERE c.collection_id=a.collection_id AND m.hidden=0 AND m.available=1))`).get(id,Number(admin));
}

function validImage(data, type) {
  if (data === null) return true;
  const prefix = 'data:image/' + type + ';base64,';
  if (typeof data !== 'string' || data.length > 750000 || !data.startsWith(prefix)) return false;
  const encoded = data.slice(prefix.length);
  const bytes = Buffer.from(encoded,'base64');
  if (bytes.length < 24 || bytes.toString('base64') !== encoded) return false;
  return type === 'jpeg'
    ? bytes.subarray(0,3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9'
    : bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && bytes.toString('ascii',12,16) === 'IHDR';
}

function saveCollection(input) {
  const db = getDb();
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  const movies = input?.movies;
  if (!name || name.length > 70 || !Array.isArray(movies) || movies.length > 500 ||
      movies.some((id) => typeof id !== 'string') || new Set(movies).size !== movies.length) return false;
  const find = db.prepare("SELECT id FROM media_items WHERE id=? AND media_type='movie'");
  if (movies.some((id) => !find.get(id))) return false;
  if (input.id != null && !Number.isSafeInteger(input.id)) return false;
  const { art } = input;
  if (art !== undefined && (!art || !validImage(art.banner,'jpeg') || !validImage(art.logo,'png'))) return false;
  return atomic(db, () => {
    const result = input.id == null
      ? db.prepare('INSERT OR IGNORE INTO movie_collections(name) VALUES (?)').run(name)
      : db.prepare('UPDATE OR IGNORE movie_collections SET name=? WHERE id=?').run(name,input.id);
    if (!result.changes) return false;
    const id = input.id ?? result.lastInsertRowid;
    db.prepare('DELETE FROM collection_movies WHERE collection_id=?').run(id);
    const insert = db.prepare('INSERT INTO collection_movies VALUES (?,?,?)');
    movies.forEach((movie, index) => insert.run(id,movie,index));
    if (art) {
      if (!art.banner && !art.logo) db.prepare('DELETE FROM collection_art WHERE collection_id=?').run(id);
      else db.prepare('INSERT OR REPLACE INTO collection_art (collection_id,banner,logo) VALUES (?,?,?)')
        .run(id,art.banner,art.logo);
    }
    return true;
  });
}

function libraryChecks() {
  const db = getDb();
  const groups = new Map();
  const seasons = new Map();
  const missing = [];
  function add(key, title, file) {
    if (!groups.has(key)) groups.set(key, { title, files: [] });
    groups.get(key).files.push(file);
  }
  const rows = db.prepare(`SELECT m.media_type, m.title, m.filename, m.relative_path, m.tmdb_id,
    m.normalized_title, m.release_date, m.show_id, m.season_number, m.episode_number, m.episode_end_number,
    s.title AS series FROM media_items m LEFT JOIN shows s ON m.show_id=s.id
    WHERE m.available=1 ORDER BY m.title`).all();
  for (const row of rows) {
    const file = row.relative_path || row.filename;
    if (row.media_type === 'movie') {
      const year = (row.release_date || '').slice(0, 4);
      const key = row.tmdb_id ? 'tmdb:' + row.tmdb_id : 'name:' + row.normalized_title + ':' + year;
      add(key, row.title + (year ? ' (' + year + ')' : ''), file);
      continue;
    }
    const start = row.episode_number;
    if (!row.series || !(start >= 1) || row.season_number == null) continue;
    const season = row.show_id + ':' + row.season_number;
    const title = row.series + ' / Season ' + row.season_number;
    if (!seasons.has(season)) seasons.set(season, { title, numbers: new Set(), season: row.season_number });
    const end = Math.max(start, Math.min(start + 500, row.episode_end_number || start));
    for (let n = start; n <= end; n++) {
      add(season + ':' + n, title + ' / Episode ' + n, file);
      seasons.get(season).numbers.add(n);
    }
  }
  for (const { title, numbers, season } of seasons.values()) {
    if (season === 0) continue;
    const gaps = [];
    let expected = 1;
    for (const n of [...numbers].sort((a, b) => a - b)) {
      if (n > expected) gaps.push(expected === n - 1 ? String(expected) : expected + '-' + (n - 1));
      expected = n + 1;
    }
    if (gaps.length) missing.push({ title, gaps });
  }
  return { missing, duplicates: [...groups.values()].filter((entry) => entry.files.length > 1) };
}

function recordDeployment({ version, revision, build }, notes = '') {
  const db = getDb();
  const last = db.prepare('SELECT * FROM deployment_history ORDER BY id DESC LIMIT 1').get();
  if (last && last.build === build && last.revision === revision && last.version === version) return;
  db.prepare('INSERT INTO deployment_history (started,version,revision,build,notes) VALUES (?,?,?,?,?)')
    .run(Date.now(), version, revision, build, notes.slice(0, 3000));
}

async function notifyImports(config, status, titles, send = fetch) {
  if (!config.token || !config.chat || !status.new) return;
  const message = ['MyFlix / ' + status.new + ' new library ' + (status.new === 1 ? 'item' : 'items'),
    ...titles.slice(0, 12).map((title) => title.slice(0, 160))];
  if (status.new > 12) message.push('And ' + (status.new - 12) + ' more');
  try {
    const response = await send('https://api.telegram.org/bot' + config.token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ chat_id: config.chat, text: message.join('\n') }),
    });
    if (!response.ok) throw new Error();
  } catch {
    // Fetch errors may contain the bot token. Never log the request URL.
    console.warn('MyFlix import notification failed. Check the Telegram configuration.');
  }
}

module.exports = { preferences, savePreferences, collections, collectionArt, saveCollection, libraryChecks, recordDeployment, notifyImports };
