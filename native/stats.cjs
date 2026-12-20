const fs=require('node:fs');
const path=require('node:path');
function stats(dir,cfg) {
  function describe(data) {
    const a=data.filter(Number.isFinite).sort((a,b)=>a-b);
    const q=p=>a[Math.ceil(p*a.length)-1]??null;
    return {n:a.length,p50:q(.5),p95:q(.95),p99:q(.99),max:q(1)};
  }
  const result={};
  const modes=[['A','baseline'],['B','native']];
  if(cfg.control) modes.push(['C','control']);
  for(const [mode,name] of modes) {
    const raw=JSON.parse(fs.readFileSync(path.join(dir,name+'.json')));
    const frames=raw.frames.slice(cfg.warmup);
    if (frames.length!==cfg.frames) throw Error('Missing frames');
    const intervals=frames.slice(1).map((f,i)=>f.start-frames[i].start);
    const start=raw.metrics.findIndex(s=>s.phase==='start');
    const end=raw.metrics.findIndex(s=>s.phase==='end');
    const samples=start>=0 && end>start ? raw.metrics.slice(start,end+1) : raw.metrics;
    const sum=(s,fn)=>s.processes.reduce((n,p)=>n+fn(p),0);
    const cpu=s=>sum(s,p=>p.cpu.cumulativeCPUUsage);
    const seconds=(samples.at(-1).time-samples[0].time)/1000;
    const actualFPS=1000*(frames.length-1)/(frames.at(-1).start-frames[0].start);
    const cpuMS=(cpu(samples.at(-1))-cpu(samples[0]))*1000;
    result[name]={cpuMSPerFrame:cpuMS/frames.length,actualFPS,relativeToTarget:actualFPS/cfg.fps,startToFirstSubmitMS:raw.first-cfg[mode].start,
      submitMS:describe(frames.map(f=>f.submit)),gpuMS:describe(frames.map(f=>f.gpu)),
      intervalMS:describe(intervals),over1_5Periods:intervals.filter(t=>t>1500/cfg.fps).length,
      cpuCorePercent:seconds>0?cpuMS/(10*seconds):null,
      privateMiB:describe(samples.map(s=>sum(s,p=>p.memory.privateBytes)/1024)),
      workingSetMiB:describe(samples.map(s=>sum(s,p=>p.memory.workingSetSize)/1024)),
      localMiB:describe(samples.map(s=>s.localBytes/1048576)),
      nonLocalMiB:describe(samples.map(s=>s.nonLocalBytes/1048576))};
  }
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(result,null,2));
  console.log(result);
}
module.exports=stats;
if(require.main===module) stats(process.argv[2],JSON.parse(fs.readFileSync(path.join(process.argv[2],'config.json'))));
