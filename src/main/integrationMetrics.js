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
  let audio;
  if(process.env.ARK_TEST_AUDIO==='1') {
    // Use a real local reminder and the player's built-in Web Audio chime.
    // Never issue click/voice/preset requests. The launcher mutes Chromium.
    assert(app.commandLine.hasSwitch('mute-audio'));
    const cfg=manager.store.getAll(manager.active.id);
    assert.equal(cfg.audio.alerts.defaultSound,'default');
    assert.equal(cfg.soundEnabled,true);
    assert.equal(cfg.arkPetsRoot,path.join(dir,'ark-models'));
    await run(`(() => {
      const start=OscillatorNode.prototype.start;
      window.__arkChimes=[];
      OscillatorNode.prototype.start=function(...args) {
        window.__arkChimes.push(this.context);
        return start.apply(this,args);
      };
    })()`);
    for(const pet of manager.instances.values())
      pet.send('reminder:trigger',{title:'本地声音回归',detail:'内置提示音'});
    await delay(3500);
    audio=await run('window.__arkChimes.map(c=>c.state)');
    assert.equal(audio.flat().length,manager.instances.size*2);
    assert(audio.flat().every(state=>state==='running'));
  }
  const travel=process.env.ARK_TEST_CASE==='travel';
  const moving=travel || process.env.ARK_TEST_CASE==='move';
  if(moving) for(const pet of manager.instances.values())
    pet.send('walk:state',{moving:true,facing:1,animTimeScale:1});
  const scene=await run('({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,models:[...document.querySelectorAll("[data-pet]")].map(el=>el.dataset.operator)})');
  const actors=()=>engine&&[...engine.rows.values()].map(r=>({id:r.id,operator:r.operator,pose:r.last}));
  const samples=[];
  const counters=process.platform==='win32' ? require('./integrationCPU') : null;
  const sample=()=>{
    const processes=app.getAppMetrics();
    const ids=processes.map(p=>p.pid);
    if(engine) ids.push(engine.pid);
    samples.push({time:Date.now(),processes,windows:counters && ids.map(counters.readCPU)});
  };
  // Chromium can return a different CPU clock on the first call.
  app.getAppMetrics();
  await delay(2200);
  const positions=[];
  const first=actors();
  if(travel) {
    for(const pet of manager.instances.values()) pet.pause('drag',true);
  }
  const ticks=await run('window.__arkTestTicks');
  if(engine) engine.sample('begin');
  else await run('window.__arkFrameTimes=[]');
  sample();
  let step=0;
  const timer=travel && setInterval(()=>{
    const dx=step%40<20?2:-2;
    const dy=step%20<10?1:-1;
    for(const pet of manager.instances.values()) pet.move(dx,dy);
    positions.push({time:Date.now(),step:step++,x:manager.active.position().actorX,
      y:manager.active.coordinates().y,native:engine?.rows.get(manager.active.id)?.last});
  },32);
  for(let i=0;i<12;i++) {
    await delay(500);
    assert(windows.every(win=>!win.isVisible()));
    sample();
    if(engine) engine.sample(i===11?'end':'sample');
  }
  clearInterval(timer);
  if(travel) {
    for(const pet of manager.instances.values()) pet.save();
    assert(new Set(positions.map(p=>p.x)).size>5 && new Set(positions.map(p=>p.y)).size>5);
    if(engine) assert(new Set(positions.map(p=>p.native?.x)).size>5 && new Set(positions.map(p=>p.native?.y)).size>5);
  }
  const last=actors();
  const callbacks=(await run('window.__arkTestTicks')).map((v,i)=>v-ticks[i]);
  let timing;
  if(engine) {
    for(let i=0;i<100&&!engine.record.timing;i++) await delay(20);
    timing=[engine.record.timing||[]];
    assert.equal(engine.record.metrics.length,samples.length);
    assert(first.every((r,i)=>last[i].pose.frames>r.pose.frames && last[i].pose.seen));
  } else timing=await run('(() => {const t=window.__arkFrameTimes; delete window.__arkFrameTimes; return t;})()');
  const raw={audio,scene,first,last,samples,timing,callbacks,positions,native:engine?.record.metrics};
  fs.writeFileSync(path.join(dir,'frames.json'),JSON.stringify(raw));
  const all=samples.map((s,i)=>[...s.processes,...(raw.native?.[i].processes||[])]);
  const totals=fn=>all.map(processes=>processes.reduce((n,p)=>n+fn(p),0));
  const cpu=totals(p=>p.cpu.cumulativeCPUUsage);
  const appCpuMs=(cpu.at(-1)-cpu[0])*1000;
  const windowsCPU=counters && counters.deltas(samples,all);
  const cpuMs=windowsCPU ? windowsCPU.reduce((a,p)=>a+p.system+p.user,0) : appCpuMs;
  const total=samples.at(-1).time-samples[0].time;
  const drawCounts=timing.map((times,i)=>{
    const count=engine?first.length:scene[i].models.length;
    const mask=(1<<count)-1;
    const actors=Array.from({length:count},(_,id)=>times.filter(t=>t[2]&(1<<id)).length);
    const complete=times.filter(t=>t[2]===mask);
    const duration=times.at(-1)[0]-times[0][0];
    return {actors,complete:complete.length,incomplete:times.length-complete.length,
      minActorFPS:1000*(Math.min(...actors)-1)/duration,completeFPS:1000*(complete.length-1)/duration};
  });
  const phaseNames=['animation','compose','present','region','position','pipe','presents'];
  const phases=engine && Object.fromEntries(phaseNames.map((name,i)=>[name,describe(timing[0].map(t=>t[3+i]))]));
  if(engine) {
    phases.draw=describe(timing[0].map(t=>t.slice(10).reduce((sum,d)=>sum+d,0)));
    phases.actorDraw=first.map((_,i)=>describe(timing[0].map(t=>t[10+i])));
  }
  const data={drawCounts,phases,audio,windowsCPU,appCpuMs,cpuClock:windowsCPU?'GetProcessTimes':'application',
    processes:all.map(p=>p.length),callbacks,scene,positionUpdates:positions.length,elapsedMS:total,cpuMs,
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
  assert(drawCounts.every(s=>s.actors.every(count=>count>1)),'Some actors were never drawn');
  assert(timing.every(frames=>frames.length>=2),'Insufficient renderer callbacks');
  return data;
};
