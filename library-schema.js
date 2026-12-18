const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const version = 12;

function backupBeforeUpgrade(directory) {
  const file = path.join(directory, 'my-media-app.sqlite');
  if (!fs.existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const old = db.prepare('PRAGMA user_version').get().user_version;
    if (old >= version) return;
    const backups = path.join(directory, 'backups');
    fs.mkdirSync(backups, { recursive: true });
    const target = path.join(backups, 'my-media-app-before-v' + version + '-' + Date.now() + '.sqlite');
    db.prepare('VACUUM INTO ?').run(target);
    const copy = new DatabaseSync(target, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok'
        || copy.prepare('PRAGMA user_version').get().user_version !== old) {
        throw new Error('Database backup verification failed. Upgrade stopped.');
      }
    } finally { copy.close(); }
    return target;
  } finally { db.close(); }
}

function migrate(db, old) {
  if (old > version) throw new Error('Database is newer than this server.');
  if (old === version) return;
  if (old < 11) migrateCatalog(db);
  db.exec(`CREATE TABLE IF NOT EXISTS collection_art (
    collection_id INTEGER PRIMARY KEY REFERENCES movie_collections(id) ON DELETE CASCADE,
    banner TEXT, logo TEXT
  )`);
  db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES (?,?,?,?)')
    .run(version,old,Date.now(),old === 11 ? 'Collection banners and logos' : 'Viewing history, catalog, account controls and collection artwork');
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Catalog integrity check failed.');
}

function migrateCatalog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, previous_version INTEGER NOT NULL,
      applied_at INTEGER NOT NULL, description TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collection_movies (
      collection_id INTEGER NOT NULL REFERENCES movie_collections(id) ON DELETE CASCADE,
      media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
      PRIMARY KEY(collection_id, media_id), UNIQUE(collection_id, ordinal)
    );
    CREATE INDEX IF NOT EXISTS idx_collection_movies_media ON collection_movies(media_id);
    CREATE TABLE IF NOT EXISTS genres (
      id INTEGER PRIMARY KEY, name TEXT COLLATE NOCASE NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS title_genres (
      kind TEXT NOT NULL CHECK(kind IN ('movie','show')), title_id TEXT NOT NULL,
      genre_id INTEGER NOT NULL REFERENCES genres(id),
      PRIMARY KEY(kind, title_id, genre_id)
    );
    CREATE INDEX IF NOT EXISTS idx_title_genres_genre ON title_genres(genre_id);
    CREATE TABLE IF NOT EXISTS people (tmdb_id INTEGER PRIMARY KEY, name TEXT NOT NULL, photo TEXT);
    CREATE TABLE IF NOT EXISTS title_credits (
      kind TEXT NOT NULL CHECK(kind IN ('movie','show')), tmdb_id INTEGER NOT NULL,
      person_id INTEGER NOT NULL REFERENCES people(tmdb_id),
      role TEXT NOT NULL CHECK(role IN ('actor','director')), character TEXT, ordinal INTEGER NOT NULL,
      PRIMARY KEY(kind, tmdb_id, person_id, role)
    );
    CREATE INDEX IF NOT EXISTS idx_credits_person ON title_credits(person_id,role);
    CREATE TABLE IF NOT EXISTS personal_ratings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('movie','show')), title_id TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 10), updated_at INTEGER NOT NULL,
      PRIMARY KEY(user_id,kind,title_id)
    );
    CREATE TABLE IF NOT EXISTS recent_searches (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      query TEXT COLLATE NOCASE NOT NULL CHECK(length(query) BETWEEN 1 AND 120),
      searched_at INTEGER NOT NULL, PRIMARY KEY(user_id,query)
    );
    CREATE TABLE IF NOT EXISTS history_resets (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, cleared_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS forgotten_plays (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      playback_id TEXT NOT NULL, PRIMARY KEY(user_id, playback_id)
    );
    CREATE TABLE IF NOT EXISTS archived_plays (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_id TEXT NOT NULL, playback_id TEXT NOT NULL, media_type TEXT NOT NULL, title TEXT NOT NULL,
      show_id TEXT, show_title TEXT, season_number INTEGER, episode_number INTEGER, episode_end_number INTEGER,
      started_at INTEGER, ended_at INTEGER, start_position REAL, end_position REAL, duration REAL,
      watched_seconds REAL NOT NULL, completed INTEGER NOT NULL, genres_json TEXT, tmdb_id INTEGER,
      PRIMARY KEY(user_id,media_id,playback_id)
    );
    CREATE INDEX IF NOT EXISTS idx_archive_time ON archived_plays(user_id,started_at DESC);
    CREATE TRIGGER IF NOT EXISTS preserve_plays BEFORE DELETE ON media_items BEGIN
      INSERT OR IGNORE INTO archived_plays
        SELECT t.user_id, OLD.id, t.playback_id, OLD.media_type, OLD.title,
          OLD.show_id, s.title, OLD.season_number, OLD.episode_number, OLD.episode_end_number,
          v.started_at,v.ended_at,v.start_position,v.end_position,v.duration,t.seconds,
          COALESCE(v.completed,p.ever_completed,0),COALESCE(s.genres_json,OLD.genres_json),
          CASE WHEN OLD.show_id IS NULL THEN OLD.tmdb_id ELSE s.tmdb_id END
        FROM playback_totals t LEFT JOIN viewing_sessions v USING(user_id,media_id,playback_id)
        LEFT JOIN shows s ON s.id=OLD.show_id
        LEFT JOIN media_watch_progress p ON p.media_id=t.media_id AND p.user_id=t.user_id
        WHERE t.media_id=OLD.id;
    END;
    DROP VIEW IF EXISTS viewing_history;
    CREATE VIEW viewing_history AS
      SELECT v.user_id, v.media_id, v.playback_id, m.media_type, m.title,
        m.show_id, s.title AS show_title, m.season_number, m.episode_number, m.episode_end_number,
        v.started_at, v.ended_at, v.start_position, v.end_position, v.duration,
        t.seconds AS watched_seconds, v.completed,
        CASE WHEN p.completed = 0 THEN p.position ELSE 0 END AS current_resume_position,
        COALESCE(s.genres_json,m.genres_json) AS genres_json,
        CASE WHEN m.show_id IS NULL THEN m.tmdb_id ELSE s.tmdb_id END AS tmdb_id, 0 AS archived
      FROM viewing_sessions v
      JOIN playback_totals t USING(user_id, media_id, playback_id)
      JOIN media_items m ON m.id = v.media_id
      LEFT JOIN shows s ON s.id = m.show_id
      LEFT JOIN media_watch_progress p ON p.user_id = v.user_id AND p.media_id = v.media_id
      UNION ALL SELECT user_id, media_id, playback_id, media_type, title, show_id, show_title,
        season_number, episode_number, episode_end_number, started_at, ended_at, start_position,
        end_position, duration, watched_seconds, completed, NULL, genres_json, tmdb_id, 1
      FROM archived_plays WHERE started_at IS NOT NULL;
  `);
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(col => col.name === 'device')) {
    db.exec("ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT 'Unknown device'");
  }
  if (db.prepare('PRAGMA table_info(movie_collections)').all().some(col => col.name === 'movies')) {
    db.exec(`
      INSERT OR IGNORE INTO collection_movies
        SELECT c.id,m.id,j.key FROM movie_collections c, json_each(c.movies) j
        JOIN media_items m ON m.id=j.value WHERE m.media_type='movie';
      ALTER TABLE movie_collections DROP COLUMN movies;
    `);
  }
  for (const [table,kind] of [['media_items','movie'],['shows','show']]) {
    const select = "json_each(CASE WHEN json_valid(NEW.genres_json) THEN NEW.genres_json ELSE '[]' END)";
    const gate = kind === 'movie' ? "WHEN NEW.media_type='movie'" : '';
    for (const event of ['INSERT','UPDATE OF genres_json']) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_genres_${event.split(' ')[0]}
        AFTER ${event} ON ${table} ${gate} BEGIN
        DELETE FROM title_genres WHERE kind='${kind}' AND title_id=NEW.id;
        INSERT INTO genres(name) SELECT DISTINCT trim(value) FROM ${select}
          WHERE type='text' AND trim(value)<>'' ON CONFLICT DO NOTHING;
        INSERT INTO title_genres SELECT '${kind}', NEW.id, g.id FROM ${select} j
          JOIN genres g ON g.name=trim(j.value) WHERE j.type='text' ON CONFLICT DO NOTHING;
      END;`);
    }
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS ${table}_remove_links AFTER DELETE ON ${table} BEGIN
        DELETE FROM title_genres WHERE kind='${kind}' AND title_id=OLD.id;
        DELETE FROM personal_ratings WHERE kind='${kind}' AND title_id=OLD.id;
      END;
      UPDATE ${table} SET genres_json=genres_json WHERE genres_json IS NOT NULL
        ${kind === 'movie' ? "AND media_type='movie'" : ''};
    `);
  }
}

function storeCredits(db, kind, id, credits) {
  if (!Array.isArray(credits?.cast) || !Array.isArray(credits?.crew)) return;
  const people = db.prepare(`INSERT INTO people VALUES (?,?,?) ON CONFLICT(tmdb_id)
    DO UPDATE SET name=excluded.name,photo=COALESCE(excluded.photo,people.photo)`);
  const link = db.prepare('INSERT OR IGNORE INTO title_credits VALUES (?,?,?,?,?,?)');
  db.exec('SAVEPOINT credits');
  try {
    db.prepare('DELETE FROM title_credits WHERE kind=? AND tmdb_id=?').run(kind,id);
    for (const [role,rows] of [['actor',credits.cast],['director',credits.crew.filter(p=>p.job==='Director')]]) {
      rows.forEach((p,index) => {
        if (!Number.isSafeInteger(p.id) || !p.name) return;
        people.run(p.id,p.name,p.profile_path || null);
        link.run(kind,id,p.id,role,p.character || null,index);
      });
    }
    db.exec('RELEASE credits');
  } catch (error) {
    db.exec('ROLLBACK TO credits; RELEASE credits');
    throw error;
  }
}

function retireLegacy(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='legacy_watch_progress'").get()) {
    for (const name of ['watch_progress','poster_overrides','favorites']) {
      db.exec(`ALTER TABLE ${name} RENAME TO legacy_${name};
        ALTER TABLE legacy_${name} ADD COLUMN imported INTEGER NOT NULL DEFAULT 0`);
    }
  }
  importArchive(db);
}

function importArchive(db) {
  db.exec(`
    INSERT OR IGNORE INTO media_watch_progress
      (user_id,media_id,position,duration,percent,completed,ever_completed,updated_at)
      SELECT w.user_id,m.id,w.position,w.duration,w.percent,w.completed,w.completed,w.updated_at
      FROM legacy_watch_progress w JOIN media_items m ON m.file_path=w.media_path
      WHERE w.imported=0 AND NOT EXISTS (SELECT 1 FROM history_resets r WHERE r.user_id=w.user_id);
    INSERT OR IGNORE INTO playback_totals
      SELECT w.user_id,m.id,'legacy',MIN(w.position,w.duration)
      FROM legacy_watch_progress w JOIN media_items m ON m.file_path=w.media_path
      JOIN media_watch_progress p ON p.user_id=w.user_id AND p.media_id=m.id AND p.updated_at=w.updated_at
      WHERE w.imported=0 AND NOT EXISTS (SELECT 1 FROM playback_totals t WHERE t.media_id=m.id AND t.user_id=w.user_id);
    UPDATE legacy_watch_progress SET imported=1 WHERE imported=0 AND media_path IN (SELECT file_path FROM media_items);
  `);
  for (const table of ['favorites','poster_overrides']) {
    const rows = db.prepare('SELECT rowid,* FROM legacy_'+table+' WHERE imported=0').all();
    const mark = db.prepare('UPDATE legacy_'+table+' SET imported=1 WHERE rowid=?');
    for (const row of rows) {
      const show = row.media_key.startsWith('show:');
      const matches = show
        ? db.prepare("SELECT id FROM shows WHERE 'show:tmdb:'||tmdb_id=? OR 'show:'||normalized_title=?").all(row.media_key,row.media_key)
        : db.prepare("SELECT id FROM media_items WHERE media_type='movie' AND file_path=?").all(row.media_path || row.media_key.slice(6));
      if (matches.length !== 1) continue;
      const target = [row.user_id,show?'show':'movie',matches[0].id];
      if (table==='favorites') db.prepare('INSERT OR IGNORE INTO media_favorites VALUES (?,?,?,?)').run(...target,row.updated_at);
      else if (/^\/[\w.-]+$/.test(row.tmdb_path)) {
        db.prepare('INSERT OR IGNORE INTO media_poster_overrides VALUES (?,?,?,?,?)').run(...target,row.tmdb_path,row.updated_at);
      } else continue;
      mark.run(row.rowid);
    }
  }
}

module.exports = { version, migrate, backupBeforeUpgrade, storeCredits, retireLegacy, importArchive };
