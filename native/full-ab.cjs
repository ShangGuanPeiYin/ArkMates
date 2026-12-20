const fs=require('node:fs'),path=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const packaged=require('./package-test.cjs')();
const binary=packaged?.binary || require('./smoke.cjs').binary;
const [root,...cases]=process.argv.slice(2);
const dir=fs.mkdtempSync(path.resolve('out/full-ab-'));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',windowsHide:true}).trim();
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const suite=cases.length?cases:['1-idle-AB','4-move-BA','12-move-AB','1-travel-BA','1-travel-AB','12-move-BA','4-move-AB','1-idle-BA'];
const files=git('ls-files','--cached','--others','--exclude-standard','src','native').split(/\r?\n/).filter(f=>/\.(js|cjs|mjs|cpp|h|html)$/.test(f));
const config={suite,packaged,audio:process.env.ARK_TEST_AUDIO==='1',lanes:process.env.ARK_TEST_LANES||'auto',base:git('rev-parse','HEAD'),changes:git('status','--porcelain'),exe:sha(binary),
  files:Object.fromEntries(files.map(f=>[f,sha(f)])),electron:require('electron/package.json').version};
if(process.env.ARK_TEST_PDH==='1') {
  const probe=path.resolve('out/metrics/ArkProbe.exe');
  config.pdh=sha(probe);
  const monitor=require('node:child_process').spawn(probe,[String(process.pid),dir],{windowsHide:true,stdio:'ignore'});
  if(!monitor.pid) throw Error('Could not launch the PDH probe');
  // The probe waits on this runner's process handle and exits with it.
  monitor.unref();
}
const results=[];
function write(name,data){fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data,null,2));}
console.log(dir);
write('config',config);
for(const item of suite) {
  const [count,scenario,order]=item.split('-');
  assert(['AB','BA'].includes(order));
  let scene;
  for(const side of order) {
    const mode=side==='A'?'original':'native';
    const start=Date.now();
    const result=spawnSync(process.execPath,['native/integration.cjs',root,mode,count,scenario],
      {encoding:'utf8',windowsHide:true,timeout:120000});
    const run=result.stdout.split(/\r?\n/)[0];
    fs.writeFileSync(path.join(dir,item+'-'+mode+'.log'),result.stdout+'\n'+result.stderr);
    if(result.status!==0) throw Error(result.error||result.stdout+result.stderr);
    const data=JSON.parse(fs.readFileSync(path.join(run,'summary.json')));
    assert.equal(sha(binary),config.exe,'Executable changed while profiling');
    if(scene) assert.deepEqual(data.scene,scene);
    scene=data.scene;
    assert.equal(scene.reduce((n,s)=>n+s.models.length,0),Number(count));
    const entry={item,side,run,start,end:Date.now(),...data};
    results.push(entry);
    write('results',results);
    const fps=data.surfaces.map(s=>s.fps.toFixed(2)).join(',');
    console.log(item,side,path.basename(run),fps,data.cpuMSPerSceneFrame?.toFixed(2),
      data.corePercent.toFixed(2),data.privateMiB.p50.toFixed(2),data.workingSetMiB.p50.toFixed(2),
      data.surfaces[0].frameInterval.p99.toFixed(2),data.positionUpdates,data.drawCounts[0].completeFPS.toFixed(2),data.drawCounts[0].incomplete);
  }
}
