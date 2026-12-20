const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync,spawnSync}=require('node:child_process');
const {fixtures,native,png,binary}=require('./smoke.cjs');
const [root,dpr='1',seconds='.375',action='0',frames='0',count='1',fps='165',order='AB',set='repeat',threads='0',steps='1']=process.argv.slice(2);
const cfg={root:path.resolve(root),models:fixtures(root,set),dpr:+dpr,seconds:+seconds,action:+action,
  frames:+frames,steps:+steps,count:+count,fps:+fps,order,set,threads:+threads,warmup:120,scale:.75,opacity:1};
if(!['distinct','repeat'].includes(set) || !['AB','BA'].includes(order) || ![1,1.25,1.5,2].includes(cfg.dpr) ||
    ![0,1,2].includes(cfg.action) || !(cfg.seconds>=0 && cfg.seconds<=3600) ||
    !Number.isInteger(cfg.count) || cfg.count<1 || cfg.count>12 ||
    !Number.isInteger(cfg.frames) || cfg.frames<0 || cfg.frames===1 ||
    !Number.isInteger(cfg.fps) || cfg.fps<1 || cfg.fps>240 ||
    !Number.isInteger(cfg.steps) || cfg.steps<1 || cfg.steps>10000 ||
    (cfg.frames && (cfg.seconds!==0 || cfg.steps!==1))) throw Error('Invalid A/B parameters');
const dir=path.resolve('out/ab',new Date().toISOString().replace(/[:.]/g,'-'));
console.log(dir);
fs.mkdirSync(dir,{recursive:true});
const save=(name,obj)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(obj,null,2));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',windowsHide:true});
cfg.base=git('rev-parse','5e1894c').trim();
cfg.native=git('rev-parse','HEAD').trim();
cfg.os=os.release();
cfg.cpu=os.cpus()[0].model;
cfg.dirty=git('status','--porcelain','--','native');
const sha=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
cfg.binarySHA256=sha(binary);
cfg.binary=binary;
cfg.inputs=Object.fromEntries(cfg.models.flatMap(f=>fs.readdirSync(path.dirname(f)).map(name=>{
  const file=path.join(path.dirname(f),name);
  return [file,fs.statSync(file).isFile()?sha(file):null];
})));
const shell=process.env.PATH.split(path.delimiter).map(p=>path.join(p,'pwsh.exe'))
  .find(p=>fs.existsSync(p)) || 'powershell.exe';
cfg.display=JSON.parse(execFileSync(shell,['-NoProfile','-Command',
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate | ConvertTo-Json -Compress'],
  {windowsHide:true,encoding:'utf8'}));
cfg.argv=process.argv.slice(2);
for(const file of ['src/main/assetCatalog.js','src/main/assetValidation.js','package-lock.json'])
  if(git('diff',cfg.base,'--',file)) throw Error('Baseline changed: '+file);
const src=name=>git('show',cfg.base+':src/renderer/'+name+'.js');
const scripts=['renderQuality','modelCache','petStage','petScene'].map(src);
const pet=src('pet');
scripts.push(pet.slice(pet.indexOf('  function resolveAnimations'),pet.indexOf('  let specialTrack')));
scripts.push(fs.readFileSync('native/replay.js','utf8'));
fs.writeFileSync(path.join(dir,'baseline.html'),'<meta charset="utf-8">'+
  '<script src="../../../node_modules/pixi.js/dist/pixi.min.js"></script>'+
  '<script src="../../../node_modules/pixi-spine/dist/pixi-spine.js"></script><body>'+
  scripts.map(s=>'<script>'+s+'</script>').join('\n'));
const args=['--dpr',dpr,'--seconds',seconds,'--action',action,'--fps',fps];
if(cfg.steps>1) args.push('--steps',steps);
if(+threads) args.push('--threads',threads);
if(cfg.frames) args.push('--bench',dir,'--frames',frames,'--warmup',String(cfg.warmup));
else args.push('--capture',dir);
for(let i=0;i<(cfg.frames?cfg.count:cfg.models.length);i++) args.push('--atlas',cfg.models[i%cfg.models.length]);
cfg.nativeArgs=args;
cfg.sequence=order;
if(cfg.frames && process.env.ARK_CONTROL) {
  cfg.control=path.resolve(process.env.ARK_CONTROL);
  cfg.controlSHA256=sha(cfg.control);
  cfg.sequence=order==='AB'?'CAB':'BAC';
}
save('config',cfg);
for (const mode of cfg.sequence) {
  const start=Date.now();
  if(mode==='A') {
    const result=spawnSync(require('electron'),['--user-data-dir='+path.join(dir,'profile'),'native/baseline.cjs'],
      {env:{...process.env,ARK_AB_DIR:dir},encoding:'utf8',windowsHide:true,timeout:180000+Math.ceil(2000*cfg.frames/cfg.fps)});
    fs.writeFileSync(path.join(dir,'electron.log'),result.stdout+'\n'+result.stderr);
    if (result.status!==0) throw Error(result.error||result.stderr+result.stdout);
  } else if(mode==='C') {
    const subdir=path.join(dir,'control');
    fs.mkdirSync(subdir);
    const text=native(args.map(v=>v===dir?subdir:v),cfg.control);
    fs.writeFileSync(path.join(dir,'control.log'),text);
    fs.copyFileSync(path.join(subdir,'native.json'),path.join(dir,'control.json'));
  } else {
    const text=native(args);
    fs.writeFileSync(path.join(dir,'native.log'),text);
  }
  cfg[mode]={start,end:Date.now()};
  save('config',cfg);
}
const baseline=JSON.parse(fs.readFileSync(path.join(dir,'baseline.json')));
const nativeDevice=fs.readFileSync(path.join(dir,'native.log'),'utf8').split(' MSAA=')[0];
if(!baseline.gpu.includes(nativeDevice) || baseline.msaa!==4) throw Error('GPU or MSAA mismatch');
if(cfg.frames) {
  const coverage=[...fs.readFileSync(path.join(dir,'native.log'),'utf8').matchAll(/target=(\d+) pixels=(\d+)/g)];
  if(coverage.length!==cfg.count || baseline.covered?.length!==cfg.count) throw Error('Missing coverage data');
  let control=[];
  if(cfg.control) {
    const log=fs.readFileSync(path.join(dir,'control.log'),'utf8');
    if(!log.startsWith(nativeDevice+' MSAA=4 ')) throw Error('Control GPU mismatch');
    control=[...log.matchAll(/target=(\d+) pixels=(\d+)/g)];
    if(control.length!==cfg.count || control.some(([,id,n],i)=>+id!==i || !Number(n)))
      throw Error('Missing control actor');
  }
  save('coverage',coverage.map(([_,id,n],i)=>{
    const a=baseline.covered[i];
    if(+id!==i || !a || !Number(n)) throw Error('Empty actor '+i);
    // Single petScene uses a cropped supersampled canvas. The native
    // target is already reduced to display pixels. Compare only multi-pet
    // composites here. Fixed-time readbacks use matched sizes separately.
    return {id:i,baseline:a,native:Number(n),control:cfg.control?Number(control[i][2]):undefined,
      baselineSpace:cfg.count===1?'supersampled crop':'physical cell',nativeSpace:'physical cell',
      difference:cfg.count===1?null:Number(n)-a};
  }));
  require('./stats.cjs')(dir,cfg);
}
else {
  const metrics=cfg.models.map((model,i)=>{
    const a=fs.readFileSync(path.join(dir,i+'.baseline.bgra')), b=fs.readFileSync(path.join(dir,i+'.bgra'));
    if(a.length!==b.length) throw Error('Dimensions differ');
    const diff=Buffer.alloc(a.length);
    let union=0, changed=0, missing=0,extra=0,sum=0,alpha=0;
    const histogram=Array(256).fill(0);
    for(let j=0;j<a.length;j+=4) {
      if(!a[j+3]&&!b[j+3]) continue;
      union++;
      if(!b[j+3]) missing++;
      if(!a[j+3]) extra++;
      let max=0;
      for(let k=0;k<4;k++){
        const delta=Math.abs(a[j+k]-b[j+k]);
        max=Math.max(delta,max);
        sum+=delta; histogram[delta]++;
        if(k===3) alpha+=delta;
      }
      if(max) changed++;
      diff[j+2]=Math.min(255,max*8);
      diff[j+3]=255;
    }
    if(!union||missing===union||extra===union) throw Error('Empty capture');
    const res=Math.min(4,2*cfg.dpr);
    for(const [name,data] of [['baseline',a],['native',b],['diff',diff]])
      png(path.join(dir,i+'.'+name+'.png'),360*res,420*res,data);
    for (const [name,data] of [['baseline',a],['native',b]]) {
      for(const bg of [32,240]) {
        const pixels=Buffer.from(data);
        for(let k=0;k<pixels.length;k+=4) {
          const value=Math.round(bg*(1-data[k+3]/255));
          for(let c=0;c<3;c++) pixels[k+c]=Math.min(255,data[k+c]+value);
          pixels[k+3]=255;
        }
        png(path.join(dir,i+'.'+name+'.'+bg+'.png'),360*res,420*res,pixels);
      }
    }
    return {model,union,changed,missing,extra,mae:sum/(4*union),alpha:alpha/union,
      max:histogram.findLastIndex(n=>n>0),histogram};
  });
  save('pixels',metrics);
  console.table(metrics.map(({model,histogram,...v})=>v));
}
