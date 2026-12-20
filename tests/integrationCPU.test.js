const test=require('node:test');
const assert=require('node:assert/strict');
const windows={skip:process.platform!=='win32'};

test('the timing probe reads Windows kernel and user time for the running test process',windows,()=>{
  const {readCPU}=require('../src/main/integrationCPU');
  const a=readCPU(process.pid),b=readCPU(process.pid);
  assert.equal(a.pid,process.pid);
  assert.notEqual(a.created,'0');
  assert.equal(a.created,b.created);
  assert(b.system>=a.system && b.user>=a.user);
});
test('process timing validates per-pid counters and rejects changed app membership',windows,()=>{
  const {deltas}=require('../src/main/integrationCPU');
  const sample=(user,pid=2)=>({windows:[{pid,created:'7',user,system:2}]});
  const counters=n=>[{pid:2,cpu:{cumulativeCPUUsage:n}}];
  const all=[counters(2),counters(4)];
  assert.deepEqual(deltas([sample(10),sample(12)],all),[{pid:2,system:0,user:2}]);
  assert.throws(()=>deltas([sample(10),sample(12,4)],all),/membership/);
  assert.throws(()=>deltas([sample(10),sample(9)],all),/regressed/);
  assert.throws(()=>deltas([sample(10),sample(12)],all.reverse()),/regressed/);
});
