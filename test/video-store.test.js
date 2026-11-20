const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');

test('Video Store ships its transparent case, display font and local asset hooks',()=>{
  const png=fs.readFileSync(path.join(root,'web/themes/assets/blu-ray-case.png'));
  assert.deepEqual([...png.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal(png.readUInt32BE(16),1166);
  assert.equal(png.readUInt32BE(20),1500);
  assert.equal(png[25],6,'Case must retain its RGBA transparency');
  assert.ok(fs.statSync(path.join(root,'web/fonts/barlow-condensed-latin-800-normal.woff2')).size>1000);
  assert.match(fs.readFileSync(path.join(root,'web/fonts/Barlow-Condensed-LICENSE.txt'),'utf8'),/SIL OPEN FONT LICENSE/);
  const html=fs.readFileSync(path.join(root,'web/index.html'),'utf8');
  assert.match(html,/\/web\/themes\/video-store\.css/);
  assert.match(html,/\/web\/themes\/video-store\.js/);
  const source=fs.readFileSync(path.join(root,'web/themes/video-store.js'),'utf8');
  assert.match(source,/\/web\/themes\/assets\/blu-ray-case\.png/);
});

test('Video Store sleeve opening matches a complete standard poster',()=>{
  const css=fs.readFileSync(path.join(root,'web/themes/video-store.css'),'utf8');
  const [,width,height]=css.match(/--store-case-ratio:\s*(\d+)\/(\d+)/);
  const openingRatio=(Number(width)/Number(height))*(1-.0025-.0155)/(1-.084-.02);
  assert.ok(Math.abs(openingRatio-2/3)<.00001,'Sleeve must not need letterboxing or a stretched poster');
  assert.doesNotMatch(fs.readFileSync(path.join(root,'web/themes/video-store.js'),'utf8'),/store-case-wash/);
});
