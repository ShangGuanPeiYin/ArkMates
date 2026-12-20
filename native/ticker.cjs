// Hidden Chromium windows can throttle both rAF and setTimeout. Use the
// same Windows high-resolution waitable timer as the D3D harness.
const { parentPort,workerData }=require('node:worker_threads');
const koffi=require('koffi');
const kernel=koffi.load('kernel32.dll');
const create=kernel.func('uintptr_t __stdcall CreateWaitableTimerExW(void *, void *, uint32_t, uint32_t)');
const set=kernel.func('int __stdcall SetWaitableTimer(uintptr_t, int64_t *, int, void *, void *, int)');
const wait=kernel.func('uint32_t __stdcall WaitForSingleObject(uintptr_t, uint32_t)');
const close=kernel.func('int __stdcall CloseHandle(uintptr_t)');
const timer=create(null,null,2,0x1f0003) || create(null,null,0,0x1f0003);
if(!timer) throw Error('Timer unavailable');
const period=1000/workerData;
let deadline;
parentPort.on('message',msg=>{
  if(msg==='stop') {
    close(timer);
    parentPort.close();
    return;
  }
  deadline??=performance.now();
  deadline+=period;
  const delay=deadline-performance.now();
  if(delay>0) {
    const due=BigInt64Array.of(BigInt(-Math.max(1,Math.round(delay*10000))));
    if(!set(timer,due,0,null,null,0) || wait(timer,2000)!==0) throw Error('Timer failed');
  }
  const late=performance.now()-deadline;
  if(late>=period) deadline+=Math.floor(late/period)*period;
  parentPort.postMessage(1);
});
