// Isolated local Electron renderer harness. Never run src/main/index.js.
const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.ARK_AB_DIR;
const cfg = JSON.parse(fs.readFileSync(path.join(dir,'config.json')));
const { AssetCatalog, rewriteAtlasTextureUrls, detectSkeletonFormat } = require('../src/main/assetCatalog');
app.setPath('userData',path.join(dir,'profile'));
app.setPath('sessionData',path.join(dir,'profile'));
app.setPath('crashDumps',path.join(dir,'crash'));
app.commandLine.appendSwitch('force-device-scale-factor',String(cfg.dpr));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
protocol.registerSchemesAsPrivileged([{scheme:'arkpet', privileges:{
  standard:true,secure:true,supportFetchAPI:true,corsEnabled:true
}}]);
function fail(e) { console.error(e.stack||e); app.exit(1); }
process.on('unhandledRejection',fail);
app.whenReady().then(async()=>{
  // Parse the original metadata without rescanning all unrelated models.
  const library=path.join(dir,'library');
  fs.mkdirSync(library);
  const meta=JSON.parse(fs.readFileSync(path.join(cfg.root,'models_data.json'),'utf8').replace(/^\uFEFF/,''));
  fs.writeFileSync(path.join(library,'models_data.json'),JSON.stringify({...meta,data:{}}));
  const catalog=new AssetCatalog(library);
  catalog.load();
  const files=new Map();
  const urls=cfg.models.map((file,i)=>{
    const stem=file.slice(0,-6);
    const data=[stem+'.skel',stem+'.json',stem].find(f=>fs.existsSync(f));
    const key='arkpet://models/'+i+'/model.';
    const url=key+detectSkeletonFormat(data);
    files.set(url,()=>fs.readFileSync(data));
    files.set(key+'atlas',()=>rewriteAtlasTextureUrls(fs.readFileSync(file,'utf8'),catalog.defaultPma));
    for (const name of fs.readdirSync(path.dirname(file))) {
      if (/\.png$/i.test(name)) files.set('arkpet://models/'+i+'/'+encodeURIComponent(name),
        ()=>fs.readFileSync(path.join(path.dirname(file),name)));
    }
    return url;
  });
  protocol.handle('arkpet', req=>{
    const read=files.get(req.url);
    if (!read) {console.error('Missing',req.url);return new Response('',{status:404});}
    return new Response(read(),{headers:{'access-control-allow-origin':'*','content-type':
      req.url.endsWith('.png')?'image/png':'application/octet-stream'}});
  });
  setTimeout(()=>fail('Baseline timed out'),120000+cfg.frames*2000/cfg.fps).unref();
  const win=new BrowserWindow({show:false,focusable:false,transparent:true,frame:false,
    width:Math.min(cfg.count,6)*360,height:Math.ceil(cfg.count/6)*420,enableLargerThanScreen:true,webPreferences:{backgroundThrottling:false,
    sandbox:true,contextIsolation:true,preload:path.join(__dirname,'preload.cjs')}});
  win.webContents.on('render-process-gone',(_,details)=>fail(JSON.stringify(details)));
  win.webContents.on('console-message',e=>{ if(e.level==='error') console.error(e.message); });
  ipcMain.handle('configuration',()=>({...cfg,urls,pma:catalog.defaultPma}));
  ipcMain.handle('save',(_,index,bytes)=>{
    if (!Number.isInteger(index)||index<0||index>=urls.length) throw Error('Invalid capture');
    fs.writeFileSync(path.join(dir,index+'.baseline.bgra'),Buffer.from(bytes));
  });
  if(cfg.frames) {
    const {Worker}=require('node:worker_threads');
    const ticker=new Worker(path.join(__dirname,'ticker.cjs'),{workerData:cfg.fps});
    ticker.on('error',fail);
    ipcMain.handle('next',()=>new Promise(resolve=>{
      ticker.once('message',resolve);
      ticker.postMessage(1);
    }));
    ipcMain.once('finish',()=>ticker.postMessage('stop'));
  }
  const metrics=[];
  function sample(phase='periodic') {metrics.push({time:Date.now(),phase,processes:app.getAppMetrics()});}
  ipcMain.on('sample',(_,phase)=>sample(phase));
  ipcMain.on('first',()=>{sample();setInterval(sample,500).unref();});
  ipcMain.on('finish',(_,result)=>{
    if (result.error) return fail(result.error);
    sample();
    fs.writeFileSync(path.join(dir,'baseline.json'),JSON.stringify({...result,metrics},null,2));
    app.exit(0);
  });
  await win.loadFile(path.join(dir,'baseline.html'));
}).catch(fail);
