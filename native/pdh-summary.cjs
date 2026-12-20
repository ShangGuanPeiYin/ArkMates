// Count only OS records inside the measured interval with matching process
// membership. Counter samples are not per-frame GPU timestamp queries.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.realpathSync(process.argv[2]);
assert.equal(path.dirname(dir),fs.realpathSync('out'));
assert.match(path.basename(dir),/^full-ab-[\w-]+$/);
const rows=JSON.parse(fs.readFileSync(path.join(dir,'results.json')));
const records=new Map();
for(const line of fs.readFileSync(path.join(dir,'pdh.tsv'),'utf8').trim().split(/\r?\n/).slice(1)) {
  const [time,pid,name,value,instance]=line.split('\t');
  if(!records.has(+time)) records.set(+time,{ids:new Set(),data:[]});
  const sample=records.get(+time);
  if(name==='process') sample.ids.add(+pid);
  else sample.data.push({pid:+pid,name,value:+value,instance});
}
function summarize(values) {
  const valid=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return valid.length?{count:valid.length,median:valid[Math.floor((valid.length-1)/2)],max:valid.at(-1)}:null;
}
function point(sample) {
  const sum=name=>{
    const numbers=sample.data.filter(e=>e.name===name).map(e=>e.value);
    return numbers.length?numbers.reduce((a,b)=>a+b,0):null;
  };
  const mib=n=>n===null?null:n/1048576;
  const engines={};
  for(const e of sample.data.filter(e=>e.name==='engine')) {
    const key=e.instance.replace(/^pid_\d+_/,'');
    engines[key]=(engines[key]||0)+e.value;
  }
  return {dedicated:mib(sum('dedicated')),shared:mib(sum('shared')),
    busiest:Object.keys(engines).length?Math.max(...Object.values(engines)):null,
    engines:Object.fromEntries(Object.entries(engines).filter(([,n])=>n>0))};
}
const summary=rows.map(row=>{
  const frames=JSON.parse(fs.readFileSync(path.join(row.run,'frames.json')));
  const ids=frames.samples[0].windows.map(p=>p.pid);
  for(const frame of frames.samples) assert.deepEqual(frame.windows.map(p=>p.pid).sort(),[...ids].sort());
  const samples=[];
  let mismatched=0,previous=false;
  for(const [time,sample] of records) {
    if(time<frames.samples[0].time || time>frames.samples.at(-1).time) continue;
    if(ids.length!==sample.ids.size || ids.some(pid=>!sample.ids.has(pid))) {
      mismatched++; previous=false; continue;
    }
    const value=point(sample);
    // Utilization describes an interval, so both ends must be in the
    // measured window. Memory counters are instantaneous.
    if(!previous) { value.busiest=null; value.engines={}; }
    samples.push({time,...value});
    previous=true;
  }
  const fields=Object.fromEntries(['dedicated','shared','busiest'].map(k=>[k,summarize(samples.map(s=>s[k]))]));
  console.log(row.item,row.side,samples.length,mismatched,...Object.values(fields).map(v=>v?.median.toFixed(2)??'unavailable'));
  return {item:row.item,side:row.side,ids,run:row.run,mismatched,samples,...fields};
});
fs.writeFileSync(path.join(dir,'pdh.json'),JSON.stringify(summary,null,2));
assert(summary.every(row=>row.samples.length>0),'Some samples did not match the application PID set');
