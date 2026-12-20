// Instrumented runs are single-thread diagnostics. Avoid mixing their
// per-mesh clock reads into the normal multi-actor comparison.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {native,binary,fixtures}=require('./smoke.cjs');
const [root,exe=binary]=process.argv.slice(2);
const dir=fs.mkdtempSync(path.resolve('out/profile-'));
const args=['--bench',dir,'--profile','--fps','165','--warmup','180','--frames','400','--action','2',
  ...fixtures(root,'distinct').flatMap(model=>['--atlas',model])];
const sha=createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
console.log(dir);
fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({exe,sha,args},null,2));
const log=native(args,exe);
fs.writeFileSync(path.join(dir,'native.log'),log);
console.log(log);
