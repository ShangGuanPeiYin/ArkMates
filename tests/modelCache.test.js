const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelCache } = require('../src/renderer/modelCache');
const key = name => 'arkpet://model/' + name + '/model.skel';
const pause = () => new Promise(resolve => setImmediate(resolve));
test('defer alpha handling to texture upload before loading models', () => {
  let preferences;
  createModelCache({ setPreferences(value) { preferences = value; } });
  assert.equal(preferences.preferCreateImageBitmap, false);
});
function fixture(t, opts) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const promiseCache = {},
    unloaded = [],
    loaded = [];
  const assets = {
    loader: {
      promiseCache,
      async unload(keys) {
        for (const k of keys) {
          unloaded.push(k);
          delete promiseCache[k];
        }
      },
    },
    async load(url) {
      loaded.push(url);
      for (const ext of ['skel', 'atlas', 'png', 'extra.png']) promiseCache[url.replace(/skel$/, ext)] = {};
      return { spineData: {}, url };
    },
    async unload(url) {
      unloaded.push(url);
      delete promiseCache[url];
    },
  };
  return {
    assets,
    promiseCache,
    unloaded,
    loaded,
    acquire: createModelCache(assets, { idleMs: 100, ...opts }),
  };
}
test('rapid changes keep the current and recent resource, including extra atlas pages', async t => {
  const { unloaded, acquire, promiseCache } = fixture(t);
  const a = await acquire(key('a%23skin'));
  a.release();
  const b = await acquire(key('b'));
  b.release();
  const c = await acquire(key('c'));
  t.mock.timers.tick(99);
  assert.equal(unloaded.length, 0);
  t.mock.timers.tick(1);
  await pause();
  assert.equal(unloaded.length, 4);
  assert.ok(unloaded.every(u => u.includes('/a%23skin/')));
  assert.equal(Object.keys(promiseCache).length, 8);
  c.release();
});
test('overlapping loads share a lease and cannot evict a displayed model', async t => {
  const { acquire, loaded, unloaded } = fixture(t, { keep: 1, maximum: 2 });
  const [a, a2] = await Promise.all([acquire(key('a')), acquire(key('a'))]);
  a.release();
  a.release();
  const b = await acquire(key('b'));
  b.release();
  const c = await acquire(key('c'));
  await pause();
  assert.deepEqual(loaded, [key('a'), key('b'), key('c')]);
  assert.ok(unloaded.every(u => u.includes('/b/')));
  a2.release();
  t.mock.timers.tick(100);
  await pause();
  assert.equal(unloaded.length, 8);
  assert.ok(!unloaded.includes(key('c')));
  c.release();
});
test('wait for eviction before loading the same address again', async t => {
  const { acquire, assets, loaded } = fixture(t, { keep: 1 });
  const a = await acquire(key('a'));
  const b = await acquire(key('b'));
  let done;
  assets.unload = () =>
    new Promise(resolve => {
      done = resolve;
    });
  a.release();
  t.mock.timers.tick(100);
  const again = acquire(key('a'));
  await pause();
  assert.equal(loaded.length, 2);
  done();
  const lease = await again;
  assert.equal(loaded.length, 3);
  lease.release();
  b.release();
});
test('retry after a failed load', async t => {
  const { acquire, assets } = fixture(t);
  const load = assets.load;
  assets.load = async () => {
    throw new Error('unavailable');
  };
  await assert.rejects(acquire(key('a')), /unavailable/);
  assets.load = load;
  (await acquire(key('a'))).release();
});
