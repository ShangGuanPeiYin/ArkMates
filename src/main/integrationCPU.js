// Only used by the hidden Windows integration benchmark. Sample the same
// kernel/user clock for Chromium and the companion renderer, by PID.
const assert=require('node:assert/strict');
const koffi=require('koffi');
const kernel=koffi.load('kernel32.dll');
const open=kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
const times=kernel.func('int __stdcall GetProcessTimes(uintptr_t, uint64_t *, uint64_t *, uint64_t *, uint64_t *)');
const close=kernel.func('int __stdcall CloseHandle(uintptr_t)');
function readCPU(pid) {
  const handle=open(0x1000,0,pid); // PROCESS_QUERY_LIMITED_INFORMATION
  assert(handle,'OpenProcess failed for PID '+pid);
  try {
    const [created,end,system,user]=Array.from({length:4},()=>new BigUint64Array(1));
    assert(times(handle,created,end,system,user),'GetProcessTimes failed for PID '+pid);
    return {pid,created:String(created[0]),system:Number(system[0])/1e4,user:Number(user[0])/1e4};
  } finally { close(handle); }
}
function deltas(samples,all) {
  const byPID=rows=>new Map(rows.map(p=>[p.pid,p]));
  const ids=rows=>rows.map(p=>p.pid).sort((a,b)=>a-b);
  const initial=ids(all[0]);
  assert.equal(new Set(initial).size,initial.length);
  for (let i=0;i<samples.length;i++) {
    assert.deepEqual(ids(samples[i].windows),initial,'Windows process membership changed');
    assert.deepEqual(ids(all[i]),initial,'Application process membership changed');
    if(!i) continue;
    const prev=byPID(samples[i-1].windows),previous=byPID(all[i-1]);
    for(const p of samples[i].windows) {
      const last=prev.get(p.pid);
      assert.equal(p.created,last.created,'PID was reused');
      assert(p.system>=last.system && p.user>=last.user,'GetProcessTimes regressed for '+p.pid);
    }
    for(const p of all[i])
      assert(p.cpu.cumulativeCPUUsage>=previous.get(p.pid).cpu.cumulativeCPUUsage,
        'Application cumulative CPU regressed for '+p.pid);
  }
  const start=byPID(samples[0].windows);
  return samples.at(-1).windows.map(p=>({pid:p.pid,system:p.system-start.get(p.pid).system,
    user:p.user-start.get(p.pid).user}));
}
module.exports={readCPU,deltas};
