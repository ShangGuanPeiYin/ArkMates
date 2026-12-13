const test = require('node:test');
const assert = require('node:assert/strict');
const { computeRenderResolution, snapToPhysicalPixel, configurePixiClarity,
  applySpineTextureClarity, watchDisplayDpr } = require('../src/renderer/renderQuality');

test('resolution doubles display density within the 2–4 budget', () => {
  assert.deepEqual([0.75, 1, 1.25, 1.5, 2, 3].map(computeRenderResolution), [2, 2, 2.5, 3, 4, 4]);
  for (const invalid of [NaN, Infinity, -1, 0, null, undefined, '2']) {
    assert.equal(computeRenderResolution(invalid), 2);
  }
});

test('resting CSS offsets land on the nearest physical pixel, including offscreen positions', () => {
  assert.equal(snapToPhysicalPixel(10.6, 1), 11);
  assert.equal(snapToPhysicalPixel(10.4, 1.5), 16 / 1.5);
  assert.equal(snapToPhysicalPixel(-10.4, 1.5), -16 / 1.5);
  assert.equal(snapToPhysicalPixel(10.7, 2), 10.5);
  assert.equal(snapToPhysicalPixel(10.7, NaN), 11);
});

const pixi = () => ({
  settings: {}, ENV: { WEBGL2: 2 }, BaseTexture: { defaultOptions: { wrapMode: 1 } },
  MIPMAP_MODES: { ON: 2 }, SCALE_MODES: { LINEAR: 1 },
});
const filters = { mipmap: 2, scaleMode: 1, anisotropicLevel: 4 };

test('Pixi prefers WebGL 2 with NPOT mipmaps and preserves unrelated texture defaults', () => {
  const PIXI = pixi();
  configurePixiClarity(PIXI);
  assert.equal(PIXI.settings.PREFER_ENV, 2);
  assert.deepEqual(PIXI.BaseTexture.defaultOptions, { wrapMode: 1, ...filters });
});

test('Spine atlas overrides are corrected before updating each valid page', () => {
  const PIXI = pixi();
  const updates = [];
  function page() {
    return { baseTexture: { mipmap: 1, scaleMode: 0, update() {
      const { update, ...style } = this;
      updates.push(style);
    } } };
  }
  applySpineTextureClarity(null, PIXI);
  applySpineTextureClarity({ spineAtlas: { pages: [page(), null, {}, page()] } }, PIXI);
  assert.deepEqual(updates, [filters, filters]);
});

test('DPR changes rebind to the new monitor and cleanup detaches the latest listener', () => {
  const queries = [];
  const display = { devicePixelRatio: 1, matchMedia(media) {
    const query = new EventTarget();
    queries.push({ media, query });
    return query;
  } };
  const seen = [];
  const stop = watchDisplayDpr(dpr => seen.push(dpr), display);
  const fire = i => queries[i].query.dispatchEvent(new Event('change'));
  display.devicePixelRatio = 1.5;
  fire(0);
  fire(0);
  display.devicePixelRatio = 1;
  fire(1);
  stop();
  fire(2);
  assert.deepEqual(seen, [1.5, 1]);
  assert.deepEqual(queries.map(q => q.media), ['(resolution: 1dppx)', '(resolution: 1.5dppx)', '(resolution: 1dppx)']);
});
