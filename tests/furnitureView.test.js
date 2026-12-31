const test = require('node:test');
const assert = require('node:assert/strict');
const { createLayers, requests, requestFor, measure, fit } = require('../src/renderer/furnitureView');

const item = { back: 'arkpet://furniture/a/back', front: 'arkpet://furniture/a/front',
  seat: .6, bed: .4, pillow: .25 };
const plan = { key: 'sofa', item, width: 240, height: 100, flip: false, opacity: .75,
  dx: 0, dy: 0, slot: .5, phase: 'sit', fixed: true };

test('furniture selection uses real clips, keeping sleep timing independent of a seated fallback', () => {
  assert.deepEqual(requestFor('sleep', ['sit', 'move'], true, -1), {
    phase: 'sit', sit: true, sleep: false, move: true, night: true, facing: -1,
  });
  assert.equal(requestFor('sit', ['sleep'], false, 1), null);
  assert.equal(requestFor('sleep', ['sit'], true, 1, 'none'), null);
  assert.equal(requestFor('sleep', ['idle'], true, 1), null);
  assert.equal(requestFor('drop', ['move'], false, 1), null);
  assert.equal(requestFor('drop', ['sleep'], false, 1).phase, 'drop');
});

test('a stop event preserves the idle queue after a one-shot but a sleeping actor can change clips', () => {
  const { keepsLoop } = require('../src/renderer/pet');
  const { Animation, AnimationState, AnimationStateData, SkeletonData } = require('@pixi-spine/runtime-3.8');
  const data = new SkeletonData();
  for (const name of ['Interact', 'Special', 'Relax', 'Sleep', 'Sit']) data.animations.push(new Animation(name, [], 1));
  for (const name of ['Interact', 'Special']) {
    const state = new AnimationState(new AnimationStateData(data));
    state.setAnimation(0, name, false);
    state.addAnimation(0, 'Relax', true, 1);
    assert.equal(keepsLoop('idle', 'idle', state.tracks[0], 'Relax'), true);
    assert.equal(keepsLoop('idle', 'sit', state.tracks[0], 'Sit'), false);
    const seated = state.setAnimation(0, 'Sit', true);
    assert.equal(keepsLoop('sleep', 'sleep', seated, 'Sit'), true);
    assert.equal(keepsLoop('sleep', 'sleep', seated, 'Sleep'), false);
  }
});

test('a cancelled walk and late decode cannot seat an actor or cancel a newer reservation', async () => {
  const phases = [], arrivals = [];
  const walk = Promise.withResolvers(), decode = Promise.withResolvers();
  const seats = requests(async ({ phase }) => {
    phases.push(phase);
    return phase === 'drop' ? walk.promise : plan;
  }, () => decode.promise);
  const arrive = result => arrivals.push(result);
  const first = seats.start({ phase: 'drop' }, arrive);
  assert.equal(seats.pending, true);
  seats.cancel();
  const second = seats.start({ phase: 'sit' }, arrive);
  await Promise.resolve();
  seats.cancel();
  const third = seats.start({ phase: 'sleep' }, arrive);
  walk.resolve(plan);
  decode.resolve(true);
  await Promise.all([first, second, third]);
  assert.deepEqual(arrivals, [plan]);
  assert.equal(seats.pending, false);
  seats.cancel();
  seats.cancel();
  assert.deepEqual(phases, ['drop', 'active', 'sit', 'active', 'sleep', 'active']);
});

test('broken art releases the reservation and falls back, including decoder rejections', async () => {
  for (const check of [async () => false, async () => { throw new Error('decode'); }]) {
    const sent = [], arrivals = [];
    const seats = requests(async ({ phase }) => { sent.push(phase); return plan; }, check);
    await seats.start({ phase: 'sit' }, result => arrivals.push(result));
    assert.deepEqual(sent, ['sit', 'active']);
    assert.deepEqual(arrivals, [null]);
    assert.equal(seats.pending, false);
  }
});

test('a late chat retry only applies to the matching request and expires on wake even after a timeout', async () => {
  const sent = [], arrivals = [];
  const seats = requests(async payload => { sent.push(payload); return null; });
  await seats.start({ phase: 'sleep' }, (plan, code) => arrivals.push(code));
  const timedOut = sent[0].version;
  assert.deepEqual(arrivals, ['rest']);
  assert.ok(seats.isCurrent(timedOut));
  seats.cancel();
  assert.ok(!seats.isCurrent(timedOut));
  await seats.start({ phase: 'sit' }, () => {});
  assert.ok(!seats.isCurrent(timedOut));
  assert.ok(seats.isCurrent(sent.at(-1).version));
});

test('measurement initializes the visible sprite without changing a shared rig or including hidden props', () => {
  const { Animation, AnimationState, AnimationStateData, SkeletonData, Skeleton,
    BoneData, SlotData, Skin, RegionAttachment } = require('@pixi-spine/runtime-3.8');
  const { Point } = require('pixi.js');
  const data = new SkeletonData();
  const root = new BoneData(0, 'root', null);
  data.bones.push(root);
  data.defaultSkin = new Skin('default');
  for (const index of [0, 1]) {
    const slot = new SlotData(index, 'slot' + index, root);
    const sprite = new RegionAttachment('box' + index);
    sprite.width = 80;
    sprite.height = 40;
    sprite.region = { width: 80, originalWidth: 80, height: 40, originalHeight: 40, offsetX: 0, offsetY: 0 };
    if (index) { slot.color.a = 0; sprite.x = 500; }
    slot.attachmentName = sprite.name;
    data.slots.push(slot);
    data.defaultSkin.setAttachment(index, sprite.name, sprite);
  }
  data.animations.push(new Animation('Sit', [], 1));
  const model = { skeleton: new Skeleton(data), state: new AnimationState(new AnimationStateData(data)) };
  const bounds = measure(model, 'Sit', null, null, Point);
  for (const [key, value] of Object.entries({ left: -40, right: 40, top: -20, bottom: 20 })) {
    assert.ok(Math.abs(bounds[key] - value) < 1e-6);
  }
  assert.equal(bounds.head, null);
  assert.equal(model.skeleton.slots[0].getAttachment().offset.some(Boolean), false);
  assert.equal(model.state.tracks.length, 0);
});

test('both mirrored sofa seats line up with the skeleton origin and preserve foot clearance', () => {
  const bounds = { left: -90, right: 90, top: -200, bottom: 100 };
  for (const flip of [false, true]) {
    for (const slot of [.28, .72]) {
      const dx = (.5 - slot) * plan.width * (flip ? -1 : 1);
      const pose = fit({ ...plan, slot, flip, dx }, bounds, 1, 1, -180, 180, 396, 24);
      assert.equal(pose.x, 0);
      assert.equal(pose.lift, 40);
      assert.equal(pose.scale, .64);
    }
  }
});

test('wide outfits stay on their own side of a fixed sofa when surfaces are split', () => {
  const bounds = { left: -135, right: 115, top: -140, bottom: 30 };
  for (const flip of [false, true]) {
    for (const slot of [.28, .72]) {
      const dx = (.5 - slot) * plan.width * (flip ? -1 : 1);
      const seated = { ...plan, item: { ...item, seats:2 }, slot, flip, dx };
      const pose = fit(seated, bounds, 1, 1, -180, 180, 396, 24);
      const left = pose.x + bounds.left * pose.scale;
      const right = pose.x + bounds.right * pose.scale;
      assert.ok(dx > 0 ? right <= dx + 1e-6 : left >= dx - 1e-6);
      assert.ok(left >= -180 - 1e-6 && right <= 180 + 1e-6);
    }
  }
});

test('an asymmetric sleeping pose aligns its visible head to the pillow and bottom to the mattress', () => {
  const bounds = { left: -110, right: 70, head: -80, top: -100, bottom: 12 };
  for (const approach of [-1, 1]) {
    for (const flip of [false, true]) {
      const pose = fit({ ...plan, phase: 'sleep', flip }, bounds, approach, 1, -180, 180, 396, 24);
      assert.equal(pose.x + pose.dir * bounds.head * pose.scale, flip ? 60 : -60);
      assert.equal(pose.lift - pose.scale * bounds.bottom, 60);
    }
  }
});

test('the fitted operator stays in the actor canvas and on screen near either work area edge', () => {
  const bounds = { left: -180, right: 210, head: -120, top: -300, bottom: 50 };
  for (const dir of [-1, 1]) {
    const left = dir < 0 ? -180 : -56, right = dir < 0 ? 56 : 180;
    const pose = fit({ ...plan, phase: 'sleep', dx: dir * 64 }, bounds, dir, 1.6 * .62, left, right, 396, 0);
    assert.ok(pose.x + (pose.dir < 0 ? -bounds.right : bounds.left) * pose.scale >= left - 1e-6);
    assert.ok(pose.x + (pose.dir < 0 ? -bounds.left : bounds.right) * pose.scale <= right + 1e-6);
    assert.ok(pose.lift - pose.scale * bounds.top <= 396);
  }
});

test('both window clips meet at one physical pixel after scaling and mirroring', () => {
  const { clipHalf } = require('../src/renderer/furnitureView');
  for (const ratio of [1, 1.25, 1.5, 2]) {
    for (const flip of [true, false]) {
      const left = 14, width = 330;
      const inset = half => parseFloat(clipHalf({ half, flip, width }, left, ratio).match(/[.\d]+px/)[0]);
      const a = inset('left'), b = inset('right');
      assert.equal(a + b, width);
      assert.equal((left + (flip ? a : b)) * ratio, Math.round((left + width / 2) * ratio));
    }
  }
});

test('one backdrop and foreground survive owner changes, follow the correct actor and clean up independently', () => {
  const layer = () => ({ ownerDocument: { createElement: () => ({ style: {} }) }, images: new Set(), append(img) {
    this.images.add(img);
    img.remove = () => this.images.delete(img);
  } });
  const back = layer(), front = layer();
  const room = createLayers(back, front);
  const fixed = { ...plan, left: 80, top: 200, docTop: 620 };
  room.layout('one', [fixed]);
  room.layout('two', [{ ...fixed, half: 'left', flip:true }]);
  for (const target of [back, front]) {
    assert.equal([...target.images][0].style.clipPath, 'inset(0 120px 0 0)');
  }
  room.layout('two', [fixed]);
  room.clear('one');
  for (const target of [back, front]) {
    assert.equal(target.images.size, 1);
    assert.equal([...target.images][0].style.clipPath, '');
    assert.equal([...target.images][0].style.transform, 'translate3d(80px, 620px, 0) scaleX(1)');
  }
  room.follow('one', { ...plan, fixed: false, flip: true, dx: -8, dy: 3 }, 500, 396);
  assert.equal(back.images.size, 2);
  assert.equal([...front.images][1].style.transform, 'translate3d(372px, 299px, 0) scaleX(-1)');
  room.follow('one', plan);
  assert.equal(back.images.size, 1);
  [...back.images][0].onerror();
  assert.equal(front.images.size, 0);
  room.layout('two', [fixed]);
  room.clear('two');
  assert.equal(back.images.size + front.images.size, 0);
  room.hint('one', { x: 320, y: 720, phase: 'sit' });
  const marker = [...front.images][0];
  assert.equal(marker.textContent, '松手坐下');
  assert.deepEqual(marker.style, { left: '320px', top: '720px' });
  room.hint('one', { x: 210, y: 730, phase: 'sleep' });
  assert.equal(front.images.size, 1);
  assert.equal(marker.textContent, '松手躺下');
  room.clear('one');
  assert.equal(front.images.size, 0);
});

test('reusing a model, cancelling a late load and a failed lookup all preserve the current actions', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const { Animation, AnimationState, AnimationStateData, SkeletonData, Skeleton, BoneData } = require('@pixi-spine/runtime-3.8');
  const { Point } = require('pixi.js');
  const data = new SkeletonData();
  data.bones.push(new BoneData(0, 'root', null));
  for (const name of ['Relax', 'Sit', 'Move']) data.animations.push(new Animation(name, [], 1));
  data.animations.push(new Animation('Sleep', [], 0));
  const noop = () => {};
  class Spine {
    constructor() {
      this.scale = new Point();
      this.skeleton = new Skeleton(data);
      this.state = new AnimationState(new AnimationStateData(data));
    }
    getBounds() { return { height: 100, y: 50 }; }
    update() {}
    destroy() {}
  }
  const root = {
    dataset: {}, style: { setProperty: noop }, classList: { remove: noop, toggle: noop, contains: () => false },
    querySelector: () => root, querySelectorAll: () => [], addEventListener: noop, append: noop, replaceChildren: noop,
  };
  const handlers = {}, actions = [], replies = [], requests = [];
  const held = Promise.withResolvers();
  const api = new Proxy({
    furnitureActions: row => actions.push(row),
    furnitureResult: (...args) => replies.push(args),
    async requestFurniture({ phase }) {
      requests.push(phase);
      return null; // No available furniture in this model-loading fixture.
    },
    async getOperatorAssets(id) {
      if (id === 'missing') return null;
      if (id === 'error') throw new Error('lookup failed');
      if (id === 'delayed') return held.promise;
      return { id: 'same', skelUrl: 'local' };
    },
  }, { get: (target, key) => target[key] || (key.startsWith('on') ? fn => { handlers[key] = fn; } : noop) });
  const env = {
    performance, AbortController, document: { createElement: () => root, querySelector: () => null },
    window: { addEventListener: noop, petSurface: { boot: async () => null } },
    setTimeout: noop, clearTimeout: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop,
    ResizeObserver: class { observe() {} disconnect() {} },
    FurnitureView: require('../src/renderer/furnitureView'), Furniture: require('../src/furniture'),
    PetRoutine: require('../src/renderer/routine'), resolveAnimations: require('../src/renderer/resolveAnimations'),
    PIXI: { Point, spine: { Spine } }, PetAnimationPatches: { apply: () => ({ data }) },
    prepareSleepPose: noop, renderQuality: { applySpineTextureClarity: noop, watchDisplayDpr: () => noop, snapToPhysicalPixel: x => x },
    createPetLayer: () => ({ stage: { resetBuffer: noop, addChild: noop }, start: noop, destroy: noop }),
    createAudioPlayer: () => ({ cancelClick: noop, cancelAlert: noop, cancelDaily: noop, dispose: noop }),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/pet'), 'utf8'), env);
  const actor = env.createPetActor(root, 'a', api, async () => ({ resource: { spineData: data }, release: noop }));
  const change = operatorId => handlers.onConfigChanged({ operatorId, scale: 1, audio: {}, routine: { sleep: false } });
  await change('same');
  assert.equal(root.dataset.error, undefined);
  const delayed = change('delayed');
  for (const id of ['same', 'missing', 'error']) {
    await change(id);
    assert.equal(actions.at(-2), null);
    assert.deepEqual(actions.at(-1), ['idle', 'move', 'sit']);
    handlers.onBehavior('sleep', id);
    assert.deepEqual(replies.at(-1), [id, 'missing']);
    const count = requests.length;
    handlers.onBehavior('sit', id);
    await new Promise(setImmediate);
    assert.deepEqual(requests.slice(count), ['sit']);
    assert.deepEqual(replies.at(-1), [id, 'rest']);
  }
  const count = actions.length;
  held.reject(new Error('stale'));
  await delayed;
  assert.equal(actions.length, count);
  assert.equal(root.dataset.error, 'lookup failed');
  actor.dispose();
});
