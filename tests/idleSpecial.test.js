const test = require('node:test');
const assert = require('node:assert/strict');
const { createIdleSpecial } = require('../src/renderer/pet');

test('Special waits for rest, plays once and rearms on interaction', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  let plays = 0;
  const reset = createIdleSpecial(() => ready, () => plays++);
  reset(true);
  t.mock.timers.tick(30000);
  assert.equal(plays, 0);
  ready = true;
  t.mock.timers.tick(1000);
  t.mock.timers.tick(360000);
  assert.equal(plays, 1);
  reset(true);
  t.mock.timers.tick(29999);
  reset(true);
  t.mock.timers.tick(29999);
  assert.equal(plays, 1);
  t.mock.timers.tick(1);
  assert.equal(plays, 2);
});

test('hiding, disposal or an unsupported model cancels even a deferred Special', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  const reset = createIdleSpecial(() => ready, () => assert.fail('unexpected Special'));
  reset(true);
  t.mock.timers.tick(30000);
  reset(false);
  ready = true;
  t.mock.timers.tick(360000);
});

test('changing the delay replaces the old countdown immediately', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let plays = 0;
  const reset = createIdleSpecial(() => true, () => plays++);
  reset(true);
  t.mock.timers.tick(29000);
  reset(true, 5);
  t.mock.timers.tick(4999);
  assert.equal(plays, 0);
  t.mock.timers.tick(1);
  assert.equal(plays, 1);
});

test('idle delay defaults to 30 seconds and persists independently per pet', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { ConfigStore } = require('../src/main/configStore');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ark-idle-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const store = new ConfigStore(file);
  store.update({ pets: [{ id: 'one' }, { id: 'two' }] });
  store.updatePet('one', { idleSpecialSeconds: 9 });
  const reloaded = new ConfigStore(file);
  assert.equal(reloaded.getAll('one').idleSpecialSeconds, 9);
  assert.equal(reloaded.getAll('two').idleSpecialSeconds, 30);
  for (const [input, expected] of [[0, 1], [9999, 3600], [null, 30]]) {
    store.updatePet('one', { idleSpecialSeconds: input });
    assert.equal(store.getAll('one').idleSpecialSeconds, expected);
  }
});
