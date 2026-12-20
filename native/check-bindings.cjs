// Exercise the actual managed DComp targets without showing an HWND.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {native,fixtures,binary}=require('./smoke.cjs');
const dir=fs.mkdtempSync(path.resolve('out/bindings-'));
console.log(dir);
const models=fixtures(process.argv[2],'distinct').slice(0,2);
const args=['--sheet','--check-bindings','--capture',dir,'--seconds','.375','--steps','15',
  ...models.flatMap(atlas=>['--atlas',atlas])];
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const record={binary,sha:sha(binary),args};
const save=()=>fs.writeFileSync(path.join(dir,'check.json'),JSON.stringify(record,null,2));
save();
native(args);
const rows=fs.readFileSync(path.join(dir,'bindings.tsv'),'utf8').trim().split(/\r?\n/).slice(1).map(line=>line.split('\t').map(Number));
assert.equal(rows.length,8);
record.rows=rows;
const images=rows.map(([step])=>fs.readFileSync(path.join(dir,String(step),'0.display.bgra')));
assert(rows.every(r=>r[4]===1));
assert.deepEqual(rows.map(r=>r[3]),[1,1,2,3,3,4,5,5]);
const stats=images.map(image=>{
  let coverage=0,alpha=0;
  for(let i=3;i<image.length;i+=4) if(image[i]) {coverage++;alpha+=image[i];}
  return {coverage,alpha};
});
record.stats=stats;
save();
assert(stats.every(s=>s.coverage>0));
for(const pair of [[0,1],[3,4],[6,7]]) {
  const [a,b]=pair;
  assert(stats[a].alpha>stats[b].alpha);
  assert(rows[b][5]>rows[a][5],'Bound swap chain did not present again');
}
for(const [a,b] of [[0,3],[0,6],[1,4],[1,7]]) {
  const old=images[a],next=images[b];
  assert.equal(old.length,next.length);
  for(let i=0;i<old.length;i++)
    if(Math.abs(old[i]-next[i])>1) throw Error('Return image mismatch at channel '+i);
}
console.log('BINDINGS_OK',rows.map(r=>r[5]).join(','));
