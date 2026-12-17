const test = require('node:test');
const assert = require('node:assert/strict');
const { createFullscreenWatch, createFullscreenDisplayWatch } = require('../src/main/fullscreenPets');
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

test('per-display full-screen state enters immediately and removes after two misses', async t => {
  const timers = [];
  t.mock.method(global, 'setTimeout', fn => {
    const timer = { fn, unref() { return this; } };
    timers.push(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => { if (timer) timer.cancelled = true; });
  const changes = [];
  let full = [1];
  const watch = createFullscreenDisplayWatch(value => changes.push(value), () => ({ displays: full, unknown: [] }));
  const tick = () => timers.at(-1).fn();
  await watch.enable(true);
  assert.deepEqual(changes, [[1]]);
  await tick();
  assert.deepEqual(changes, [[1]]);
  full = [1, 2];
  await tick();
  assert.deepEqual(changes, [[1], [1, 2]]);
  full = [2];
  await tick();
  assert.deepEqual(changes, [[1], [1, 2]]);
  await tick();
  assert.deepEqual(changes, [[1], [1, 2], [2]]);
  full = [2, 3];
  await tick();
  assert.deepEqual(changes, [[1], [1, 2], [2], [2, 3]]);
  watch.stop();
  assert.equal(timers.at(-1).cancelled, true);
});

test('per-display probe failures preserve the last confirmed state', async t => {
  const timers = [];
  t.mock.method(global, 'setTimeout', fn => {
    const timer = { fn, unref() { return this; } };
    timers.push(timer);
    return timer;
  });
  t.mock.method(global, 'clearTimeout', timer => { if (timer) timer.cancelled = true; });
  const changes = [];
  let full = [1];
  let fail = false;
  const watch = createFullscreenDisplayWatch(value => changes.push(value), () => {
    if (fail) throw new Error('probe failed');
    return { displays: full, unknown: [] };
  });
  const tick = () => timers.at(-1).fn();
  await watch.enable(true);
  assert.deepEqual(changes, [[1]]);
  fail = true;
  await tick();
  await tick();
  assert.deepEqual(changes, [[1]]);
  fail = false;
  full = [];
  await tick();
  await tick();
  assert.deepEqual(changes, [[1], []]);
  watch.stop();
});

test('a partial Space sample resets only the unresolved display exit counter', async t => {
  let tick;
  t.mock.method(global, 'setTimeout', fn => {
    tick = fn;
    return { unref() { return this; } };
  });
  t.mock.method(global, 'clearTimeout', () => {});
  const changes = [];
  let state = { displays: [1, 2], unknown: [] };
  const watch = createFullscreenDisplayWatch(value => changes.push(value), () => state);
  await watch.enable(true);
  state = { displays: [], unknown: [] };
  await tick();
  state = { displays: [], unknown: [1] };
  await tick();
  await tick();
  assert.deepEqual(changes, [[1, 2], [1]]);
  state = { displays: [], unknown: [] };
  await tick();
  assert.equal(changes.length, 2);
  await tick();
  assert.deepEqual(changes.at(-1), []);
  watch.stop();
});
