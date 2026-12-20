// Compare the managed flip queue before DComp with the existing individual
// D3D targets. This measures cell isolation and crop accuracy, not the desktop.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {binary,native,fixtures}=require('./smoke.cjs');
const [root,control=binary,option]=process.argv.slice(2);
const stress=option==='--stress';
assert(!option || stress,'Expected --stress');
const models=fixtures(root,'distinct');
const dir=fs.mkdtempSync(path.resolve('out/sheet-check-'));
console.log(dir);
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const data={binary,control,currentHash:hash(binary),controlHash:hash(control),models,stress,sets:[]};
// Additional runs compare two generations of the grouped renderer. Large
// scales cover the cell edges. Include resolutions off the quarter-DIP grid.
const cases=stress ? [[1,2,2.5,.25],[1.125,0,-.5,.5],[1.5,1,-1.6,.8],[1.75,2,.35,.4],[2.5,0,-1.1,.75]]
  : [[1,0,.75],[1.25,1,-.75],[1.5,2,.75],[2,0,.75]];
for(const [dpi,action,scale,opacity=1] of cases) {
  const args=['--dpr',String(dpi),'--action',String(action),'--opacity',String(opacity),'--seconds','.375','--steps','15',
    '--scale',String(scale),...models.flatMap(file=>['--atlas',file])];
  const old=path.join(dir,dpi+(stress?'-control':'-individual')),group=path.join(dir,dpi+'-sheet');
  const log=native(['--capture',old,...(stress?['--sheet']:[]),...args],control);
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
  data.sets.push({dpi,action,scale,opacity,args,log,images});
  fs.writeFileSync(path.join(dir,'diff.json'),JSON.stringify(data,null,2));
  console.log(dpi,images.map(i=>i.max+'/'+i.different).join(' '));
}
assert(data.sets.every(set=>set.images.every(i=>i.coverage>0 && i.max<=1)),
  'Empty image or difference above one channel step');
