const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
// Accept a single native integration run or a directory containing an
// index of "label absoluteRunPath" entries, one per line.
const dir=path.resolve(process.argv[2]);
const single=fs.existsSync(path.join(dir,'integration.json'));
const entries=single?['native '+dir]:fs.readFileSync(path.join(dir,'results.txt'),'utf8').trim().split(/\r?\n/);
const mean=a=>a.length?a.reduce((sum,v)=>sum+v,0)/a.length:null;
const describe=values=>{
  const sorted=values.toSorted((a,b)=>a-b);
  const q=n=>sorted[Math.ceil(n*sorted.length)-1];
  return {mean:mean(values),p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
};
const output=[];
for(const row of entries) {
  const key=row.split(' ')[0],run=row.slice(key.length+1);

  const read=file=>JSON.parse(fs.readFileSync(path.join(run,file+'.json')));
  const {record,log}=read('integration'),{surfaces,windowsCPU,drawCounts,cpuMSPerSceneFrame,corePercent,privateMiB,workingSetMiB}=read('summary');
  const n=record.timing.length,p=record.phases,claimed=drawCounts[0].actors;
  assert(n>1 && claimed.length && claimed.every(a=>a===n));
  assert(record.timing.every(row=>row[9]===1),'One presentation group required');
  assert.equal(record.launches,1,'Renderer restarted');
  const pid=log.find(e=>e.step==='loaded').value.process;
  const processTime=windowsCPU.find(row=>row.pid===pid);
  assert(processTime,'Native PID missing');
  const metrics={key,run,n,cpuMSPerSceneFrame,corePercent,privateMiB:privateMiB.p50,workingSetMiB:workingSetMiB.p50,
    fps:drawCounts[0].completeFPS,interval:surfaces[0].frameInterval,late:surfaces[0].over1_5Periods,
    nativeMS:(processTime.system+processTime.user)/n};
  if(p) {
    assert.equal(p.frames.length,n);
    assert(p.frames.every(f=>f.length===10 && f.slice(4).every(v=>v>=0)),'Invalid thread cycle counters');
    assert(p.cpuMS>=0 && p.threads.length && p.threads.every(v=>v>=0),'Invalid thread CPU counters');
    const samples=p.frames.filter(v=>v[3]>=0).map(v=>v[3]);
    const phases=['animation','upload','paint','present','commit','notify'];
    const cycles=Object.fromEntries(phases.map((name,i)=>[name,describe(p.frames.map(v=>v[4+i]/1e6))]));
    const worst=record.timing.slice(1).map((r,i)=>({gap:r[0]-record.timing[i][0],ms:record.timing[i].slice(0,10),cycles:p.frames[i].slice(4)}))
      .sort((a,b)=>b.gap-a.gap).slice(0,6);
    Object.assign(metrics,{threads:p.threads.map(v=>v/n),other:(p.cpuMS-p.threads.reduce((x,y)=>x+y,0))/n,
      pixels:mean(p.frames.map(v=>v[0])),bounds:mean(p.frames.map(v=>v[1])),clipped:mean(p.frames.map(v=>v[2])),
      cycleM:cycles,worst,gpu:samples.length?describe(samples):null,validGPU:samples.length});
  }
  output.push(metrics);
}
fs.writeFileSync(path.join(dir,'phase-summary.json'),JSON.stringify(output,null,2));
const fmt=v=>typeof v==='number'?v.toFixed(3):'-';
for(const m of output) {
  console.log(m.key,'fps p99 total native private ws',...[m.fps,m.interval.p99,m.cpuMSPerSceneFrame,m.nativeMS,m.privateMiB,m.workingSetMiB].map(fmt));
  if(m.threads) console.log('  threads',m.threads.map(fmt).join('+'),'other',fmt(m.other),'cycles',Object.values(m.cycleM).map(x=>fmt(x.mean)).join('/'),
    'area',Math.round(m.pixels),Math.round(m.bounds),m.clipped,'gpu',m.validGPU,fmt(m.gpu?.p50));
}
