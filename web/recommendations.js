// Content-based ranking. No other viewer's history contributes to a score.
const Recommendations = (() => {
  function select(entries, collections, credits, ratings, sourceId, now = Date.now()) {
    const profile = new Map();
    const links = new Map();
    for (const group of collections) {
      for (const id of group.movies) {
        if (!links.has(id)) links.set(id,[]);
        links.get(id).push(group);
      }
    }
    function features(entry) {
      const roles = credits.titles?.[entry.key];
      const result = entry.genres.map(name=>['genre:'+name,1,'More '+name]);
      for (const id of roles?.director || []) result.push(['dir:'+id,3,'Directed by '+credits.people[id]]);
      for (const id of roles?.actor || []) result.push(['cast:'+id,1.8,'With '+credits.people[id]]);
      for (const group of links.get(entry.key)||[]) result.push(['collection:'+group.id,4,group.name]);
      return result;
    }
    const prepared = entries.map(entry=>({entry,features:features(entry)}));
    for (const {entry,features} of prepared) {
      const score = ratings.get(entry.key);
      const recent = Math.pow(0.5,Math.max(0,now-(entry.lastWatch || 0))/(90*86400000));
      const watched = entry.watched ? (entry.finished ? 1.6 : 0.45)*(1+recent) : 0;
      const affinity = sourceId ? Number(sourceId===entry.key)
        : (entry.favorite ? 3 : 0) + watched + (score ? (score-6)*1.2 : 0);
      if (!affinity) continue;
      for (const [key] of features) profile.set(key,(profile.get(key)||0)+affinity);
    }
    const candidates = [];
    for (const {entry,features} of prepared) {
      const stars = ratings.get(entry.key);
      if (entry.key===sourceId || stars<=4 || (!sourceId && (entry.watched || entry.favorite || stars))) continue;
      let score=0, strongest=0, reason='';
      for (const [key,weight,label] of features) {
        const signal = profile.get(key) || 0;
        const value = weight*Math.sign(signal)*Math.log1p(Math.abs(signal));
        score+=value;
        if (value>strongest) { strongest=value; reason=label; }
      }
      if (score>0) candidates.push({entry,score,reason,features});
    }
    // Greedy reranking discounts repeated franchises and genres after each pick.
    const shown=new Map(), picks=[];
    while (candidates.length && picks.length<10) {
      let best=0, max=-Infinity;
      for (const [index,item] of candidates.entries()) {
        let penalty=1;
        for (const [key] of item.features) {
          penalty+=(shown.get(key)||0)*(key.startsWith('collection:')?0.85:0.14);
        }
        const value=item.score/penalty;
        if (value>max || (value===max && item.entry.added>candidates[best].entry.added)) {
          best=index; max=value;
        }
      }
      const [pick]=candidates.splice(best,1);
      picks.push(pick);
      for (const [key] of pick.features) shown.set(key,(shown.get(key)||0)+1);
    }
    return picks;
  }
  return {select};
})();
if (typeof module !== 'undefined') module.exports=Recommendations;
