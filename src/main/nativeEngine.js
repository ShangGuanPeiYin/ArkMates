const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

function nativeExecutable(app) {
  return path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'out', process.env.ARK_TRIAL === 'trial' ? 'trial' : 'native'), 'ArkMatesNative.exe');
}

// A renderer can identify only an actor owned by its own pet window. Filenames
// and native handles always come from the main process, never from the page.
function createNativeEngine({ app, ipcMain, manager, catalog, hidden = false, launchProcess = spawn }) {
  const rows = new Map();
  const hosts = new Map();
  function subscribe(row) {
    const { win, wc } = row;
    let host = hosts.get(wc);
    if (!host) {
      const members = new Set();
      const unload = () => { for (const r of [...members]) remove(r); };
      const reposition = () => { for (const r of members) publish(r); };
      const listeners = [[wc,'destroyed',unload],[wc,'did-start-loading',unload],
        [wc,'render-process-gone',unload],[win,'move',reposition],[win,'show',reposition]];
      for (const [target,event,fn] of listeners) target.on(event,fn);
      hosts.set(wc,host={members,listeners});
    }
    host.members.add(row);
  }
  function queuePose(row) {
    const host=hosts.get(row.wc);
    if (!host) return;
    if (!host.pending) {
      host.pending=[];
      // readline processes one pipe chunk synchronously. Send a single IPC
      // per page and chunk without conflating consecutive track changes.
      queueMicrotask(()=>{
        const entries=host.pending;
        host.pending=null;
        if (entries.length && !row.wc.isDestroyed() && hosts.get(row.wc)===host) row.wc.send('native:poses',entries);
      });
    }
    host.pending.push([row.id,row.token,row.last]);
  }
  function unsubscribe(row) {
    const host=hosts.get(row.wc);
    if (!host || !host.members.delete(row) || host.members.size) return;
    for (const [target,event,fn] of host.listeners) target.removeListener(event,fn);
    hosts.delete(row.wc);
  }
  let current, pending, timer, serial = 0, stopping = false;
  // Resume the same leases after an unexpected renderer loss. Explicit
  // unloads and application shutdown always cancel pending attempts.
  let recovering=false, retryAfter=0;
  const restarts=[];
  const executable = nativeExecutable(app);
  const record = { launches: 0, failures: [], metrics: [] };
  const send = (row, name, value) => {
    if (!row.wc.isDestroyed()) row.wc.send('native:' + name, row.id, row.token, value);
  };
  function retire(child) {
    if (!child || child.stopping) return;
    child.stopping = true;
    clearTimeout(child.timeout);
    if (child.stdin?.writable) {
      try { child.stdin.end('close\n'); } catch { /* child already detached */ }
    }
    if (!child.pid || child.exitCode!=null || child.signalCode!=null) return;
    const timeout = setTimeout(() => { try { child.kill(); } catch { /* already closed */ } }, 3000);
    timeout.unref();
    child.once('exit', () => clearTimeout(timeout));
  }
  function rejectLoad(list, reason) {
    const message='无法启动原生引擎。'+String(reason).slice(0,500);
    record.failures.push(message);
    console.error(message);
    for(const row of list) {
      if (rows.get(row.id)!==row || current?.rows.includes(row)) continue;
      row.reject?.(new Error(message));
      row.resolve=row.reject=null;
      send(row,'error',message);
      remove(row);
    }
    clearTimeout(timer);
  }
  function recover(reason) {
    const now=Date.now();
    while(restarts.length && now-restarts[0]>=30000) restarts.shift();
    if(stopping || !rows.size || restarts.length>=2) {
      recovering=false;
      if(!stopping && rows.size) rejectLoad([...rows.values()],'自动恢复已停止。'+reason);
      return;
    }
    recovering=true;
    retryAfter=now+(restarts.length ? 750 : 150);
    restarts.push(now);
    record.restarts ??= [];
    record.restarts.push({reason,time:now,delay:retryAfter-now});
    if(record.restarts.length>12) record.restarts.shift();
    // A staged costume was never acknowledged. Keep the actor the page
    // still owns and roll back only an unchanged selection.
    for(const row of [...rows.values()]) {
      if(row.previous && !row.info) rejectSlot(row,'换装期间绘制进程中断，已取消本次换装');
    }
    for(const host of hosts.values()) if(host.pending) host.pending.length=0;
    for(const row of rows.values()) {
      clearTimeout(row.loadTimer);
      row.last=undefined;
      const active=row.info ? row : row.previous;
      if(active) send(active,'status',{online:false,audioWatch:false});
    }
    schedule();
  }
  function fail(child, reason) {
    if (child.stopping || stopping) return;
    const error = String(reason || '绘制进程已退出').slice(0, 600);
    const match=/Actor\[(\d+)\]/.exec(error);
    const broken=match && child.rows[Number(match[1])];
    if (broken && pending===child && rows.get(broken.id)===broken) {
      // A single invalid asset must not take down the other actors.
      record.rejected ??= [];
      record.rejected.push({id:broken.id,error});
      broken.reject?.(new Error(error));
      broken.resolve=broken.reject=null;
      send(broken,'error',error);
      const previous=broken.previous;
      remove(broken,true);
      restoreIdentity(broken,previous);
      return;
    }
    if (child===pending) {
      pending=null;
      retire(child);
      if (recovering) recover(error);
      else rejectLoad(child.rows,error);
      return;
    }
    if(current!==child) return;
    current=null;
    retire(child);
    recover(error);
  }
  function flush(child) {
    if (!child || child.stopping || child.blocked) return;
    for (const [index, text] of child.output) {
      child.output.delete(index);
      if (!child.stdin.write(text)) {
        child.blocked = true;
        child.stdin.once('drain', () => { child.blocked = false; flush(child); });
        break;
      }
    }
  }
  function publish(row) {
    const index = current?.rows.indexOf(row) ?? -1;
    if (index < 0 || !row.state || row.win.isDestroyed()) return;
    const handle = row.win.getNativeWindowHandle().readBigUInt64LE();
    const { x, y, width, height, dpi, scale, opacity, active, sequence, kind, speed } = row.state;
    current.output.set(index, ['place',index,handle,x,y,width,height,dpi,scale,opacity,+active,sequence,kind,speed].join(' ')+'\n');
    flush(current);
  }
  function control(child,line) {
    child.output.set(Symbol(),line+'\n');
    flush(child);
  }
  function restoreIdentity(request, previous) {
    if (!previous || rows.get(request.id)!==previous || previous.operator===request.selection ||
        previous.wc!==request.wc || previous.wc.isDestroyed()) return;
    // The selection can change twice before the renderer's next open reaches
    // us. Match its revision as well as the persisted id, including A→B→A.
    const instance=manager.getByWebContents(request.wc,request.id);
    if (!instance || instance.operatorRevision!==request.revision) return;
    const cfg=manager.store.getAll(request.id);
    if (cfg.operatorId!==request.selection || cfg.arkPetsRoot!==request.root) return;
    try {
      // The regular commit path also updates voice, chat, lore and settings.
      manager.updatePet(request.id,{operatorId:previous.operator});
    } catch (error) {
      const detail='恢复原角色配置失败。'+error.message;
      console.error(detail);
      record.failures.push(detail);
      return detail;
    }
  }
  function rejectSlot(row,error) {
    const previous=row.previous;
    const reject=row.reject;
    row.reject=row.resolve=null;
    remove(row,true);
    const failure=restoreIdentity(row,previous);
    if (failure) error+=' '+failure;
    clearTimeout(row.loadTimer);
    record.rejected ??= [];
    record.rejected.push({id:row.id,error});
    reject?.(new Error(error));
    send(row,'error',error);
  }
  function extend(child) {
    for (const row of rows.values()) {
      if(child.rows.includes(row)) continue;
      let index=child.rows.indexOf(null);
      if(index<0) index=child.rows.length;
      // Slot 12 is an unplaced replacement, even at the 12-actor limit.
      if(index>=13 && row.previous) continue;
      if(index>=13 || /[\r\n\0]/.test(row.atlas)) {
        rejectSlot(row,'无效的原生图集路径或角色数量超限');
        continue;
      }
      child.rows[index]=row;
      row.slot=index;
      row.loadTimer=setTimeout(()=>{
        if(child===current && child.rows[index]===row) rejectSlot(row,'原生模型加载超时');
      },30000);
      control(child,['add',index,row.token,+!!catalog.defaultPma,row.atlas].join(' '));
    }
  }
  function schedule() {
    clearTimeout(timer);
    retire(pending);
    pending = null;
    if (!rows.size || stopping) {
      recovering=false;
      retryAfter=0;
      restarts.length=0;
      retire(current); current = null; return;
    }
    if (current?.live) { extend(current); return; }
    if (current && current.rows.length===rows.size && current.rows.every(r=>rows.get(r.id)===r)) return;
    timer = setTimeout(launch, recovering ? Math.max(40,retryAfter-Date.now()) : 40);
  }
  function remove(row,restore=false) {
    if (rows.get(row.id) !== row) return;
    rows.delete(row.id);
    row.reject?.(new Error('角色已卸载'));
    unsubscribe(row);
    clearTimeout(row.loadTimer);
    detach(row);
    if(row.previous) {
      const old=row.previous;
      row.previous=null;
      if(restore && (recovering || current?.rows.includes(old)) && !old.wc.isDestroyed()) {
        rows.set(old.id,old);
        subscribe(old);
      } else detach(old);
    }
    schedule();
  }
  function detach(row) {
    const index=current?.rows.indexOf(row) ?? -1;
    if(current?.live && index>=0) {
      current.rows[index]=null;
      current.output.delete(index);
      control(current,'drop '+index);
    } else if (row.state) { row.state.active = false; publish(row); }
  }
  function launch() {
    const list = [...rows.values()];
    const args = [hidden ? '--bridge-hidden' : '--bridge', String(process.pid),
      '--bridge-pma',catalog.defaultPma?'1':'0'];
    if (hidden && /^[1-4]$/.test(process.env.ARK_TEST_LANES)) args.push('--threads',process.env.ARK_TEST_LANES);
    for (const row of list) args.push('--atlas', row.atlas);
    let child;
    record.launches++;
    try {
      child = pending = launchProcess(executable, args, { windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    } catch (err) {
      pending=null;
      if(recovering) recover(err.message);
      else rejectLoad(list,err.message);
      return;
    }
    child.rows = list;
    child.output = new Map();
    child.timeout = setTimeout(() => fail(child, '原生引擎加载超时'), 30000);
    let stderr = '';
    child.once('error', err => fail(child, err.message));
    child.once('close', (code, signal) => fail(child, stderr || '原生进程已退出 ' + (signal || code)));
    child.stdin?.on('error', err => fail(child,err.message));
    if (!child.stdin || !child.stdout || !child.stderr) {
      fail(child,'没有可用的进程管道');
      return;
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => { stderr = (stderr + text).slice(-600); });
    const ready = new Map();
    createInterface({ input: child.stdout }).on('line', line => {
      if (child.stopping) return;
      try {
        const fields = line.split(' ');
        const row = list[Number(fields[1])];
        if (fields[0] === 'ready' && row) {
          ready.set(row, { bounds: fields.slice(2,6).map(Number), animations: JSON.parse(fields.slice(6).join(' ')) });
        } else if (fields[0] === 'started' && pending === child) {
          if (ready.size !== list.length) throw Error('原生模型未就绪');
          clearTimeout(child.timeout);
          retire(current);
          current = child;
          pending = null;
          const resumed=recovering;
          recovering=false;
          retryAfter=0;
          child.live=fields[4]==='live';
          child.audioWatch=fields[3]==='1';
          for (const r of list) {
            if(resumed) {
              r.last=undefined;
              send(r,'status',{online:true,audioWatch:child.audioWatch});
            }
            r.slot=list.indexOf(r);
            r.info = {...ready.get(r),audioWatch:fields[3]==='1'};
            r.resolve?.({ token: r.token, ...r.info });
            r.resolve = r.reject = null;
            publish(r);
          }
          ready.clear();
        } else if((fields[0]==='added' || fields[0]==='rejected') && child===current &&
                  row && row.token===Number(fields[2]) && rows.get(row.id)===row) {
          clearTimeout(row.loadTimer);
          if(fields[0]==='rejected') {
            rejectSlot(row,'无法加载原生角色。请检查图集、骨骼和 PNG。'+fields.slice(3).join(' '));
            return;
          }
          row.info={bounds:fields.slice(3,7).map(Number),animations:JSON.parse(fields.slice(7).join(' ')),
            audioWatch:child.audioWatch};
          row.resolve?.({token:row.token,...row.info});
          row.resolve=row.reject=null;
          publish(row);
        } else if(fields[0]==='audio-change' && child===current) {
          for(const instance of manager.instances.values()) instance.send('audio:wake');
        } else if (fields[0] === 'pose' && current === child && row?.info && (rows.get(row.id) === row || rows.get(row.id)?.previous===row)) {
          const [sequence,track,frames,left,top,right,bottom,dpi,x,y,seen] = fields.slice(2).map(Number);
          if (![sequence,track,frames,left,top,right,bottom,dpi,x,y,seen].every(Number.isFinite))
            throw Error('无效的原生绘制回执');
          row.last = {sequence,track,frames,bounds:[left,top,right,bottom],dpi,x,y,seen};
          if(row.previous && (seen || !(right>left && bottom>top) || frames>=180)) {
            detach(row.previous);
            row.previous=null;
            schedule();
          }
          queuePose(row);
        } else if (fields[0] === 'footprint' && hidden) {
          record.footprint ??= [];
          record.footprint.push(JSON.parse(line.slice(10)));
        } else if (fields[0] === 'metrics' && hidden) {
          record.metrics.push(JSON.parse(line.slice(8)));
        } else if(fields[0]==='phases' && hidden) {
          record.phases=JSON.parse(line.slice(7));
        } else if(fields[0]==='timing' && hidden) {
          record.timing=JSON.parse(line.slice(7));
        }
      } catch (error) { fail(child, error.message); }
    });
  }
  ipcMain.handle('native:open', (event,id,operator) => {
    const instance = manager.getByWebContents(event.sender,id);
    if (!instance || typeof id !== 'string' || stopping) throw Error('角色窗口已失效');
    const cfg=manager.store.getAll(id);
    const asset = catalog.getOperatorAssets(cfg.operatorId);
    if (!asset || asset.id !== operator) throw Error('角色选择已改变');
    const request={id,wc:event.sender,selection:cfg.operatorId,root:cfg.arkPetsRoot,
      revision:instance.operatorRevision};
    let old = rows.get(id);
    if(old?.previous && old.info && old.state) {
      detach(old.previous);
      old.previous=null;
    }
    if (old?.previous) {
      remove(old,true);
      old=rows.get(id);
    }
    const previous=(recovering || (current?.live && current.rows.includes(old))) && old?.info ? old : null;
    if (!asset.atlasPath || !fs.existsSync(asset.atlasPath)) {
      const failure=restoreIdentity(request,previous);
      throw Error('找不到当前角色的图集。'+(failure || ''));
    }
    if(previous) unsubscribe(previous);
    else if(old) remove(old);
    return new Promise((resolve,reject) => {
      const row = { ...request, token: ++serial, atlas: asset.atlasPath, operator,
        win:instance.petWindow, previous, resolve,reject };
      rows.set(id,row);
      subscribe(row);
      schedule();
    });
  });
  ipcMain.on('native:place', (event,id,token,state) => {
    const target=rows.get(id);
    const row=target?.previous?.token===token ? target.previous : target;
    if (!row || row.token !== token || row.wc !== event.sender || !state) return;
    const {x,y,width,height,dpi,scale,opacity,sequence,kind,speed,active} = state;
    if (![x,y,width,height,dpi,scale,opacity,sequence,kind,speed].every(Number.isFinite) ||
        Math.abs(x)>=100000 || Math.abs(y)>=100000 || width<1 || height<1 || width>=2000 || height>=2000 ||
        !Number.isInteger(dpi) || dpi<48 || dpi>768 || Math.abs(scale)<.05 || Math.abs(scale)>8 ||
        opacity<.25 || opacity>1 || !Number.isSafeInteger(sequence) || sequence<0 || sequence>0xffffffff ||
        ![0,1,2,3].includes(kind) || speed<0 || speed>20 || typeof active!=='boolean') return;
    row.state = state;
    if(row.previous && row.info && !state.active) {
      detach(row.previous);
      row.previous=null;
      schedule();
    }
    publish(row);
  });
  ipcMain.on('native:drop', (event,id,token) => {
    const row=rows.get(id);
    // The old page model releases its lease before placing its successor.
    // Keep the old native visual until the first valid placement arrives.
    if(!row || row.wc!==event.sender) return;
    if(row.token===token) remove(row,true);
    else if(row.previous?.token===token && !row.info) remove(row);
  });
  return {
    record, rows, get pid() { return current?.pid; },
    ...(hidden ? { interruptTestChild() {
      if(!current?.pid || current.stopping || !current.kill()) throw Error('Test renderer unavailable');
    }} : {}),
    sample(mode='sample') {
      if(hidden && current && ['begin','sample','end'].includes(mode)) current.stdin.write(mode+'\n');
    },
    close() {
      stopping=true;
      clearTimeout(timer);
      for (const row of [...rows.values()]) remove(row);
      retire(current); retire(pending);
    },
  };
}

module.exports={ createNativeEngine, nativeExecutable };
