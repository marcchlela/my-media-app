const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { groups, projectQuad } = require('../web/themes/midnight-data');

const entries = Array.from({length:20}, (_,index) => ({id:`movie:${index}`,title:`Film ${index}`,added:index}));
test('drive-in groups are bounded, deduplicated and preserve real viewing order', () => {
  const result=groups(entries,[entries[2],entries[5],entries[7],entries[8]]);
  assert.equal(result[0].id,'continue');
  assert.deepEqual(result[0].entries,[entries[2],entries[5],entries[7]]);
  assert.deepEqual(result[1].entries,[entries[19],entries[18],entries[17]]);
  const ids=result.flatMap((group)=>group.entries.map((entry)=>entry.id));
  assert.equal(ids.length,9);
  assert.equal(new Set(ids).size,9);
  const repeated=groups(entries,[entries[2],entries[2],entries[5]]).flatMap((group)=>group.entries.map((entry)=>entry.id));
  assert.equal(repeated.length,new Set(repeated).size);
  assert.notDeepEqual(groups(entries,[],0).at(-1).entries,groups(entries,[],1).at(-1).entries);
});
test('empty, filtered, tiny and guest lots do not invent progress or duplicate titles', () => {
  assert.deepEqual(groups([],entries),[]);
  const tiny=groups(entries.slice(0,2),[]);
  assert.equal(tiny.some((group)=>group.id==='continue'),false);
  assert.equal(tiny.flatMap((group)=>group.entries).length,2);
  const filtered=groups(entries.slice(10),[entries[1],entries[12]]);
  assert.deepEqual(filtered[0].entries,[entries[12]]);
});
test('video-plane projection maps all four corners exactly, including perspective', () => {
  for (const points of [
    [{x:100,y:80},{x:900,y:80},{x:900,y:530},{x:100,y:530}],
    [{x:120,y:50},{x:890,y:92},{x:940,y:560},{x:80,y:510}],
  ]) {
    const matrix=projectQuad(points).slice(9,-1).split(',').map(Number);
    [[0,0],[960,0],[960,540],[0,540]].forEach(([x,y],index)=>{
      const w=matrix[3]*x+matrix[7]*y+matrix[15];
      assert.ok(Math.abs((matrix[0]*x+matrix[4]*y+matrix[12])/w-points[index].x)<1e-6);
      assert.ok(Math.abs((matrix[1]*x+matrix[5]*y+matrix[13])/w-points[index].y)<1e-6);
    });
  }
  assert.equal(projectQuad(Array(4).fill({x:0,y:0})),null);
});
test('production scene has nine distinct bays, cockpit and the named projection surface', () => {
  const glb=fs.readFileSync(path.join(__dirname,'../web/themes/assets/drive-in.glb'));
  assert.equal(glb.toString('ascii',0,4),'glTF');
  const size=glb.readUInt32LE(12);
  const json=JSON.parse(glb.toString('utf8',20,20+size));
  const names=new Set(json.nodes.map((node)=>node.name));
  for (let i=0;i<9;i+=1) assert.ok(names.has(`Bay_${i}`));
  assert.ok(names.has('Cockpit'));
  assert.ok(names.has('ProjectionSurface'));
  assert.ok(glb.length<5*1024*1024,'Scene should remain below the 5 MB asset budget');
  assert.ok(fs.statSync(path.join(__dirname,'../web/themes/midnight/drive-in.bundle.js')).size<1024*1024);
  assert.match(fs.readFileSync(path.join(__dirname,'../web/themes/midnight/THREE-LICENSE.txt'),'utf8'),/Permission is hereby granted/);
});
