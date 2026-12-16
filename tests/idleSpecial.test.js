const test = require('node:test');
const assert = require('node:assert/strict');
const { createIdleSpecial } = require('../src/renderer/pet');

test('Special waits for rest, plays once and rearms on interaction', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  let plays = 0;
  const reset = createIdleSpecial(() => ready, () => plays++);
  reset(true);
  t.mock.timers.tick(180000);
  assert.equal(plays, 0);
  ready = true;
  t.mock.timers.tick(1000);
  t.mock.timers.tick(360000);
  assert.equal(plays, 1);
  reset(true);
  t.mock.timers.tick(179999);
  reset(true);
  t.mock.timers.tick(179999);
  assert.equal(plays, 1);
  t.mock.timers.tick(1);
  assert.equal(plays, 2);
});

test('hiding, disposal or an unsupported model cancels even a deferred Special', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = false;
  const reset = createIdleSpecial(() => ready, () => assert.fail('unexpected Special'));
  reset(true);
  t.mock.timers.tick(180000);
  reset(false);
  ready = true;
  t.mock.timers.tick(360000);
});
