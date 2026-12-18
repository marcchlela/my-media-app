const test = require('node:test');
const assert = require('node:assert/strict');
const {select}=require('../web/recommendations');

test('personal picks balance director, actor and genre matches with dislikes and prior viewing',()=>{
  const films=['seed','director','actor','genre','dislike','seen'].map(key=>({
    key,genres:['genre','seed','seen'].includes(key)?['Drama']:[],watched:key==='seen',
  }));
  const people={titles:{seed:{director:[5],actor:[6]},director:{director:[5]},actor:{actor:[6]},dislike:{actor:[6]}},people:{5:'Morgan',6:'Lee'}};
  const picks=select(films,[],people,new Map([['seed',10],['dislike',3]]));
  assert.deepEqual(picks.map(p=>p.entry.key),['director','genre','actor']);
  assert.equal(picks[0].reason,'Directed by Morgan');
  assert.equal(picks[2].reason,'With Lee');
  const noDislike=select(films,[],people,new Map([['seed',10]]));
  assert.ok(noDislike.find(p=>p.entry.key==='actor').score>picks[2].score);
  const similar=select(films,[{id:1,name:'Set',movies:['seed','genre']}],people,new Map(),'seed');
  assert.equal(similar[0].reason,'Set');
  assert.ok(!similar.some(p=>p.entry.key==='seed'));
});
