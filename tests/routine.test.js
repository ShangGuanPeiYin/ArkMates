const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ConfigStore } = require('../src/main/configStore');
const { create, defaults, clean } = require('../src/renderer/routine');
const time = (h,m=0) => +new Date(2026,10,11,h,m);
test('Sit lifts only the overflow without resizing the pet', () => {
  const { seatedOffset, seatLift } = require('../src/renderer/pet');
  class Point { set(x,y) { this.x=x; this.y=y; } }
  const model = { skeleton:{ getBounds(origin,size) {
    origin.set(-20,-100);
    size.set(100,191);
  }}};
  for (const scale of [.465,.62,.31]) {
    const offset = seatedOffset(model,'Sit',Point);
    const bottom = 396 + 91*scale - seatLift(scale,offset,48);
    assert.ok(bottom > 420 && bottom < 444);
    assert.equal(seatLift(scale,offset,120),0);
    assert.equal(seatLift(scale,0,48),0);
  }
  for (const drop of [147, 370]) {
    assert.equal(seatLift(.465, drop, 48, 24), 0);
    assert.equal(seatLift(.465, drop, 24, 24), 0);
  }
  // Nowell default and iteration#6 with 48 px below the patrol line.
  assert.ok(Math.abs(seatLift(.372,138.868,48) - 4.658896) < 1e-6);
  assert.equal(seatLift(.372,104.566,48),0);
  for (const clip of ['Sleep','Relax',undefined]) assert.equal(seatedOffset(model,clip,Point),0);
  model.skeleton.getBounds = origin => origin.set(0,Infinity);
  assert.equal(seatedOffset(model,'sit',Point),0);
});
test('solo surface covers the taskbar but keeps the logical patrol band unchanged', () => {
  const { surfaceBounds } = require('../src/main/petSurface');
  const screen = {getDisplayNearestPoint:()=>({bounds:{y:-900,height:900}})};
  const band = { x:0, y:-444, width:1440, height:420 };
  assert.deepEqual(surfaceBounds(band,screen),{...band,height:444});
  assert.equal(band.height,420);
  assert.equal(surfaceBounds({...band,y:-800},screen).height,516);
});
test('independent daytime cycles and input reset', () => {
  const a = create(()=>0), b = create(()=>1);
  for (const pet of [a,b]) assert.equal(pet.update(time(10),defaults),'active');
  assert.equal(a.update(time(10,3),defaults),'sit');
  assert.equal(b.update(time(10,3),defaults),'active');
  assert.equal(a.update(time(10,4),defaults),'active');
  assert.equal(b.update(time(10,5),defaults),'sit');
  assert.equal(b.update(time(10,6),defaults,true),'active');
  assert.equal(b.update(time(10,10),defaults),'active');
});
test('cross midnight, wake on interaction, sleep again and wake at morning', () => {
  const pet = create();
  for (const [h,m,state,click] of [[23,25,'active'],[23,30,'active'],[23,32,'sit'],
    [23,33,'sleep'],[24,0,'sleep'],[24,10,'active',true],[24,12,'sit'],
    [24,13,'sleep'],[31,0,'active']]) assert.equal(pet.update(time(h,m),defaults,click),state);
});
test('a late actual seat arrival gets a short mix window without moving the next night or manual commands', () => {
  const pet = create();
  const sleep = time(23,33);
  pet.update(time(23,30), defaults);
  assert.equal(pet.update(time(23,32), defaults), 'sit');
  pet.seated(sleep - 500);
  pet.seated(sleep - 100);
  assert.equal(pet.update(sleep, defaults), 'sit');
  assert.equal(pet.delay(sleep), 2000);
  assert.equal(pet.update(sleep + 2000, defaults), 'sleep');
  assert.equal(pet.update(sleep + 3000, defaults, true), 'active');
  assert.equal(pet.update(sleep + 123000, defaults), 'sit');
  pet.seated(sleep + 123000);
  assert.equal(pet.update(sleep + 123100, defaults, true, 'sleep'), 'sleep');
  assert.equal(pet.update(sleep + 123200, defaults, true, 'auto'), 'active');
});
test('morning resume clears rest and timers honor short remaining deadlines', () => {
  const pet = create(()=>0);
  pet.update(time(10),defaults);
  pet.update(time(10,3)-500,defaults);
  assert.equal(pet.delay(time(10,3)-500),500);
  assert.equal(pet.update(time(23,40),defaults),'sleep');
  assert.equal(pet.update(time(32),defaults),'active');
});
test('editing the sleep delay leaves a sleeping pet asleep', () => {
  const pet = create();
  pet.update(time(23,30),defaults);
  assert.equal(pet.update(time(23,33),defaults),'sleep');
  assert.equal(pet.update(time(23,34),{...defaults,before:9}),'sleep');
});
test('daytime switch does not suppress bedtime, night switch releases sleep', () => {
  const pet = create(), cfg = {...defaults,sit:false};
  pet.update(time(10),cfg);
  assert.equal(pet.update(time(11),cfg),'active');
  assert.equal(pet.update(time(23,32),cfg),'sit');
  assert.equal(pet.update(time(23,33),cfg),'sleep');
  assert.equal(pet.update(time(23,34),{...cfg,sleep:false}),'active');
  assert.deepEqual(clean({active:[7,1],before:0,start:'26:00'}),{});
});
test('legacy settings inherit defaults, overrides persist and null restores inheritance', t => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'routine-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file = path.join(dir,'config.json');
  const store = new ConfigStore(file);
  const id = store.getAll().activePetId;
  store.updatePet(id,{routine:{start:'22:00',active:[4,6]}});
  store.update({routineDefaults:{end:'08:00'}});
  const reload = new ConfigStore(file);
  assert.equal(reload.getAll().routine.start,'22:00');
  assert.equal(reload.getAll().routineDefaults.end,'08:00');
  assert.deepEqual(reload.updatePet(id,{routine:{start:null}}).routine,{active:[4,6]});
});
