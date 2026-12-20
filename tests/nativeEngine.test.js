const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createNativeEngine } = require('../src/main/nativeEngine');

function fixture(launchProcess) {
  const ipcMain=new EventEmitter();
  const sender=Object.assign(new EventEmitter(),{isDestroyed:()=>false,send(){}});
  const win=Object.assign(new EventEmitter(),{isDestroyed:()=>false,getNativeWindowHandle:()=>Buffer.alloc(8)});
  let open;
  ipcMain.handle=(channel,fn)=>{if(channel==='native:open') open=fn;};
  const manager={
    getByWebContents:wc=>wc===sender?{petWindow:win}:null,
    store:{getAll:id=>({operatorId:id})},
    instances:new Map(),
  };
  const engine=createNativeEngine({launchProcess,ipcMain,manager,hidden:true,
    app:{getAppPath:()=>__dirname},catalog:{getOperatorAssets:id=>({id,atlasPath:__filename})}});
  return {engine,load:(id,operator=id)=>open({sender},id,operator),sender,ipcMain,win,manager};
}
function ready() {
  const child=Object.assign(new EventEmitter(),{pid:123,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
  child.kill=()=>child.emit('exit');
  child.stdin.on('finish',()=>child.emit('exit'));
  setImmediate(()=>child.stdout.write('ready 0 0 0 1 1 {"idle":"Idle"}\nstarted 1 1\n'));
  return child;
}
test('native renderer rejects a busy executable without stopping existing pets',async t=>{
  let first=true;
  const {engine,load}=fixture(()=>{
    if(first){first=false;return ready();}
    throw Object.assign(Error('spawn EBUSY'),{code:'EBUSY'});
  });
  t.after(()=>engine.close());
  await load('one');
  await assert.rejects(load('two'),/EBUSY/);
  assert.equal(engine.pid,123);
  assert.deepEqual([...engine.rows.keys()],['one']);
});
test('native renderer handles asynchronous spawn failure without pipes',async t=>{
  const {engine,load}=fixture(()=>{
    const child=new EventEmitter();
    setImmediate(()=>child.emit('error',Error('ENOENT')));
    return child;
  });
  t.after(()=>engine.close());
  await assert.rejects(load('one'),/进程管道/);
  assert.equal(engine.rows.size,0);
  await new Promise(resolve=>setImmediate(resolve));
});
test('twelve actors share one host subscription, detached on unload and close',async t=>{
  const {engine,load,ipcMain,sender,win}=fixture(()=>{throw Error('unexpected launch');});
  t.after(()=>engine.close());
  const listeners=()=>[sender.listenerCount('destroyed'),sender.listenerCount('did-start-loading'),
    sender.listenerCount('render-process-gone'),win.listenerCount('move'),win.listenerCount('show')];
  for (const event of ['did-start-loading','render-process-gone','destroyed','close']) {
    const pending=Array.from({length:12},(_,i)=>assert.rejects(load(String(i)),/卸载/));
    assert.deepEqual(listeners(),[1,1,1,1,1]);
    for(let i=0;i<11;i++) {
      const row=engine.rows.get(String(i));
      ipcMain.emit('native:drop',{sender},row.id,row.token);
    }
    assert.deepEqual(listeners(),[1,1,1,1,1]);
    if(event==='close') engine.close();
    else sender.emit(event);
    assert.equal(engine.rows.size,0);
    assert.deepEqual(listeners(),[0,0,0,0,0]);
    await Promise.all(pending);
  }
});
test('audio endpoints wake every actor and pose messages share one page IPC',async t=>{
  let child;
  const {engine,load,sender,manager}=fixture(()=>child=ready());
  t.after(()=>engine.close());
  const sent=[],wake=[];
  sender.send=(...args)=>sent.push(args);
  for(const id of [1,2,3]) manager.instances.set(id,{send:channel=>wake.push([id,channel])});
  await load('actor');
  child.stdout.write('audio-change\npose 0 5 1 80 2 3 4 5 96 0 0 1\npose 0 5 0 81 2 3 4 5 96 0 0 1\n');
  await Promise.resolve();
  assert.deepEqual(wake,[[1,'audio:wake'],[2,'audio:wake'],[3,'audio:wake']]);
  assert.equal(sent.length,1);
  assert.equal(sent[0][0],'native:poses');
  assert.deepEqual(sent[0][1].map(p=>p[2].track),[1,0]);
});
test('live slots reject a broken replacement and ignore stale replies without relaunch',async t=>{
  let child;
  const {engine,load,ipcMain,sender}=fixture(()=>{
    child=Object.assign(new EventEmitter(),{pid:125,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    child.kill=()=>child.emit('exit');
    child.stdin.on('finish',()=>child.emit('exit'));
    setImmediate(()=>child.stdout.write('ready 0 0 0 1 1 {"idle":"Idle"}\nstarted 1 1 1 live\n'));
    return child;
  });
  t.after(()=>engine.close());
  await load('primary');
  const first=load('second');
  const previous=engine.rows.get('second').token;
  const cancelled=assert.rejects(first,/卸载/);
  ipcMain.emit('native:drop',{sender},'second',previous);
  await cancelled;
  const second=load('second');
  const token=engine.rows.get('second').token;
  child.stdout.write('added 1 '+previous+' 0 0 3 3 {}\nrejected 1 '+token+' invalid PNG\n');
  await assert.rejects(second,/PNG/);
  const recovered=load('other');
  child.stdout.write('added 1 '+engine.rows.get('other').token+' 0 0 2 2 {"idle":"Relax"}\n');
  assert.equal((await recovered).animations.idle,'Relax');
  assert.equal(engine.record.launches,1);
  assert.equal(engine.pid,125);
  assert.deepEqual([...engine.rows.keys()],['primary','other']);
});
test('only a failed current selection restores the previous operator, preserving unrelated settings',async t=>{
  let child;
  const {engine,load,manager,sender}=fixture(()=>{
    child=Object.assign(new EventEmitter(),{pid:128,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
    child.kill=()=>child.emit('exit');
    child.stdin.on('finish',()=>child.emit('exit'));
    setImmediate(()=>child.stdout.write('ready 0 0 0 1 1 {}\nstarted 1 1 1 live\n'));
    return child;
  });
  t.after(()=>engine.close());
  const selection={operatorId:'healthy',arkPetsRoot:'first',scale:.75};
  const instance=manager.getByWebContents(sender);
  manager.getByWebContents=()=>instance;
  manager.store.getAll=()=>({...selection});
  const writes=[];
  manager.updatePet=(id,patch)=>{
    writes.push([id,patch]);
    Object.assign(selection,patch);
  };
  await load('pet','healthy');
  for (const reason of ['newer','same-again','root','current']) {
    selection.operatorId='broken';
    selection.arkPetsRoot='first';
    instance.operatorRevision=1;
    const blocked=load('pet','broken');
    const failed=engine.rows.get('pet');
    if (reason==='newer') selection.operatorId='latest';
    if (reason==='same-again') instance.operatorRevision=3;
    if (reason==='root') selection.arkPetsRoot='second';
    selection.scale=1.2;
    child.stdout.write('rejected '+failed.slot+' '+failed.token+' invalid PNG\n');
    await assert.rejects(blocked,/PNG/);
    assert.equal(engine.rows.get('pet').operator,'healthy');
    if(reason!=='current') assert.equal(writes.length,0);
  }
  assert.deepEqual(writes,[['pet',{operatorId:'healthy'}]]);
  assert.equal(selection.scale,1.2);
});
function crashingHost(t,failSpawn=false) {
  const children=[];
  const host=fixture(()=>{
    if(failSpawn && children.length) throw Error('EBUSY');
    const child=Object.assign(new EventEmitter(),{pid:150+children.length,stdin:new PassThrough(),
      stdout:new PassThrough(),stderr:new PassThrough(),sent:''});
    child.stdin.on('data',part=>{child.sent+=part;});
    child.kill=()=>child.emit('exit');
    child.stdin.on('finish',()=>child.emit('exit'));
    children.push(child);
    setImmediate(()=>child.stdout.write('ready 0 0 0 1 1 {}\nstarted 1 1 '+(children.length===1?'1':'0')+' live\n'));
    return child;
  });
  t.after(()=>host.engine.close());
  const messages=[];
  host.sender.send=(...args)=>messages.push(args);
  const crash=()=>{
    const child=children.at(-1);
    child.exitCode=1;
    child.emit('close',1);
    child.emit('error',Error('duplicate report'));
  };
  const wait=async fn=>{
    const end=Date.now()+4500;
    while(!fn()) {
      assert(Date.now()<end,'recovery timeout');
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  };
  return {...host,messages,children,wait,crash};
}
test('renderer recovery reuses the lease, current placement and audio capability, then stops retrying',async t=>{
  const {engine,load,ipcMain,sender,children,messages,crash,wait}=crashingHost(t);
  const {token}=await load('one');
  const place=x=>ipcMain.emit('native:place',{sender},'one',token,{x,y:6,width:360,height:420,
    dpi:144,scale:-.75,opacity:.6,sequence:7,kind:2,speed:1.25,active:true});
  place(11);
  children[0].stdout.write('pose 0 7 2 81 2 3 4 5 144 11 6 1\n');
  crash();
  assert.equal(engine.rows.get('one').last,undefined);
  place(31);
  await wait(()=>engine.pid===151);
  assert.match(children[1].sent,/place 0 0 31 6 360 420 144 -0.75 0.6 1 7 2 1.25/);
  assert.equal(engine.rows.get('one').info.audioWatch,false);
  assert.deepEqual(messages.filter(m=>m[0]==='native:status').map(m=>m[3].online),[false,true]);
  assert(!messages.some(m=>m[0]==='native:error'));
  crash();
  await wait(()=>engine.pid===152);
  crash();
  place(41);
  assert.equal(engine.record.launches,3);
  assert.equal(engine.rows.size,0);
  assert.match(engine.record.failures[0],/自动恢复已停止/);
  assert.equal(messages.filter(m=>m[0]==='native:error').length,1);
});
test('recovery stops on repeated synchronous spawn failures',async t=>{
  const {engine,load,wait,crash}=crashingHost(t,true);
  await load('one');
  crash();
  await wait(()=>engine.record.failures.length);
  assert.equal(engine.record.launches,3);
  assert.match(engine.record.failures[0],/EBUSY/);
  assert.equal(engine.rows.size,0);
});
test('child loss while changing costume cancels only the candidate and reopens the previous model',async t=>{
  const {engine,manager,load,crash,wait}=crashingHost(t);
  const cfg={operatorId:'one'};
  manager.store.getAll=()=>cfg;
  manager.updatePet=(id,patch)=>Object.assign(cfg,patch);
  const {token}=await load('one');
  cfg.operatorId='two';
  const rejected=assert.rejects(load('one','two'),/取消本次换装/);
  crash();
  await rejected;
  await wait(()=>engine.pid===151);
  assert.equal(cfg.operatorId,'one');
  assert.equal(engine.rows.get('one').token,token);
  assert.equal(engine.record.failures.length,0);
});
test('closing during backoff does not resurrect a renderer',async t=>{
  const {engine,load,crash}=crashingHost(t);
  await load('one');
  crash();
  engine.close();
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(engine.record.launches,1);
  assert.equal(engine.rows.size,0);
});
test('native placement requires both the owning renderer and current token',async t=>{
  const {engine,load,ipcMain,sender}=fixture(ready);
  t.after(()=>engine.close());
  const {token}=await load('one');
  const cmd=(wc,v,x=1)=>ipcMain.emit('native:place',{sender:wc},'one',v,{x,y:0,width:360,height:420,
    dpi:144,scale:.75,opacity:1,sequence:1,kind:0,speed:1,active:true});
  cmd({},token);cmd(sender,token-1);cmd(sender,token,NaN);
  assert.equal(engine.rows.get('one').state,undefined);
  cmd(sender,token);
  assert.equal(engine.rows.get('one').state.x,1);
});
