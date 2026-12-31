const test = require('node:test');
const assert = require('node:assert/strict');
const { adjustment, action, viewport } = require('../src/renderer/furniturePreview');
const Furniture = require('../src/furniture');
const { fit } = require('../src/renderer/furnitureView');
const { sleepingHead, prepareSleepPose } = require('../src/renderer/restPose');

test('single-item preview uses the desktop sleep helpers and requires a real positive-duration clip', () => {
  const desktop = require('../src/renderer/pet');
  assert.equal(desktop.prepareSleepPose, prepareSleepPose);
  assert.equal(desktop.sleepingHead, sleepingHead);
  const clips = [{ name: 'SIT', duration: 1 }, { name: 'Sleep', duration: 0 }];
  const fallback = action(clips, 'sleep');
  assert.equal(fallback.name, 'SIT');
  assert.match(fallback.message, /保持坐姿/);
  assert.equal(action([{ name: 'SitDown', duration: 1 }], 'sit').name, undefined);
  assert.equal(action([], 'sleep').name, undefined);
  clips.push({ name: 'sLeEp', duration: .8 });
  assert.deepEqual(action(clips, 'sleep'), { name: 'sLeEp', phase: 'sleep' });
});

test('dragging in either facing saves the original canvas coordinates and respects bounds', () => {
  assert.deepEqual(adjustment('sit', false, .2, -.1), { seat: 0 });
  assert.deepEqual(adjustment('sit', true, .4, 1.1), { seat: 1 });
  assert.deepEqual(adjustment('sleep', false, .75, .42), { pillow: .75, bed: .42 });
  assert.deepEqual(adjustment('sleep', true, .25, .42), { pillow: .75, bed: .42 });
  assert.deepEqual(adjustment('sleep', true, 1.4, 1.2), { pillow: .1, bed: 1 });
  assert.deepEqual(adjustment('sleep', false, 1.4, -.2), { pillow: .9, bed: 0 });
});

test('shrinking the preview preserves both actor contacts and keeps the full image visible', () => {
  const item = { width: 330, seats: 2, seat: .52, bed: .46, pillow: .22, ratio: 2.2 };
  const size = Furniture.dimensions(item, 1);
  for (const flip of [true, false]) {
    for (const width of [260, 550]) {
      const bounds = { left: -55, right: 55, top: -255, bottom: 30, base: 0 };
      const scene = viewport(width, 238, size, bounds, .62, item.seat);
      assert.ok(scene.width <= width - 32 && scene.height <= 238 - 36);
      for (const slot of Furniture.slots(item)) {
        const center = ((flip ? 1 - slot : slot) - .5) * size.width;
        const pose = fit({ item, slot, phase: 'sit', fixed: true, flip, ...size, dx: -center, dy: 0 },
          bounds, 1, .62, -180, 180, 396, 0);
        const x = scene.x + (center + pose.x) * scene.zoom;
        assert.ok(Math.abs(x - (width / 2 + center * scene.zoom)) < 1e-6);
        assert.ok(Math.abs(pose.lift * scene.zoom - scene.height * (1 - item.seat)) < 1e-6);
      }
    }
  }
});

test('the four furniture panels form a separate tab list, with pose helpers available on both surfaces', () => {
  const path = require('node:path');
  const fs = require('node:fs');
  const read = name => fs.readFileSync(path.join(__dirname, '../src/renderer', name), 'utf8');
  const html = read('settings.html');
  const desk = html.match(/<main id="furniture-desk"[^>]*>([\s\S]*?)<\/main>/)[1];
  const buttons = [...desk.matchAll(/<button id="furniture-tab-(\w+)" role="tab" aria-controls="furniture-(\w+)"/g)];
  assert.deepEqual(buttons.map(m => m[1]), ['prefs', 'gallery', 'room', 'calibration']);
  for (const [, key, target] of buttons) {
    assert.equal(key, target);
    assert.match(desk, new RegExp('<section id="furniture-' + key + '"[^>]*aria-labelledby="furniture-tab-' + key + '"'));
  }
  for (const [surface, script] of [[html, './furniturePreview.js'], [read('pet.html'), './pet.js']]) {
    const scripts = [...surface.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    for (const required of ['./restPose.js', './animationPatches.js', './furnitureView.js']) {
      assert.ok(scripts.includes(required) && scripts.indexOf(required) < scripts.indexOf(script));
    }
  }
});

test('late model loads and clip switches cannot hide the canvas or release an active outfit', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const scene = require.resolve('../src/renderer/furniturePreview');
  const layers = [];
  class Element {
    constructor() {
      this.style = {};
      this.classList = { toggle() {} };
      this.clientWidth = 450;
      this.clientHeight = 250;
      this.isConnected = true;
    }
    append() {}
    insertBefore() {}
    addEventListener() {}
    setAttribute() {}
    getAttribute() {}
    removeAttribute() {}
    replaceChildren(child) { child.parentNode = this; }
    remove() { this.parentNode = null; }
  }
  const { promise, resolve } = Promise.withResolvers();
  const leases = new Set();
  const canvas = new Element();
  const context = {
    module: {}, document: { createElement: () => new Element() }, console,
    window: { arkPet: { getOperatorAssets: async id => ({ id, skelUrl: id }) } },
    ResizeObserver: class { observe() {} disconnect() {} },
    renderQuality: { computeRenderResolution: () => 1, applySpineTextureClarity() {}, releaseRendererResources() {} },
    PetAnimationPatches: { apply: data => ({ data }) },
    prepareSleepPose() {}, sleepingHead() {}, resolveAnimations: () => ({}),
    Furniture, FurnitureView: { fit, measure: () => null },
    PIXI: {
      Application: class {
        view = canvas;
        screen = { width: 450, height: 250 };
        renderer = { events: { setTargetElement() {} } };
        ticker = {};
        stage = { addChild: actor => layers.push(actor), removeChild: actor => layers.splice(layers.indexOf(actor), 1) };
        start() {} stop() {} destroy() {}
      },
      spine: { Spine: class {
        state = { setAnimation: (_, clip) => { this.clip = clip; } };
        scale = { set() {} }; position = { set: x => { this.x = x; } };
        update() {} destroy() {}
      } },
    },
  };
  vm.runInNewContext(fs.readFileSync(scene, 'utf8'), context);
  const preview = context.module.exports.create(async id => {
    if (id === 'old') await promise;
    leases.add(id);
    const animations = ['Sit', 'Sleep'].map(name => ({ name, duration: 1 }));
    return { resource: { spineData: { animations } }, release: () => leases.delete(id) };
  });
  const host = new Element();
  const item = { id: 'seat', back: 'local', width: 300, seats: 2, seat: .52, bed: .46, pillow: .22 };
  const display = (operatorId, phase) => preview.show(host, { cfg: { operatorId }, item, phase, pair: true });
  const flush = () => new Promise(done => setImmediate(done));
  display('old', 'sit');
  await flush();
  display('new', 'sit');
  await flush();
  assert.equal(canvas.hidden, false);
  assert.deepEqual(layers.map(actor => actor.clip), ['Sit', 'Sit']);
  resolve();
  await flush();
  assert.deepEqual([...leases], ['new']);
  preview.show(host, { cfg: { operatorId: 'new' }, item, phase: 'sit', pair: false, slot: .72 });
  assert.equal(layers.length, 1);
  assert.ok(layers[0].x > 225);
  preview.show(host, { cfg: { operatorId: 'new' }, item, phase: 'sit', pair: false, slot: .72, flip: true });
  assert.ok(layers[0].x < 225);
  display('new', 'sleep');
  assert.equal(canvas.hidden, false);
  assert.deepEqual(layers.map(actor => actor.clip), ['Sleep']);
  preview.destroy();
  assert.equal(leases.size, 0);
  assert.equal(layers.length, 0);
});
