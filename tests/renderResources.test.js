const test = require('node:test');
const assert = require('node:assert/strict');
const PIXI = require('pixi.js');
const { AssetCatalog } = require('../src/main/assetCatalog');
const { createModelCache } = require('../src/renderer/modelCache');
const { createAudioPlayer } = require('../src/renderer/audioPlayer');
const { releaseRendererResources, applySpineTextureClarity } = require('../src/renderer/renderQuality');

test('removing a duplicate drops its renderer references without invalidating the live copy', () => {
  const shared = new PIXI.BaseTexture(undefined, { width: 4, height: 4 });
  const shader = { glPrograms: {} };
  const pixi = { utils: { ProgramCache: { default: shader } } };
  function createRenderer(id) {
    const texture = new PIXI.TextureSystem({});
    texture.gl = { createTexture() { return {}; }, deleteTexture() {} };
    texture.CONTEXT_UID = id;
    texture.initTexture(shared);
    shader.glPrograms[id] = new PIXI.GLProgram({}, {});
    return { texture, CONTEXT_UID: id };
  }

  createRenderer(0);
  for (let i = 1; i <= 100; i++) {
    const renderer = createRenderer(i);
    releaseRendererResources(renderer, pixi);
    renderer.texture.destroy();
  }
  assert.equal(shared.listenerCount('dispose'), 1);
  assert.deepEqual(Object.keys(shared._glTextures), ['0']);
  assert.deepEqual(Object.keys(shader.glPrograms), ['0']);
  assert.ok(shared.valid);
  shared.destroy();
});

test('deploying copies leaves the atlas upload generation unchanged for other renderers', () => {
  const texture = new PIXI.BaseTexture(undefined, { width: 4, height: 4 });
  const asset = { spineAtlas: { pages: [{ baseTexture: texture }] } };
  applySpineTextureClarity(asset, PIXI);
  const first = texture.dirtyId;
  for (let i = 0; i < 8; i++) applySpineTextureClarity(asset, PIXI);
  assert.equal(texture.dirtyId, first);
  texture.destroy();
});

test('a partially parsed model releases child pages and allows retry in the real Pixi loader', async t => {
  t.mock.method(PIXI.settings.ADAPTER, 'getBaseUrl', () => 'file:///test/');
  const loader = new PIXI.Assets.loader.constructor();
  const model = 'arkpet://model/0/002_amiya/model.skel';
  let broken = true;
  const released = [];
  loader.parsers.push({
    test: () => true,
    async load(url) {
      if (url.endsWith('.skel')) {
        await loader.load(url.replace('.skel', '.atlas'));
        if (broken) throw new Error('invalid skeleton');
        return { spineData: {} };
      }
      if (url.endsWith('.atlas')) await loader.load(url.replace('.atlas', '.png'));
      return url;
    },
    unload(url) { released.push(url); },
  });
  const acquire = createModelCache({ loader, load: url => loader.load(url), unload: url => loader.unload(url) });
  await assert.rejects(acquire(model), /invalid skeleton/);
  broken = false;
  const next = await acquire(model);
  assert.equal(released.length, 2);
  assert.equal(Object.keys(loader.promiseCache).length, 3);
  assert.equal(next.url, model);
  next.release();
});

test('switching folders rotates skeleton, atlas and image URLs even for identical filenames', () => {
  const catalog = new AssetCatalog();
  const id = '002_amiya_winter#1';
  const prev = catalog.modelUrl(id, 'model.skel');
  catalog.setRoot('');
  const next = catalog.modelUrl(id, 'model.skel');
  assert.notEqual(next, prev);
  assert.equal(catalog.parseModelPath(new URL(prev).pathname), null);
  for (const name of ['model.skel', 'model.atlas', 'page #2.png']) {
    const child = new URL(encodeURIComponent(name), next);
    assert.equal(child.href, catalog.modelUrl(id, name));
    assert.deepEqual(catalog.parseModelPath(child.pathname), { operatorId: id, fileName: name });
  }
});

test('streamed media releases its source on completion, cancellation and disposal', async t => {
  const played = [];
  const previous = global.Audio;
  global.Audio = class {
    constructor(url) { this.src = url; }
    pause() {}
    async play() { played.push(this); }
    removeAttribute(name) { delete this[name]; }
    load() { this.reset = true; }
  };
  t.after(() => { if (previous) global.Audio = previous; else delete global.Audio; });
  let subscribed = true;
  const player = createAudioPlayer({
    onAudioWake: () => () => { subscribed = false; },
    resolveAlertAudio: () => ({ kind: 'url', url: 'arkpet://audio/cache/sound.mp3' }),
  }, () => ({ soundEnabled: true, soundVolume: 1 }));
  await player.alert('codex');
  played[0].onended();
  await player.alert('codex');
  player.cancelAlert();
  await player.alert('codex');
  player.dispose();
  assert.ok(played.length === 3 && played.every(audio => !audio.src && audio.reset));
  assert.equal(subscribed, false);
});
