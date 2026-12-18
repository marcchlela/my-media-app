// Local release check. Only reads the old SQL declarations from the trusted release.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'myflix-schema-'));
process.env.DATA_DIR = dir;
process.env.NODE_ENV = 'production';
const file = path.join(dir,'my-media-app.sqlite');
const schema = require('../library-schema');
const store = require('../media-store');
const accounts = require('../account-store');
try {
  const db = new DatabaseSync(file);
  for (const name of ['account-store.js','media-store.js']) {
    const source = execFileSync('git',['show','de11237:'+name],{encoding:'utf8'});
    for (const [sql] of source.matchAll(/CREATE TABLE IF NOT EXISTS \w+ \([\s\S]*?\);/g)) db.exec(sql);
  }
  db.exec(`PRAGMA user_version=9;
    INSERT INTO users VALUES(1,'Test','Account','viewer@example.test','salt','hash',0,1,1);
    INSERT INTO media_sources(id,kind,root_path,created_at,updated_at) VALUES(1,'movies','/movies',1,1);
    INSERT INTO media_items(id,source_id,media_type,file_path,filename,title,source_title,normalized_title,created_at,updated_at,genres_json)
      VALUES('a',1,'movie','/movies/a','a','A','A','a',1,1,'["Drama","Family"]'),
            ('b',1,'movie','/movies/b','b','B','B','b',2,2,'["Drama"]');
    INSERT INTO movie_collections VALUES(1,'Collection','["b","a"]');
    INSERT INTO media_watch_progress VALUES(1,'a',58,60,100,1,2000);
    INSERT INTO playback_totals VALUES(1,'a','undated-play',35);
    INSERT INTO watch_progress VALUES(1,'/movies/b','B',0,10,60,16,0,2000);
    INSERT INTO favorites VALUES(1,'movie:/movies/a','/movies/a','A',0,1);
    INSERT INTO poster_overrides VALUES(1,'movie:/movies/b',NULL,'/example.jpg',1);
    INSERT INTO poster_overrides VALUES(1,'movie:/not-found','local.png',NULL,1);
  `);
  db.close();
  const copy = new DatabaseSync(schema.backupBeforeUpgrade(dir),{readOnly:true});
  assert.equal(copy.prepare('PRAGMA user_version').get().user_version,9);
  assert.equal(copy.prepare('SELECT movies FROM movie_collections').get().movies,'["b","a"]');
  copy.close();
  for (let run=0;run<2;run++) {
    if (run) assert.equal(schema.backupBeforeUpgrade(dir),undefined);
    const live = store.migrateCatalogSchema();
    store.atomic(live,()=>schema.retireLegacy(live));
    store.migrateLegacyAccountState();
    assert.equal(live.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.equal(live.prepare('PRAGMA foreign_key_check').get(),undefined);
    assert.equal(live.prepare("SELECT count(*) n FROM sqlite_master WHERE name='watch_progress'").get().n,0);
    assert.equal(live.prepare('SELECT count(*) n FROM legacy_poster_overrides WHERE imported=0').get().n,1);
    assert.equal(live.prepare('SELECT target_id FROM media_favorites').get().target_id,'a');
    assert.equal(live.prepare('SELECT tmdb_path FROM media_poster_overrides').get().tmdb_path,'/example.jpg');
    assert.deepEqual(require('../club-store').collections()[0].movies,['b','a']);
    assert.equal(live.prepare('SELECT count(*) n FROM genres').get().n,2);
    assert.equal(live.prepare('SELECT count(*) n FROM title_genres').get().n,3);
    assert.equal(live.prepare('SELECT count(*) n FROM schema_migrations').get().n,1);
    assert.equal(live.prepare("SELECT position FROM media_watch_progress WHERE media_id='b'").get().position,10);
    assert.equal(store.getViewingStats(1).watchedSeconds,45);
    assert.equal(store.getViewingStats(1).moviesWatched,1);
    accounts.closeDatabase();
  }
  console.log('PASS: de11237 schema, verified backup, session totals, desktop archive, collection order, genre backfill, restart and integrity checks.');
} finally {
  accounts.closeDatabase();
  fs.rmSync(dir,{recursive:true,force:true});
}
