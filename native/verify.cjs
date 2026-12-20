// Compare two independently loaded actors per model. Keep packet digests and
// the first mismatch for diagnosis. The pass criterion is equality of bits.
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {binary,fixtures}=require('./smoke.cjs');
const [root,list,prior]=process.argv.slice(2);
const dir=fs.mkdtempSync(path.resolve('out/verify-poses-'));
console.log(dir);
const lines=f=>fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean);
const models=list?lines(list):fixtures(root,'distinct');
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const save=(key,obj)=>fs.writeFileSync(path.join(dir,key+'.json'),JSON.stringify(obj,null,2));
const mode=list?'--verify-poses':'--stress-poses';
save('config',{binary,sha:sha(binary),mode,list,listSHA:list&&sha(list),prior,priorSHA:prior&&sha(prior)});
function run(chunk,i) {
  const base=path.join(dir,String(i));
  fs.writeFileSync(base+'.txt',chunk.join('\n'));
  return new Promise((resolve,reject)=>{
    const fd=fs.openSync(base+'.tsv','wx');
    const child=spawn(binary,[mode,'--list',base+'.txt'],{windowsHide:true,stdio:['ignore',fd,'pipe']});
    fs.closeSync(fd);
    let log='';
    child.stderr.on('data',data=>log+=data);
    child.on('error',reject);
    child.on('close',status=>{
      fs.writeFileSync(base+'.log',log);
      console.log(i,status,log.trim());
      resolve({status,rows:lines(base+'.tsv')});
    });
  });
}
async function verify() {
  assert(models.length);
  const chunks=[],size=Math.ceil(models.length/(list?4:1));
  for(let i=0;i<models.length;i+=size) chunks.push(models.slice(i,i+size));
  const results=[];
  if(process.env.ARK_TEST_SERIAL==='1') {
    for(let i=0;i<chunks.length;i++) results.push(await run(chunks[i],i));
  } else results.push(...await Promise.all(chunks.map(run)));
  const content=results.flatMap(({rows})=>rows.slice(1));
  fs.writeFileSync(path.join(dir,'poses.tsv'),[results[0].rows[0],...content,''].join('\n'));
  const rows=content.map(line=>line.split('\t'));
  const sum=k=>rows.reduce((n,row)=>n+Number(row[k]),0);
  const errors=rows.filter(r=>!['OK','EMPTY'].includes(r[1]) || r[9]!==r[10] ||
    Number(r[11])!==0 || Number(r[12])!==0 || Number(r[3])!==(list?9:576));
  const summary={models:rows.length,frames:sum(3),values:sum(8),different:sum(11),
    maximum:Math.max(...rows.map(r=>Number(r[12]))),empty:rows.filter(r=>r[1]==='EMPTY').length,
    errors:errors.length,sha:sha(path.join(dir,'poses.tsv'))};
  save('summary',summary);
  console.log(summary);
  if(errors.length) console.error(errors.slice(0,5));
  assert(results.every(r=>[0,2].includes(r.status)));
  assert.equal(errors.length,0);
  assert.equal(rows.length,models.length);
  const before=prior&&lines(prior).slice(1);
  if(before) assert.equal(before.length,models.length);
  for(const [i,row] of rows.entries()) {
    assert.equal(row[0],models[i]);
    if(before) {
      const previous=before[i].split('\t');
      assert.equal(row.slice(0,8).join('\t'),previous.slice(0,8).join('\t'));
      if(previous.length>=11) assert.equal(row[9],previous[9],'Geometry digest changed for '+row[0]);
    }
  }
  if(before) console.log('Every previous count and available geometry digest matched.');
}
verify().catch(error=>{console.error(error);process.exitCode=1;});
