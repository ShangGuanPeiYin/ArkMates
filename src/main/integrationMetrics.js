// All Electron process types plus the native renderer. Never compare an
// isolated EXE against an application running its business controllers.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const describe=series=>{
  const a=series.slice().sort((a,b)=>a-b);
  const q=p=>a[Math.ceil(p*a.length)-1];
  return {p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
};
module.exports=async ({app,manager,engine})=>{
  const dir=app.getPath('userData');
  const windows=[...new Set([...manager.instances.values()].map(p=>p.petWindow))];
  const run=code=>Promise.all(windows.map(win=>win.webContents.executeJavaScript(code)));
  const moving=process.env.ARK_TEST_CASE==='move';
  if(moving) for(const pet of manager.instances.values())
    pet.send('walk:state',{moving:true,facing:1,animTimeScale:1});
  const scene=await run('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,models:[...document.querySelectorAll("[data-pet]")].map(el=>el.dataset.operator)})');
  const actors=()=>engine&&[...engine.rows.values()].map(r=>({id:r.id,operator:r.operator,pose:r.last}));
  const samples=[];
  const sample=()=>samples.push({time:Date.now(),processes:app.getAppMetrics()});
  await delay(2200);
  const first=actors();
  if(engine) engine.sample('begin');
  else await run('window.__arkFrameTimes=[]');
  sample();
  for(let i=0;i<12;i++) {
    await delay(500);
    assert(windows.every(win=>!win.isVisible()));
    sample();
    if(engine) engine.sample(i===11?'end':'sample');
  }
  const last=actors();
  let timing;
  if(engine) {
    for(let i=0;i<100&&!engine.record.timing;i++) await delay(20);
    timing=[engine.record.timing||[]];
    assert.equal(engine.record.metrics.length,samples.length);
    assert(first.every((r,i)=>last[i].pose.frames>r.pose.frames && last[i].pose.seen));
  } else timing=await run('(() => {const t=window.__arkFrameTimes; delete window.__arkFrameTimes; return t;})()');
  const raw={scene,first,last,samples,timing,native:engine?.record.metrics};
  fs.writeFileSync(path.join(dir,'frames.json'),JSON.stringify(raw));
  const all=samples.map((s,i)=>[...s.processes,...(raw.native?.[i].processes||[])]);
  const totals=fn=>all.map(processes=>processes.reduce((n,p)=>n+fn(p),0));
  const cpu=totals(p=>p.cpu.cumulativeCPUUsage);
  const cpuMs=(cpu.at(-1)-cpu[0])*1000;
  const total=samples.at(-1).time-samples[0].time;
  const data={
    processes:all.map(p=>p.length),scene,elapsedMS:total,cpuMs,
    corePercent:cpuMs*100/total,
    privateMiB:describe(totals(p=>p.memory.privateBytes/1024)),
    workingSetMiB:describe(totals(p=>p.memory.workingSetSize/1024)),
    surfaces:timing.map(times=>{
      const intervals=times.slice(1).map((t,i)=>t[0]-times[i][0]);
      return {frames:times.length,fps:times.length>1?1000*(times.length-1)/(times.at(-1)[0]-times[0][0]):0,
        frameInterval:describe(intervals),submit:describe(times.map(t=>t[1])),
        over1_5Periods:intervals.filter(t=>t>1500/165).length};
    }),
    cpuMSPerSceneFrame:timing.length===1 && timing[0].length ? cpuMs/timing[0].length:null,
    gpuTime:null,
  };
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(data,null,2));
  assert(timing.every(frames=>frames.length>=2),'Insufficient renderer callbacks');
  return data;
};
