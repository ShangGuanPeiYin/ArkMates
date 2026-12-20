const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { deflateSync, crc32 } = require('node:zlib');

const binary=path.join('out',process.env.ARK_TRIAL||'native','ArkMatesNative.exe');
function fixtures(root,set='repeat') {
  const keys=['002_amiya', '003_kalts_boc#6', '1019_siege2_epoque#50', '1028_texas2_epoque#36',
    '10003_trwlpl', '1258_durman'];
  if(set==='distinct') keys.push('009_12fce','010_chen','017_huang','101_sora','1011_lava2','1012_skadi2');
  return keys.map((key,i) => {
    const dir = path.join(root, (i===4 || i===5) ? 'models_enemies' : 'models', key);
    return path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.atlas')));
  });
}
function native(args,executable=binary) {
  const value=flag=>Number(args[args.indexOf(flag)+1]);
  const timeout=120000+(args.includes('--bench') ? Math.ceil(2000*value('--frames')/value('--fps')) : 0);
  const result = spawnSync(executable,args,{windowsHide:true,encoding:'utf8',timeout});
  if (result.error) throw result.error;
  assert.equal(result.status,0,result.stdout + result.stderr);
  return result.stdout;
}
function png(file, width, height, pixels) {
  const block = (type, data) => {
    const bytes = Buffer.alloc(data.length+12);
    bytes.writeUInt32BE(data.length);
    bytes.write(type,4);
    data.copy(bytes,8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4);
    return bytes;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header[8]=8;
  header[9]=6;
  const rows = Buffer.alloc(height*(width*4+1));
  for (let y=0; y<height; y++) {
    for (let x=0; x<width; x++) {
      const i=(y*width+x)*4, dest=i+y+1, a=pixels[i+3];
      if (a) for (let k=0;k<3;k++) rows[dest+k]=Math.min(255,Math.round(pixels[i+2-k]*255/a));
      rows[dest+3]=a;
    }
  }
  fs.writeFileSync(file,Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),block('IHDR',header),
    block('IDAT',deflateSync(rows)),block('IEND',Buffer.alloc(0))]));
}

function smoke(root) {
  const models=fixtures(root);
  const previous = [];
  for (const seconds of [0,0.375]) {
    const dir = 'out/smoke/'+seconds;
    const args = ['--capture',dir,'--seconds',String(seconds), ...models.flatMap(f=>['--atlas',f])];
    const log = native(args);
    console.log(log);
    fs.writeFileSync(path.join(dir,'run.json'),JSON.stringify({args,log},null,2));
    models.forEach((file,id)=>{
      const data=fs.readFileSync(path.join(dir,id+'.bgra'));
      assert.equal(data.length,720*840*4);
      const display=fs.readFileSync(path.join(dir,id+'.display.bgra'));
      assert.equal(display.length,360*420*4);
      let solid=0, clear=0, edge=0;
      for(let i=3;i<display.length;i+=4) {
        if (!display[i]) clear++;
        else if (display[i]>200) solid++;
        else edge++;
      }
      assert.ok(solid>4000 && clear>1000 && edge>100,file);
      if (seconds) assert.ok(!display.equals(previous[id]),'Static pose: '+file);
      previous[id]=display;
      png(path.join(dir,id+'.png'),360,420,display);
    });
  }
}
if (require.main===module) smoke(process.argv[2]);
module.exports={fixtures,native,png,binary};
