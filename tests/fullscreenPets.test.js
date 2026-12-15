const test = require('node:test');
const assert = require('node:assert/strict');
const { createFullscreenWatch } = require('../src/main/fullscreenPets');
const { normalizeConfig } = require('../src/main/configStore');

test('auto-hide is opt-in and independent of manually hidden pets', () => {
  assert.equal(normalizeConfig({}).hideOnFullscreen, false);
  assert.equal(normalizeConfig({ hideOnFullscreen: 'false' }).hideOnFullscreen, false);
  const cfg = normalizeConfig({ hideOnFullscreen: true, pets: [{ id: 'a', visible: false }] });
  assert.equal(cfg.hideOnFullscreen, true);
  assert.equal(cfg.pets[0].visible, false);
});

test('debounces brief focus loss, disables immediately and ignores late probe results', async t => {
  const timers = [];
  t.mock.method(global, 'setTimeout', fn => {
    const timer = { fn, unref() { return this; } };
    timers.push(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => { if (timer) timer.cancelled = true; });
  const changes = [];
  let full = true;
  const watch = createFullscreenWatch(value => changes.push(value), () => full);
  const tick = () => timers.at(-1).fn();
  await watch.enable(true);
  await tick();
  full = false;
  await tick();
  full = true;
  await tick();
  assert.deepEqual(changes, [true]);
  full = false;
  await tick();
  await tick();
  full = true;
  await tick();
  watch.enable(false);
  assert.equal(timers.at(-1).cancelled, true);
  assert.deepEqual(changes, [true, false, true, false]);
  let resolve;
  full = new Promise(done => { resolve = done; });
  const pending = watch.enable(true);
  watch.stop();
  resolve(true);
  await pending;
  assert.equal(changes.length, 4);
});
