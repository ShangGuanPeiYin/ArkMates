const test = require('node:test');
const assert = require('node:assert/strict');
const { behaviorMenu } = require('../src/main/surfaceIpc');
const resolve = require('../src/renderer/resolveAnimations');
const { create, defaults } = require('../src/renderer/routine');

test('manual menu keeps all actions and rejects fallback animations', () => {
  const model = { skeleton: { data: { animations: [
    { name: 'Relax', duration: 2 }, { name: 'Move', duration: 0 },
    { name: 'Special', duration: 2 }, { name: 'Attack', duration: 1 },
  ] } } };
  assert.equal(resolve(model).interact, 'Special');
  const calls = [];
  const menu = behaviorMenu(resolve.available(model), kind => calls.push(kind));
  assert.deepEqual(menu.slice(0, 6).map(i => i.enabled), [true, false, false, false, false, true]);
  menu[5].click();
  menu.at(-1).click();
  assert.deepEqual(calls, ['special', 'auto']);
  model.skeleton.data.animations = ['Idle','B_Move_Loop','Sit','Sleep','Interact','Special']
    .map(name => ({ name, duration: 1 }));
  assert.equal(resolve.available(model).length, 6);
});

test('manual rest overrides automatic switches until its own completion', () => {
  const cfg = { ...defaults, sit: false, sleep: false };
  const r = create(() => .5);
  assert.equal(r.update(0, cfg, true, 'sit'), 'sit');
  assert.equal(r.update(119999, cfg), 'sit');
  assert.equal(r.update(120000, cfg), 'active');
  assert.equal(r.update(130000, cfg, true, 'sleep'), 'sleep');
  assert.equal(r.update(86400000, defaults), 'sleep');
  assert.equal(r.update(86400001, defaults, true), 'active');
  assert.equal(r.update(86400002, cfg, true, 'sleep'), 'sleep');
  assert.equal(r.update(86400003, cfg, true, 'auto'), 'active');
});
