const path = require('node:path');
const fs = require('node:fs');
require('esbuild').buildSync({
  entryPoints: [path.join(__dirname, '../web/themes/midnight/scene.js')],
  outfile: path.join(__dirname, '../web/themes/midnight/drive-in.bundle.js'),
  bundle: true, minify: true, format: 'esm', target: ['es2022'], legalComments: 'eof',
});
fs.copyFileSync(path.join(__dirname,'../node_modules/three/LICENSE'),path.join(__dirname,'../web/themes/midnight/THREE-LICENSE.txt'));
console.log('Built local Midnight renderer (no CDN or production build step).');
