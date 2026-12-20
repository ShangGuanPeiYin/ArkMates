const fs = require('node:fs');
const esbuild = require('esbuild');
const build=esbuild.buildSync({
  metafile:true, minifyWhitespace:true, minifyIdentifiers:true,
  entryPoints: ['native/pose.mjs'], outfile: 'out/pose.js', bundle: true,
  format: 'iife', globalName: 'pose', target: 'es2016', charset: 'ascii',
  banner: { js: `
    var window = this, self = this, globalThis = this;
    var navigator = { userAgent: 'Windows', platform: 'Win32' };
    var console = { log() {}, warn() {}, error() {}, info() {}, debug() {} };
    var document = { createElement() { return { getContext() { return null; } }; } };
  ` },
});
fs.writeFileSync('out/native-inputs.json', JSON.stringify(Object.values(build.metafile.outputs)[0]));
for (const file of ['pixi-spine/SPINE-LICENSE', 'pixi.js/LICENSE']) {
  fs.copyFileSync('node_modules/' + file, 'out/'+(process.env.ARK_TRIAL||'native')+'/' + file.split('/')[1]);
}
