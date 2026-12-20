// Explicit opt-in only, no desktop input. Actors, IPC and business controllers
// are the ones initialized by index.js. Read the page and the D3D replies.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

module.exports=async function run({app,manager,nativeEngine:engine,configStore,BrowserWindow,startPomodoro,stopPomodoro,chatWindow,openSettingsWindow,menu}) {
  const dir=app.getPath('userData');
  assert.equal(dir,path.resolve(process.env.ARK_TEST_PROFILE));
  const log=[];
  const save=(step,value)=>{
    // Freeze the evidence before later placements and unloads mutate it.
    log.push({step,time:Date.now(),value:structuredClone(value)});
    fs.writeFileSync(path.join(dir,'progress.json'),JSON.stringify(log,null,2));
    console.log(step,JSON.stringify(value).slice(0,300));
  };
  if (app.isPackaged) {
    const paths=Object.fromEntries(['userData','sessionData','crashDumps'].map(key=>[key,app.getPath(key)]));
    for(const value of Object.values(paths)) assert.equal(value,dir);
    assert.equal(app.getName(),'ArkMates Native Experimental');
    assert.equal(app.hasSingleInstanceLock(),true);
    assert.equal(!!engine,!process.argv.includes('--integration-reference'));
    assert.equal(path.resolve(process.execPath),path.resolve(process.env.ARK_TEST_PACKAGE));
    save('package',{exe:process.execPath,name:app.getName(),version:app.getVersion(),
      resources:process.resourcesPath,paths,lock:true,native:!!engine});
  }
  const id=manager.active.id;
  const row=(key=id)=>engine?.rows.get(key);
  const page=(expression,key=id)=>manager.instances.get(key).petWindow.webContents.executeJavaScript(expression);
  const read=(key=id)=>page(`(() => {
    const el=document.querySelector('[data-pet="'+${JSON.stringify(key)}+'"]');
    const part=s=>el?.querySelector('[data-part="'+s+'"]');
    return {op:el?.dataset.operator,error:el?.dataset.error,canvases:document.querySelectorAll('canvas').length,
      frame:Number(el?.dataset.nativeFrame),hidden:el?.hidden,title:part('alert-title')?.textContent,
      pomodoro:part('pomodoro-pill')?.classList.contains('hidden')===false,
      status:part('status-list')?.textContent,actions:part('alert-bubble')?.querySelectorAll('button').length};
  })()`,key);
  const wait=async (label,fn,timeout=16000)=>{
    const end=Date.now()+timeout;
    while(Date.now()<end) {
      assert(!BrowserWindow.getAllWindows().some(win=>win.isVisible()),'Unexpected visible window');
      if(engine?.record.failures.length) throw Error(engine.record.failures.join(','));
      if(await fn()) return;
      await delay(50);
    }
    throw Error(label+' timeout '+JSON.stringify({dom:await read(),pose:row()?.last,state:row()?.state}));
  };
  const loaded=async key=>{
    if (manager.instances.get(key).petWindow.webContents.isLoadingMainFrame()) return false;
    const d=await read(key);
    if(d.error) throw Error(d.error);
    return d.op && (!engine || (row(key)?.last?.seen && d.frame>=3 && d.canvases===0));
  };
  await wait('load',async()=> (await Promise.all([...manager.instances.keys()].map(loaded))).every(Boolean),30000);
  save('loaded',{ui:await read(),pose:row()?.last,process:engine?.pid,count:manager.instances.size});
  if (process.env.ARK_TEST_CASE==='chat') {
    const failures=[];
    manager.active.petWindow.webContents.on('console-message',event=>{
      if(/could not be cloned|Uncaught Error/i.test(event.message)) failures.push(event.message);
    });
    const server=require('node:http').createServer((req,res)=>{
      req.resume();
      if(req.url!=='/v1/chat/completions') {res.writeHead(404); res.end();return;}
      res.writeHead(200,{'content-type':'text/event-stream'});
      const payload={choices:[{delta:{content:'本机测试响应'},finish_reason:'stop'}]};
      res.end('data: '+JSON.stringify(payload)+'\n\ndata: [DONE]\n\n');
    });
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    try {
      configStore.update({ai:{enabled:true,chatEnabled:true,loreEnabled:false,autoMemory:false,
        apiBase:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'local-placeholder',model:'test'}});
      const find=name=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/'+name+'.html'));
      const ready=async name=>{
        const wc=find(name)?.webContents;
        return wc && !wc.isLoading() && wc.executeJavaScript('document.readyState==="complete" && !!window.arkPet');
      };
      chatWindow.open();
      await wait('chat',()=>ready('chat'));
      const chat=code=>find('chat').webContents.executeJavaScript(code);
      const initial=row()?.state.sequence||0;
      for(const action of ['sendMessage','regenerateLast']) {
        const value=await chat('window.arkPet.'+action+'({message:"local test"})');
        assert.equal(value,'本机测试响应');
        save(action,value);
      }
      const thread=await chat('window.arkPet.getMemory()');
      assert.equal(thread.messages.length,2);
      if(engine) await wait('chat reaction',()=>row().last.sequence>=initial+2);
      await delay(200);
      assert.deepEqual(failures,[]);
      save('history and reactions',{messages:thread.messages.length,errors:failures,sequence:row()?.last.sequence});
      chatWindow.close();
      openSettingsWindow();
      await wait('settings',()=>ready('settings'));
      const settings=code=>find('settings').webContents.executeJavaScript(code);
      const result=await settings('window.arkPet.getConfig()');
      assert.equal(result.operatorId,'002_amiya');
      const items=menu().items.map(item=>item.label).filter(Boolean);
      assert(items.length>3);
      save('settings and menu',{items});
      if(engine) {
        assert.match(find('settings').getTitle(),/原生实验版/);
        const status=await settings('window.arkPet.getUpdateState()');
        assert.equal(status.phase,'disabled');
        assert.equal(status.experimental,true);
        assert(items.some(label=>label.includes('原生实验版')));
        assert.equal(fs.existsSync(path.join(dir,'update-state.json')),false);
        save('isolated updates',{title:find('settings').getTitle(),status});
      }
      await settings('window.arkPet.testAlert("codex",true)');
      await wait('approval bubble',async()=> (await read()).title.includes('审批'));
      save('approval',await read());
      assert.equal(await settings('window.arkPet.getLoginStartup()'),null);
      assert.deepEqual(failures,[]);
    } finally { server.closeAllConnections(); server.close(); }
  } else if(process.env.ARK_TEST_CASE==='recover') {
    assert(engine);
    const primary=manager.active;
    const actors=[...manager.instances.keys()];
    manager.updatePet(id,{scale:.93,opacity:.67,flipX:true});
    primary.send('walk:state',{moving:true,facing:-1,animTimeScale:1.25});
    await wait('walking',()=>row()?.last?.track===2 && row().state.scale<0 && row().state.opacity===.67);
    const initial=engine.pid;
    const position={x:row().state.x,y:row().state.y};
    const before=actors.map(key=>({id:key,operator:row(key).operator,token:row(key).token}));
    const start=Date.now();
    engine.interruptTestChild();
    await wait('lost child',()=>!engine.pid && engine.record.restarts?.length===1);
    primary.move(14,3);
    await wait('automatic recovery',async()=>engine.pid && engine.pid!==initial &&
      row()?.last?.track===2 && (await Promise.all(actors.map(loaded))).every(Boolean));
    const after=actors.map(key=>({id:key,operator:row(key).operator,token:row(key).token}));
    assert.deepEqual(after,before);
    assert.equal(engine.record.launches,2);
    assert.notDeepEqual({x:row().state.x,y:row().state.y},position);
    assert.equal(row().state.opacity,.67);
    assert.equal(row().state.speed,1.25);
    assert(Math.abs(row().state.scale+.93)<.001);
    assert.equal(row().state.sequence,row().last.sequence);
    const frame=row().last.frames;
    await wait('fresh frames',()=>row().last.frames>frame+15);
    assert(row().state.active && row().last.seen);
    assert.notEqual(row().last.x,Math.round(position.x*row().last.dpi/96));
    assert.notEqual(row().last.y,Math.round(position.y*row().last.dpi/96));
    save('recovered',{initial,pid:engine.pid,elapsed:Date.now()-start,after,pose:row().last,state:row().state,
      audioWatch:row().info.audioWatch,restarts:engine.record.restarts});
    engine.interruptTestChild();
    await wait('second loss',()=>!engine.pid && engine.record.restarts.length===2);
    manager.setSuspended(true);
    await wait('unloaded',()=>!engine.rows.size);
    await delay(1050);
    assert.equal(engine.record.launches,2);
    assert(!engine.pid);
    save('suspend cancels recovery',{launches:engine.record.launches});
  } else if(process.env.ARK_TEST_CASE==='deploy') {
    assert(engine && manager.instances.size===1);
    const pid=engine.pid, first=row(), slot=first.slot;
    const primary=manager.active;
    primary.send('walk:state',{moving:true,facing:1,animTimeScale:1});
    await wait('first walking',()=>row().last.track===2);
    const mark=async label=>{
      const index=engine.record.metrics.length;
      engine.sample('sample');
      await wait('native sample',()=>engine.record.metrics.length>index);
      const state=engine.record.metrics[index];
      save(label,{count:engine.rows.size,frames:row().last.frames,private:state.processes[0].memory.privateBytes,
        working:state.processes[0].memory.workingSetSize,local:state.localBytes});
    };
    const siblings=[];
    const names=['003_kalts_boc#6','1019_siege2_epoque#50','1028_texas2_epoque#36','009_12fce',
      '10003_trwlpl','1258_durman','010_chen','017_huang','101_sora','1011_lava2','1012_skadi2'];
    await mark('one');
    engine.sample('begin');
    for(const name of names) {
      manager.addPet({operatorId:name,walk:{enabled:false}});
      const sibling=manager.active.id;
      siblings.push(sibling);
      await wait('added '+name,()=>loaded(sibling));
      assert.equal(engine.pid,pid);
    }
    await mark('full');
    const key=siblings.at(-1);
    for(const name of names.slice(0,10)) {
      const start=Date.now();
      const before=row().last.frames;
      manager.updatePet(key,{operatorId:name});
      await wait('costume '+name,async()=>row(key)?.operator===name && !row(key)?.previous &&
        await loaded(key) && row().last.frames>before);
      assert.equal(engine.pid,pid);
      assert.equal(row(),first);
      assert.equal(row().last.track,2);
      save('costume',{name,elapsed:Date.now()-start,frames:row().last.frames-before});
    }
    await mark('swapped');
    for(const sibling of siblings) manager.removePet(sibling);
    await wait('one survivor',()=>engine.rows.size===1);
    await delay(13000);
    await mark('released');
    engine.sample('end');
    await wait('timing',()=>engine.record.timing?.length>1);
    const a=engine.record.timing;
    const gaps=a.slice(1).map((f,i)=>f[0]-a[i][0]);
    const missing=a.filter(f=>!(f[2]&(1<<slot))).length;
    save('survivor',{pid,frames:a.length,missing,over30:gaps.filter(n=>n>30).length,
      longest:Math.max(...gaps),maxPipe:Math.max(...a.map(f=>f[8]))});
    assert.equal(missing,0);
    assert.equal(engine.pid,pid);
    assert.equal(engine.record.launches,1);
  } else if(process.env.ARK_TEST_CASE!=='features') {
    const results=await require('./integrationMetrics')({app,manager,engine});
    save('metrics',results);
  } else {
    assert(engine,'Feature check requires native mode');
    const primary=manager.active;
    const sequence=row().state.sequence;
    primary.send('pet:react');
    await wait('interact',()=>row().last.track===1 && row().last.sequence>sequence);
    save('interact',row().last);
    await wait('resume idle',()=>row().last.track===0);
    manager.updatePet(id,{walk:{enabled:true,snapToGround:false}});
    primary.send('walk:state',{moving:true,facing:-1,animTimeScale:1.25});
    await wait('walk',()=>row().state.scale<0 && row().state.speed===1.25 && row().last.track===2);
    save('walk',{pose:row().last,state:row().state});
    primary.send('walk:state',{moving:false,facing:1});
    manager.updatePet(id,{scale:1.1,opacity:.63,flipX:true,walk:{enabled:false}});
    await wait('scale and alpha',()=>Math.abs(row().state.scale+1.1)<.001 && row().state.opacity===.63);
    save('scale',row().state);
    startPomodoro();
    await wait('pomodoro',async()=> (await read()).pomodoro);
    stopPomodoro();
    manager.notifyReminder('reminder:trigger',{title:'管道回归',detail:'已加载'});
    await wait('reminder',async()=> (await read()).title==='管道回归');
    save('reminder',await read());
    manager.togglePetVisible(id);
    await wait('hide',()=>!row().state.active);
    await delay(200);
    const before=row().last.frames;
    await delay(250);
    assert.equal(row().last.frames,before);
    manager.togglePetVisible(id);
    await wait('restore',()=>row().last.frames>before+3);
    save('restore',row().last);
    manager.updatePet(id,{operatorId:'003_kalts_boc#6'});
    await wait('skin',async()=> (await read()).op==='003_kalts_boc#6' && row()?.last?.seen);
    save('skin',row().operator);
    const livePid=engine.pid;
    const liveToken=row().token;
    const beforeAdd=row().last.frames;
    primary.send('walk:state',{moving:true,facing:1,animTimeScale:1});
    await wait('primary moving',()=>row().last.track===2);
    manager.addPet({operatorId:'002_amiya',walk:{enabled:false}});
    const other=manager.active.id;
    assert.notEqual(other,id);
    await wait('second',async()=>await loaded(other) && await loaded(id));
    assert.equal(engine.pid,livePid);
    assert.equal(row().token,liveToken);
    assert(row().last.frames>beforeAdd && row().last.track===2);
    save('pair',[row().last,row(other).last]);
    const beforeSwap=row().last.frames;
    const siblingToken=row(other).token;
    manager.updatePet(other,{operatorId:'1019_siege2_epoque#50'});
    await wait('live costume',async()=>row(other)?.token>siblingToken && row(other)?.operator==='1019_siege2_epoque#50' &&
      await loaded(other) && row().last.frames>beforeSwap);
    assert.equal(engine.pid,livePid);
    assert.equal(row().token,liveToken);
    assert.equal(row().last.track,2);
    save('live costume',{pid:livePid,beforeAdd,beforeSwap,healthy:row().last,sibling:row(other).last});
    primary.send('walk:state',{moving:false,facing:1});
    manager.removePet(other);
    await wait('remove',()=>engine.rows.size===1 && !row(other));
    manager.addPet({operatorId:'1011_wizard',walk:{enabled:false}});
    const invisible=manager.active.id;
    await wait('transparent loaded',()=>row(invisible)?.last?.frames>2 && row(invisible).operator==='1011_wizard');
    const alive=engine.pid;
    const first=row().last.frames;
    await delay(3700);
    assert.equal(engine.pid,alive);
    assert(row().last.frames>first && row().last.seen);
    save('invisible sibling',{healthy:row().last,invisible:row(invisible).last});
    manager.removePet(invisible);
    const beforeRemove=row().last.frames;
    await wait('healthy',()=>engine.rows.size===1 && row().last.seen && row().last.frames>beforeRemove);
    assert.equal(engine.pid,livePid);
    const pid=engine.pid;
    // Only damage a PNG within this run's disposable copy, after catalog load.
    const brokenDir=path.join(dir,'ark-models','models','010_chen');
    const png=fs.readdirSync(brokenDir).find(f=>f.toLowerCase().endsWith('.png'));
    assert.equal(configStore.getAll().arkPetsRoot,path.join(dir,'ark-models'));
    fs.writeFileSync(path.join(brokenDir,png),'broken fixture');
    manager.addPet({operatorId:'010_chen',walk:{enabled:false}});
    const bad=manager.active.id;
    await wait('reject bad model',()=>engine.record.rejected?.some(r=>r.id===bad));
    assert.equal(engine.pid,pid);
    const atFailure=row().last.frames;
    await wait('still animating',()=>row().last.frames>atFailure);
    save('bad sibling',{pid,healthy:row().last,rejected:engine.record.rejected});
    manager.removePet(bad);
    const preserved=row();
    const oldFrame=preserved.last.frames;
    manager.updatePet(id,{operatorId:'010_chen',scale:.85});
    await wait('broken costume',()=>engine.record.rejected?.some(r=>r.id===id) && row()===preserved &&
      row().last.frames>oldFrame);
    assert.equal(engine.pid,pid);
    assert.equal((await read()).op,'003_kalts_boc#6');
    function verifyIdentity() {
      const saved=JSON.parse(fs.readFileSync(path.join(dir,'config.json'),'utf8')).pets.find(p=>p.id===id);
      assert.equal(saved.operatorId,'003_kalts_boc#6');
      assert.equal(saved.scale,.85);
      assert.equal(configStore.getAll(id).operatorId,saved.operatorId);
      assert.equal(row().operator,saved.operatorId);
      return {operator:saved.operatorId,scale:saved.scale};
    }
    save('preserved on failure',{pid,...verifyIdentity(),frames:row().last.frames});
    manager.setSuspended(true);
    await wait('suspend',()=>!engine.rows.size && !engine.pid);
    manager.setSuspended(false);
    await wait('resume',()=>loaded(id));
    assert.equal((await read()).op,'003_kalts_boc#6');
    save('recreated',{...verifyIdentity(),pose:row().last});
  }
  assert(!BrowserWindow.getAllWindows().some(win=>win.isVisible()));
  fs.writeFileSync(path.join(dir,'integration.json'),JSON.stringify({log,record:engine?.record},null,2));
  console.log('INTEGRATION_OK');
};
module.exports.installClock=(ipcMain,screen)=>{
  const { Worker }=require('node:worker_threads');
  const clocks=new WeakMap();
  ipcMain.handle('integration:next-frame',({sender})=>{
    let worker=clocks.get(sender);
    if(!worker) {
      const {app}=require('electron');
      const base=app.isPackaged ? app.getAppPath()+'.unpacked' : app.getAppPath();
      worker=new Worker(path.join(base,'native','ticker.cjs'),{
        workerData:screen.getPrimaryDisplay().displayFrequency||165,
      });
      clocks.set(sender,worker);
      sender.once('destroyed',()=>worker.postMessage('stop'));
    }
    return new Promise(resolve=>{
      worker.once('message',resolve);
      worker.postMessage(1);
    });
  });
};
