const { getDb } = require('./media-store');

const libraryTitles = `WITH titles AS (
  SELECT 'movie' kind,id,tmdb_id,title FROM media_items
    WHERE media_type='movie' AND available=1 AND hidden=0
  UNION ALL SELECT 'show',s.id,s.tmdb_id,s.title FROM shows s
    WHERE s.hidden=0 AND EXISTS(SELECT 1 FROM media_items m WHERE m.show_id=s.id AND m.available=1 AND m.hidden=0)
)`;

function discovery(db) {
  const titles = {};
  const people = {};
  const credits = db.prepare(libraryTitles + `
    SELECT t.id,c.role,c.person_id,p.name FROM titles t
    JOIN title_credits c ON t.kind=c.kind AND t.tmdb_id=c.tmdb_id
    JOIN people p ON p.tmdb_id=c.person_id
    WHERE c.role='director' OR c.ordinal<12 ORDER BY c.ordinal`).all();
  for (const row of credits) {
    const roles = titles[row.id] ??= { actor:[], director:[] };
    roles[row.role].push(row.person_id);
    people[row.person_id] = row.name;
  }
  return { titles, people };
}

function portraits(db) {
  return db.prepare(libraryTitles + `
    SELECT DISTINCT t.title,c.character,p.name,p.photo FROM titles t
    JOIN title_credits c ON t.kind=c.kind AND t.tmdb_id=c.tmdb_id
    JOIN people p ON p.tmdb_id=c.person_id
    WHERE c.role='actor' AND p.photo IS NOT NULL AND p.photo<>''
    ORDER BY c.ordinal,t.title`).all();
}

function personality({movies,episodes,shows,genres,seconds,plays,binge}) {
  if (!seconds) return ['Opening night','Your first recorded screening is still ahead.'];
  if (episodes >= 5 && episodes >= movies*3) return ['The serial devotee','One more episode became a tradition.'];
  if (binge.seconds >= 4*3600 && binge.plays >= 2) return ['The marathon host','You made time for a double feature and then some.'];
  if (genres.length >= 6 && movies + shows >= 4) return ['The genre explorer','You wandered far beyond a single aisle.'];
  if (movies >= 5) return ['The feature collector','The big screen kept calling you back.'];
  if (plays >= 3 && genres[0]) return ['The ' + genres[0].name.toLowerCase() + ' regular','You found a corner of the cinema to call your own.'];
  return ['The curtain raiser','Every good season starts with a first screening.'];
}

function wrapped(db,userId,from,to) {
  // Attribute a session to the year in which it began. Old undated totals never enter this view.
  const rows = db.prepare(`SELECT * FROM viewing_history WHERE user_id=? AND started_at>=? AND started_at<?
    AND watched_seconds>0 ORDER BY started_at,ended_at`).all(userId,from,to);
  const films = new Set(), episodes = new Set(), shows = new Set(), productions = new Set();
  const genres = new Map(), faces = { actor:new Map(), director:new Map() };
  const credits = db.prepare(`SELECT c.role,p.tmdb_id,p.name,p.photo FROM title_credits c
    JOIN people p ON p.tmdb_id=c.person_id WHERE c.kind=? AND c.tmdb_id=?`);
  let seconds = 0, run;
  let binge = { seconds:0, plays:0 };
  for (const row of rows) {
    const movie = row.media_type === 'movie';
    const kind = movie ? 'movie' : 'show';
    const production = kind + ':' + (row.tmdb_id || row.show_id || row.media_id);
    if (!movie) shows.add(production);
    if (row.completed) {
      if (movie) films.add(production);
      else {
        const start = row.episode_number, end = row.episode_end_number ?? start;
        if (start == null) episodes.add(row.media_id);
        else for (let n=start;n<=Math.min(start+500,Math.max(start,end));n++) {
          episodes.add(production+':'+row.season_number+':'+n);
        }
      }
    }
    seconds += row.watched_seconds;
    if (!run || row.started_at - run.end > 30*60000) {
      run = { start:row.started_at, end:row.started_at, seconds:0, plays:0 };
    }
    // Do not credit breaks or simultaneous streams twice in a single binge.
    run.seconds += Math.min(row.watched_seconds,Math.max(0,row.ended_at-run.end)/1000);
    run.end = Math.max(row.ended_at,run.end);
    run.plays++;
    if (run.seconds > binge.seconds) binge = run;
    let tags;
    try { tags = JSON.parse(row.genres_json); } catch { tags = []; }
    if (Array.isArray(tags)) {
      for (const tag of new Set(tags)) {
        if (typeof tag==='string' && tag) genres.set(tag,(genres.get(tag)||0)+row.watched_seconds);
      }
    }
    if (!row.tmdb_id || productions.has(production)) continue;
    productions.add(production);
    for (const person of credits.all(kind,row.tmdb_id)) {
      const list = faces[person.role];
      const entry = list.get(person.tmdb_id) || {name:person.name,photo:person.photo,count:0};
      entry.count++;
      list.set(person.tmdb_id,entry);
    }
  }
  const top = role => [...faces[role].values()].sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name)).slice(0,3);
  const result = {
    first:rows[0]?.started_at ?? null, plays:rows.length, seconds, movies:films.size,
    episodes:episodes.size, shows:shows.size, binge,
    genres:[...genres].map(([name,seconds])=>({name,seconds})).sort((a,b)=>b.seconds-a.seconds),
    actors:top('actor'), directors:top('director'),
  };
  result.personality = personality(result);
  result.genres = result.genres.slice(0,5);
  return result;
}

function register(app,requireAccount,optionalLibraryAuth) {
  app.get('/api/discovery',optionalLibraryAuth,(_req,res)=>res.json(discovery(getDb())));
  app.get('/api/account/portraits',requireAccount,(_req,res)=>res.json({portraits:portraits(getDb())}));
  app.get('/api/account/wrapped/2026',requireAccount,(req,res)=>{
    const boundary = (year,value) => {
      const utc = Date.UTC(year,0,1), local = Number(value);
      return Number.isSafeInteger(local) && Math.abs(utc-local)<=14*3600000 ? local : utc;
    };
    res.set('Cache-Control','private, no-store').json(wrapped(getDb(),req.account.user.id,
      boundary(2026,req.query.from),boundary(2027,req.query.to)));
  });
}

module.exports = { register, wrapped, portraits, discovery };
