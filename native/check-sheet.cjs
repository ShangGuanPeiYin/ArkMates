// Compare the managed flip queue before DComp with the existing individual
// D3D targets. This measures cell isolation and crop accuracy, not the desktop.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {binary,native,fixtures}=require('./smoke.cjs');
const [root,control=binary]=process.argv.slice(2);
const models=fixtures(root,'distinct');
const dir=fs.mkdtempSync(path.resolve('out/sheet-check-'));
console.log(dir);
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const data={binary,control,currentHash:hash(binary),controlHash:hash(control),models,sets:[]};
for(const [dpi,action,scale] of [[1,0,.75],[1.25,1,-.75],[1.5,2,.75],[2,0,.75]]) {
  const args=['--dpr',String(dpi),'--action',String(action),'--seconds','.375','--steps','15',
    '--scale',String(scale),...models.flatMap(file=>['--atlas',file])];
  const old=path.join(dir,dpi+'-individual'),group=path.join(dir,dpi+'-sheet');
  const log=native(['--capture',old,...args],control);
  native(['--capture',group,'--sheet',...args]);
  const images=models.map((file,i)=>{
    const read=folder=>fs.readFileSync(path.join(folder,i+'.display.bgra'));
    const a=read(old),b=read(group);
    assert.equal(a.length,Math.round(360*dpi)*Math.round(420*dpi)*4);
    assert.equal(a.length,b.length);
    const histogram=Array(256).fill(0);
    let coverage=0,oldOnly=0,newOnly=0,max=0;
    for(let j=0;j<a.length;j++) {
      const d=Math.abs(a[j]-b[j]);
      histogram[d]++; max=Math.max(max,d);
      if(j%4===3) {
        if(a[j]||b[j]) coverage++;
        if(a[j]&&!b[j]) oldOnly++;
        if(!a[j]&&b[j]) newOnly++;
      }
    }
    return {file,coverage,oldOnly,newOnly,max,different:a.length-histogram[0],histogram};
  });
  data.sets.push({dpi,action,scale,args,log,images});
  fs.writeFileSync(path.join(dir,'diff.json'),JSON.stringify(data,null,2));
  console.log(dpi,images.map(i=>i.max+'/'+i.different).join(' '));
}
assert(data.sets.every(set=>set.images.every(i=>i.coverage>0 && i.max<=1)),
  'Empty image or difference above one channel step');
