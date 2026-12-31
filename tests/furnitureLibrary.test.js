const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const Furniture = require('../src/furniture');
const { FurnitureLibrary, inspect } = require('../src/main/furnitureLibrary');
const furnitureConfig = require('../src/main/furnitureConfig');
const { ConfigStore } = require('../src/main/configStore');
const { registerFurnitureIpc } = require('../src/main/furnitureIpc');

const chair = 'furni_s1_comchair_01';
const bed = 'furni_s1_bed_01';
const sofa = 'furni_s1_sofa_01';
const png = fs.readFileSync(path.join(__dirname, '../assets/icon.png'));
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-furniture-'));
  const dir = path.join(tmp, 'library');
  const src = path.join(tmp, 'source');
  fs.mkdirSync(src);
  const library = new FurnitureLibrary(dir);
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return { library, src, dir, tmp, write(name, bytes) {
    const file = path.join(src, name);
    fs.writeFileSync(file, bytes);
    return file;
  }, item: id => library.items().find(row => row.id === id) };
}

test('catalog preserves the distinct bedding/sofa types and ships only metadata', t => {
  const { library, item } = fixture(t);
  const rows = library.items();
  assert.equal(new Set(rows.map(r => r.id.toLowerCase())).size, 193);
  assert.deepEqual(['bed', 'sofa', 'chair'].map(k => rows.filter(r => r.kind === k).length), [49,49,95]);
  assert.ok(rows.every(r => /^furni_\w+$/.test(r.id) && !r.back && !r.front && r.theme && r.name));
  assert.equal(item('furni_tailorShop_sofa_01').kind, 'bed');
  assert.equal(item(chair).sleep, false);
  assert.equal(item(bed).sleep, true);
  assert.deepEqual(Furniture.slots(item(sofa)), [.28,.72]);
  const custom = Furniture.item(item(sofa), { tuning: [{ id:sofa, seats:1, width:100, pillow:.7 }] });
  assert.deepEqual(Furniture.slots(custom), [.5]);
  assert.equal(custom.pillow, .7);
  assert.deepEqual(Furniture.dimensions({ ...custom, ratio:.5 }, 2), { width:130, height:260 });
  assert.equal(item(sofa).seats, 2);
});

test('new and legacy profiles start with random follow furniture and preserve explicit choices', t => {
  const file = path.join(fixture(t).tmp, 'config.json');
  const expected = { ...Furniture.defaults, enabled:true, mode:'follow', sit:'random', sleep:'random' };
  assert.deepEqual(Furniture.preferences(new ConfigStore(file).getAll()), expected);
  fs.writeFileSync(file, JSON.stringify({ pets:[{ id:'a' }, { id:'b' }] }));
  const store = new ConfigStore(file);
  assert.deepEqual(store.data.furnitureDefaults, expected);
  assert.deepEqual(Furniture.preferences(store.getAll(), 'b'), expected);
  store.update({ furnitureDefaults:{ enabled:false, sit:'favorites', sleep:bed } });
  store.updatePet('b', { furniture:{ enabled:true, sit:chair } });
  const saved = new ConfigStore(file).getAll();
  assert.deepEqual(Furniture.preferences(saved, 'a'), { ...expected, enabled:false, sit:'favorites', sleep:bed });
  assert.deepEqual(Furniture.preferences(saved, 'b'), { ...expected, sit:chair, sleep:bed });
});

test('global settings, local reset, photos and occupied seats are independent of saved config', t => {
  const { tmp } = fixture(t);
  const file = path.join(tmp, 'config.json');
  const store = new ConfigStore(file);
  assert.deepEqual(Furniture.preferences(store.getAll()), Furniture.defaults);
  const p = store.data.pets[0];
  store.update({ pets:[p, { ...p, id:'other' }], furnitureDefaults:{ enabled:true, sleep:bed, scale:2 },
    furnitureRoom:{ favorites:[bed, bed, 'missing'], tuning:[{ id:chair, width:10, pillow:2, back:'remote', sleep:true }],
      placements:[{ key:'left', id:chair, x:1.2, display:'-5', takenBy:'other' },
        { key:'left', id:sofa }, {key:'bad path',id:chair}, {key:'missing',id:'fake'}] } });
  store.updatePet('other',{furniture:{enabled:false, mode:'fixed', sit:chair}});
  assert.equal(Furniture.preferences(store.getAll(),'other').mode,'fixed');
  assert.equal(Furniture.preferences(store.getAll('other'),'other').enabled,false);
  assert.equal(Furniture.preferences(store.getAll()).enabled,true);
  store.updatePet('other',{furniture:{enabled:null, mode:null}});
  const cfg = new ConfigStore(file).getAll('other');
  assert.deepEqual(cfg.furniture,{sit:chair});
  assert.deepEqual(Furniture.preferences(cfg,'other'),{...Furniture.defaults,enabled:true,scale:1.5,sit:chair,sleep:bed});
  assert.deepEqual(cfg.furnitureRoom, { favorites:[bed], tuning:[{ id:chair, width:80, pillow:.9, sleep:true }],
    placements:[{key:'left', id:chair, x:1, scale:1, flip:false, display:'-5'}] });
  const dirty = { placements:Array.from({length:40}, (_,i)=>({key:String(i),id:bed})) };
  assert.equal(furnitureConfig.room(dirty).placements.length,24);
  assert.deepEqual(furnitureConfig.preferences({ mode:'unknown',enabled:1,sit:'file:///etc',opacity:NaN }),{});
});

test('import preserves selected files, handles paired layers, cache reloads and obsolete URLs', async t => {
  const { library, dir, item, write } = fixture(t);
  const source = write('chosen.png',png);
  await assert.rejects(library.put(chair, 'front', source), /底图/);
  await library.put(chair,'back',source);
  await library.put(chair,'front',source);
  assert.ok(item(chair).front);
  const url = new URL(item(chair).back);
  const r = await library.response(url);
  assert.equal(r.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
  await assert.rejects(library.put(chair,'front',write('different.webp',webp)),/相同/);
  const loaded = new FurnitureLibrary(dir);
  assert.ok(loaded.items().find(row=>row.id===chair).front);
  await library.put(chair,'back',source);
  assert.notEqual(item(chair).back, url.href);
  assert.equal((await library.response(url)).status,404);
  await library.remove(chair,'back');
  assert.equal(item(chair).front,'');
  assert.equal(item(chair).back,'');
  assert.deepEqual(fs.readFileSync(source),png);
  assert.deepEqual(fs.readdirSync(dir),[]);
});

test('resizing a back clears only the incompatible cached front and allows a new pair', async t => {
  const { library, item, write, dir, src } = fixture(t);
  const back = write('back.png',png);
  const front = write('front.png',png);
  const replacement = write(chair+'.back.webp',webp);
  await library.put(chair, 'back', back);
  await library.put(chair, 'front', front);
  const old = new URL(item(chair).front);
  await library.put(chair, 'back', replacement);
  assert.equal((await library.response(old)).status, 404);
  assert.deepEqual(fs.readdirSync(dir), [chair+'.back']);
  assert.deepEqual(fs.readFileSync(front), png);
  await library.put(chair, 'back', back);
  assert.equal(item(chair).front, '');
  write(chair+'.front.webp',webp);
  assert.match(await library.folder(src), /已导入 2 张/);
  assert.ok(item(chair).front);
});

test('bulk import matches case-insensitive IDs, isolates invalid files and noncatalog rows', async t => {
  const { src, library, item, write } = fixture(t);
  write('FURNI_S1_BED_01.back.PNG',png);
  write(bed+'.front.png',png);
  write(sofa+'.webp',webp);
  write(chair+'.png',Buffer.from('<html>'));
  write('other.png',png);
  assert.match(await library.folder(src), /导入 3 张图片，失败 1 件/);
  assert.ok(item(bed).front);
  assert.equal(item(chair).back,'');
  const r = await library.response(new URL(item(sofa).back));
  assert.equal(r.headers.get('content-type'),'image/webp');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),webp);
  await library.remove(bed,'front');
  assert.ok(item(bed).back);
  assert.equal(item(bed).front,'');
});

test('cache only accepts bounded images, registered routes and ordinary local files', async t => {
  const { library, item, write, dir } = fixture(t);
  const src = write('valid.png',png);
  await assert.rejects(library.put('../escape','back',src));
  await assert.rejects(library.remove(sofa,'../escape'));
  await assert.rejects(library.put(bed,'back',write('bad.png',png.subarray(0,45))));
  const oversized = Buffer.from(png);
  oversized.writeUInt32BE(8192,16);
  assert.throws(()=>inspect(oversized));
  assert.throws(()=>inspect(webp.subarray(0,30)));
  await library.put(chair,'back',src);
  const url = new URL(item(chair).back);
  for (const name of ['../invalid','front','constructor','back/extra']) {
    assert.equal((await library.response(new URL(url.href.replace('/back?', '/'+name+'?')))).status,404);
  }
  if (process.platform !== 'win32') {
    const link = write('link','');
    fs.unlinkSync(link);
    fs.symlinkSync(src,link);
    await assert.rejects(library.put(sofa,'back',link));
    const dest = path.join(dir,chair+'.back');
    fs.unlinkSync(dest);
    fs.symlinkSync(src,dest);
    assert.equal((await library.response(url)).status,404);
    assert.equal(new FurnitureLibrary(dir).items().find(r=>r.id===chair).back,'');
  }
});

test('library rejects animations, missing frames and mismatched WebP canvas dimensions', () => {
  const extended = Buffer.concat([webp.subarray(0,12), Buffer.from('VP8X'), Buffer.alloc(14), webp.subarray(12)]);
  extended.writeUInt32LE(extended.length-8,4);
  extended.writeUInt32LE(10,16);
  assert.deepEqual(inspect(extended), {type:'image/webp',w:1,h:1});
  extended[20] = 2;
  assert.throws(() => inspect(extended));
  extended[20] = 0;
  extended[24] = 1;
  assert.throws(() => inspect(extended), /尺寸/);
  extended.writeUInt32LE(22,4);
  assert.throws(() => inspect(extended.subarray(0,30)), /缺少/);
  const animation = Buffer.concat([png.subarray(0,33), Buffer.alloc(4), Buffer.from('acTL'), Buffer.alloc(4), png.subarray(33)]);
  assert.throws(() => inspect(animation), /静态/);
});

test('truncated cache entries and an inaccessible library leave other features available', async t => {
  const { library, item, dir, write } = fixture(t);
  await library.put(chair, 'back', write('chair.png', png));
  const url = new URL(item(chair).back);
  fs.truncateSync(path.join(dir, chair+'.back'), 45);
  assert.equal((await library.response(url)).status, 404);
  assert.equal(new FurnitureLibrary(dir).items().find(r => r.id === chair).back, '');
  t.mock.method(fs, 'readdirSync', () => { throw Object.assign(new Error('denied'), {code:'EACCES'}); });
  const log = t.mock.method(console, 'warn', () => {});
  const empty = new FurnitureLibrary(dir);
  assert.ok(empty.items().every(row => !row.back));
  assert.equal(log.mock.calls[0].arguments[1],'EACCES');
});

test('library IPC restricts file pickers to the settings main frame and preview to the active pet', async t => {
  const { library, write } = fixture(t);
  const file = write('local.png',png);
  const win = { isDestroyed:()=>false,webContents:{mainFrame:{}} };
  const event = { sender:win.webContents,senderFrame:win.webContents.mainFrame };
  const display = {id:12, workArea:{ width:1000,height:800 }};
  const calls=[];
  const pet = {layer:{isVisible:()=>true},send:(...args)=>calls.push(args)};
  let ipc;
  const manager={active:pet,instances:new Map([['p',pet]]),furniture:{refresh:()=>calls.push('refresh')}};
  registerFurnitureIpc({handle: (name,handler)=>{assert.equal(name,'furniture:library');ipc=handler;}},{
    manager,library,screen:{getPrimaryDisplay:()=>display,getAllDisplays:()=>[display]},settings:()=>win,
    dialog:{showOpenDialog:async()=>({filePaths:[file]}),showMessageBox:async()=>({response:0})},
  });
  await assert.rejects(ipc({},'list'));
  await assert.rejects(ipc({...event,senderFrame:{}},'import',chair,'back'));
  await assert.rejects(ipc(event,'preview','other','sit'));
  const checked=await ipc(event,'import',chair,'back');
  assert.equal(checked.items.find(i=>i.id===chair).back,'');
  assert.equal(checked.review.rows[0].file,'local.png');
  const result=await ipc(event,'confirm',checked.review.token,[checked.review.rows[0].key]);
  assert.ok(result.items.find(i=>i.id===chair).back);
  assert.equal(result.displays[0].id,'12');
  assert.ok(result.displays[0].primary);
  assert.match((await ipc(event,'remove',chair,'back')).message,/已取消/);
  await ipc(event,'preview','p','sleep');
  assert.deepEqual(calls,['refresh',['furniture:reload'],['pet:behavior','sleep']]);
});
