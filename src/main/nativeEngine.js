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
        if (!row.wc.isDestroyed() && hosts.get(row.wc)===host) row.wc.send('native:poses',entries);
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
  function fail(child, reason) {
    if (child.stopping || stopping) return;
    const error = String(reason || '绘制进程已退出').slice(0, 600);
    const match=/Actor\[(\d+)\]/.exec(error);
    const broken=match && child.rows[Number(match[1])];
    if (broken && pending===child && rows.get(broken.id)===broken) {
      // Drop only the actor named by the failed worker. Its previous
      // generation has already been hidden. Keep the healthy scene alive.
      record.rejected ??= [];
      record.rejected.push({id:broken.id,error});
      broken.reject?.(new Error(error));
      broken.resolve=broken.reject=null;
      send(broken,'error',error);
      remove(broken);
      return;
    }
    if (child===pending) {
      pending=null;
      retire(child);
      rejectLoad(child.rows,error);
      return;
    }
    record.failures.push(error);
    console.error('原生引擎错误', error);
    for (const row of child.rows) {
      if (rows.get(row.id) !== row) continue;
      row.reject?.(new Error(error));
      row.reject = row.resolve = null;
      send(row, 'error', error);
    }
    if (pending === child) pending = null;
    if (current === child) current = null;
    retire(child);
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
  function schedule() {
    clearTimeout(timer);
    retire(pending);
    pending = null;
    if (!rows.size || stopping) { retire(current); current = null; return; }
    if (current && current.rows.length===rows.size && current.rows.every(r=>rows.get(r.id)===r)) return;
    timer = setTimeout(launch, 40);
  }
  function remove(row) {
    if (rows.get(row.id) !== row) return;
    rows.delete(row.id);
    row.reject?.(new Error('角色已卸载'));
    unsubscribe(row);
    if (row.state) { row.state.active = false; publish(row); }
    schedule();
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
      rejectLoad(list,err.message);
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
          for (const r of list) {
            r.info = {...ready.get(r),audioWatch:fields[3]==='1'};
            r.resolve?.({ token: r.token, ...r.info });
            r.resolve = r.reject = null;
            publish(r);
          }
        } else if(fields[0]==='audio-change' && child===current) {
          for(const instance of manager.instances.values()) instance.send('audio:wake');
        } else if (fields[0] === 'pose' && current === child && row && rows.get(row.id) === row) {
          const [sequence,track,frames,left,top,right,bottom,dpi,x,y,seen] = fields.slice(2).map(Number);
          if (![sequence,track,frames,left,top,right,bottom,dpi,x,y,seen].every(Number.isFinite))
            throw Error('无效的原生绘制回执');
          row.last = {sequence,track,frames,bounds:[left,top,right,bottom],dpi,x,y,seen};
          queuePose(row);
        } else if (fields[0] === 'footprint' && hidden) {
          record.footprint ??= [];
          record.footprint.push(JSON.parse(line.slice(10)));
        } else if (fields[0] === 'metrics' && hidden) {
          record.metrics.push(JSON.parse(line.slice(8)));
        } else if(fields[0]==='timing' && hidden) {
          record.timing=JSON.parse(line.slice(7));
        }
      } catch (error) { fail(child, error.message); }
    });
  }
  ipcMain.handle('native:open', (event,id,operator) => {
    const instance = manager.getByWebContents(event.sender,id);
    if (!instance || typeof id !== 'string' || stopping) throw Error('角色窗口已失效');
    const asset = catalog.getOperatorAssets(manager.store.getAll(id).operatorId);
    if (!asset || asset.id !== operator || !asset.atlasPath || !fs.existsSync(asset.atlasPath))
      throw Error('找不到当前角色的图集');
    const old = rows.get(id);
    if (old) remove(old);
    return new Promise((resolve,reject) => {
      const row = { id, token: ++serial, atlas: asset.atlasPath, operator, wc:event.sender,
        win:instance.petWindow, resolve,reject };
      rows.set(id,row);
      subscribe(row);
      schedule();
    });
  });
  ipcMain.on('native:place', (event,id,token,state) => {
    const row = rows.get(id);
    if (!row || row.token !== token || row.wc !== event.sender || !state) return;
    const {x,y,width,height,dpi,scale,opacity,sequence,kind,speed,active} = state;
    if (![x,y,width,height,dpi,scale,opacity,sequence,kind,speed].every(Number.isFinite) ||
        Math.abs(x)>=100000 || Math.abs(y)>=100000 || width<1 || height<1 || width>=2000 || height>=2000 ||
        !Number.isInteger(dpi) || dpi<48 || dpi>768 || Math.abs(scale)<.05 || Math.abs(scale)>8 ||
        opacity<.25 || opacity>1 || !Number.isSafeInteger(sequence) || sequence<0 || sequence>0xffffffff ||
        ![0,1,2,3].includes(kind) || speed<0 || speed>20 || typeof active!=='boolean') return;
    row.state = state;
    publish(row);
  });
  ipcMain.on('native:drop', (event,id,token) => {
    const row=rows.get(id);
    if (row && row.wc===event.sender && row.token===token) remove(row);
  });
  return {
    record, rows, get pid() { return current?.pid; },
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
