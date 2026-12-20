const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {binary,fixtures}=require('./smoke.cjs');
const exe=process.argv[3]||binary;
const root=process.argv[2];
function run(...args) {
  const r=spawnSync(exe,args,{windowsHide:true,encoding:'utf8',timeout:60000});
  if(r.error) throw r.error;
  return r;
}
const amiya=fixtures(root)[0];
const located=run('--locate');
if(located.status===0) assert.equal(path.resolve(located.stdout.trim()),path.resolve(amiya));
else assert.equal(located.status,2);
const ok=run('--check-startup','--atlas',amiya);
assert.equal(ok.status,0,ok.stderr);
assert.match(ok.stdout,/exit checks passed/);
for(const [file,expected] of [
  [path.join(root,'models_enemies/1011_wizard/enemy_1011_wizard.atlas'),/持续透明/],
  [path.join('out','missing-fixture','broken.atlas'),/无法打开实验场景/],
]) {
  const r=run('--check-startup','--atlas',file);
  assert.equal(r.status,1,r.stderr);
  assert.match(r.stderr,expected);
}
console.log('PASS: hidden startup, simulated tray exit, invisible model, missing file. Auto-detected:',located.stdout.trim());
