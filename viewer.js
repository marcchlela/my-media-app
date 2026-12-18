const { getDb, atomic } = require('./media-store');

function deviceLabel(agent = '') {
  const platform = /iPhone|iPad|iPod/.test(agent) ? 'iOS' : /Android|Windows|Macintosh|Linux/.exec(agent)?.[0];
  const browser = /Edg/.test(agent) ? 'Edge' : /Firefox|FxiOS/.test(agent) ? 'Firefox'
    : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : '';
  return [browser,platform].filter(Boolean).join(' on ') || 'Unknown device';
}

function clearHistory(db, user, id) {
  return atomic(db, () => {
    if (id == null) {
      db.prepare('INSERT OR REPLACE INTO history_resets VALUES (?,?)').run(user,Date.now());
      for (const table of ['playback_totals','media_watch_progress','archived_plays','forgotten_plays']) {
        db.prepare('DELETE FROM ' + table + ' WHERE user_id=?').run(user);
      }
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='legacy_watch_progress'").get()) {
        db.prepare('DELETE FROM legacy_watch_progress WHERE user_id=?').run(user);
      }
      return true;
    }
    if (typeof id !== 'string') return false;
    const row = db.prepare('SELECT media_id,archived FROM viewing_history WHERE user_id=? AND playback_id=?').get(user,id);
    if (!row) return false;
    db.prepare('INSERT OR IGNORE INTO forgotten_plays VALUES (?,?)').run(user,id);
    const table = row.archived ? 'archived_plays' : 'playback_totals';
    db.prepare('DELETE FROM ' + table + ' WHERE user_id=? AND media_id=? AND playback_id=?').run(user,row.media_id,id);
    if (row.archived) return true;
    const args = [user,row.media_id];
    const previous = db.prepare(`SELECT *, MAX(completed) OVER () AS ever FROM viewing_sessions
      WHERE user_id=? AND media_id=? ORDER BY ended_at DESC LIMIT 1`).get(...args);
    const progress = db.prepare('SELECT last_playback_id FROM media_watch_progress WHERE user_id=? AND media_id=?').get(...args);
    if (progress?.last_playback_id === id) {
      if (!previous) db.prepare('DELETE FROM media_watch_progress WHERE user_id=? AND media_id=?').run(...args);
      else db.prepare(`UPDATE media_watch_progress SET position=?,duration=?,percent=?,completed=?,
        ever_completed=?,updated_at=?,last_playback_id=? WHERE user_id=? AND media_id=?`)
        .run(previous.end_position,previous.duration,previous.completed ? 100 : previous.end_position*100/previous.duration,
          previous.completed,previous.ever,previous.ended_at,previous.playback_id,...args);
    } else if (progress && previous) {
      db.prepare('UPDATE media_watch_progress SET ever_completed=MAX(completed,?) WHERE user_id=? AND media_id=?')
        .run(previous.ever,...args);
    }
    return true;
  });
}

function register(app, requireAccount) {
  const route = '/api/account/activity';
  app.use(route, requireAccount, (req,res,next) => {
    res.set('Cache-Control','private, no-store');
    const user = req.account.user.id;
    if (req.method !== 'GET' && req.body?.ownerId !== user) return res.status(409).json({error:'Account changed. Reload the page.'});
    const db = getDb();
    db.prepare("UPDATE sessions SET device=? WHERE token=? AND device='Unknown device'")
      .run(deviceLabel(req.get('user-agent')),req.account.token);
    next();
  });
  app.get(route, (req,res) => {
    const user = req.account.user.id;
    const db = getDb();
    const offset = Math.max(0,Math.min(1000000,Number.parseInt(req.query.offset,10) || 0));
    const history = db.prepare(`SELECT playback_id,media_id,title,show_title,season_number,episode_number,
      started_at,ended_at,start_position,end_position,watched_seconds,archived,completed
      FROM viewing_history WHERE user_id=? ORDER BY started_at DESC,playback_id LIMIT 21 OFFSET ?`).all(user,offset);
    const devices = db.prepare(`SELECT device,created_at,last_seen_at,token=? AS current FROM sessions
      WHERE user_id=? AND expires_at>? AND last_seen_at>? ORDER BY current DESC,last_seen_at DESC`)
      .all(req.account.token,user,Date.now(),Date.now()-14*86400000);
    const searches = db.prepare('SELECT query FROM recent_searches WHERE user_id=? ORDER BY searched_at DESC').all(user);
    const ratings = db.prepare(`SELECT title_id,rating FROM personal_ratings WHERE user_id=?`).all(user);
    res.json({history:history.slice(0,20),more:history.length>20,devices,searches,ratings});
  });
  app.delete(route+'/history', (req,res) => {
    const { playbackId, all } = req.body;
    if ((all !== true && !playbackId) || !clearHistory(getDb(),req.account.user.id,all === true ? null : playbackId)) {
      return res.status(400).json({error:'Choose a viewing session.'});
    }
    res.json({ok:true});
  });
  app.delete(route+'/devices', (req,res) => {
    getDb().prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(req.account.user.id,req.account.token);
    res.json({ok:true});
  });
  app.post(route+'/searches', (req,res) => {
    const db = getDb(), user = req.account.user.id;
    if (require('./club-store').preferences(user).searchHistory === false) return res.json({ok:true});
    const query = typeof req.body.query === 'string' && req.body.query.trim();
    if (!query || query.length>120) return res.status(400).json({error:'Invalid search.'});
    db.prepare('INSERT OR REPLACE INTO recent_searches VALUES (?,?,?)').run(user,query,Date.now());
    db.prepare(`DELETE FROM recent_searches WHERE user_id=? AND query NOT IN
      (SELECT query FROM recent_searches WHERE user_id=? ORDER BY searched_at DESC,rowid DESC LIMIT 20)`).run(user,user);
    res.json({ok:true});
  });
  app.delete(route+'/searches', (req,res) => {
    const {query,all} = req.body;
    if (all !== true && typeof query !== 'string') return res.status(400).json({error:'Choose a search.'});
    getDb().prepare('DELETE FROM recent_searches WHERE user_id=? AND (? OR query=?)')
      .run(req.account.user.id,Number(all===true),all===true ? null : query);
    res.json({ok:true});
  });
  app.put(route+'/rating', (req,res) => {
    const {id,kind,rating} = req.body;
    const db = getDb(), user = req.account.user.id;
    const target = kind==='movie' ? "media_items WHERE media_type='movie'" : "shows WHERE 1";
    if (!['movie','show'].includes(kind) || typeof id!=='string' ||
        !Number.isInteger(rating) || rating<0 || rating>10 ||
        !db.prepare('SELECT id FROM '+target+' AND hidden=0 AND id=?').get(id)) {
      return res.status(400).json({error:'Invalid rating.'});
    }
    if (rating) db.prepare('INSERT OR REPLACE INTO personal_ratings VALUES (?,?,?,?,?)').run(user,kind,id,rating,Date.now());
    else db.prepare('DELETE FROM personal_ratings WHERE user_id=? AND kind=? AND title_id=?').run(user,kind,id);
    res.json({ok:true});
  });
}
module.exports = { register, deviceLabel };
