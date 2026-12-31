const test = require('node:test');
const assert = require('node:assert/strict');
const { Point } = require('pixi.js');
const { Animation, AnimationState, AnimationStateData, BoneData, MeshAttachment, RegionAttachment,
  Skeleton, SkeletonData, Skin, SlotData, TranslateTimeline } = require('@pixi-spine/runtime-3.8');
const { measure, fit } = require('../src/renderer/furnitureView');
const { viewport } = require('../src/renderer/furniturePreview');
const { sleepingHead } = require('../src/renderer/restPose');

const close = (a, b) => assert.ok(Math.abs(a - b) < .001, `${a} != ${b}`);

// Build real 3.8 rigs without distributing any character textures or skeletons.
// Positions below are in renderer coordinates (Y points down).
function rig(parts, timelines = []) {
  const data = new SkeletonData();
  data.defaultSkin = new Skin('default');
  const root = new BoneData(0, 'root', null);
  data.bones.push(root);
  for (const [i, { name, x = 0, bottom, width = 60, height = 60, vertices,
    bone = 'root', slot = name, alpha = 1 }] of parts.entries()) {
    const parent = bone === 'root' ? root : new BoneData(data.bones.length, bone, root);
    if (parent !== root) data.bones.push(parent);
    const label = new SlotData(i, slot, parent);
    const part = vertices ? new MeshAttachment(name) : new RegionAttachment(name);
    if (vertices) {
      part.worldVerticesLength = vertices.length;
      part.vertices = vertices.map((n, j) => j % 2 ? -n : n);
    } else {
      Object.assign(part, { x, y: height / 2 - bottom, width, height,
        region: { width, height, originalWidth: width, originalHeight: height, offsetX: 0, offsetY: 0 } });
    }
    label.color.a = alpha;
    label.attachmentName = name;
    data.slots.push(label);
    data.defaultSkin.setAttachment(i, name, part);
  }
  for (const name of ['Sit', 'sLeEp']) data.animations.push(new Animation(name, timelines, 1));
  return { skeleton: new Skeleton(data), state: new AnimationState(new AnimationStateData(data)) };
}

const sleep = model => measure(model, 'sLeEp', sleepingHead, null, Point);
const head = { name: 'F_Head', x: -110, bottom: 11.18, width: 132, height: 150 };
const waist = { name: 'F_Waist', vertices: [-40, -70, 20, -80, 60, -60, 55, 5, 12, 6.81, -40, 0] };
const hood = { name: 'F_Hood', bottom: 42.15, bone: 'F_Chest' };

test('body contact excludes decorations even on a torso bone, while retaining their entire outline', () => {
  const model = rig([head, waist, hood, { name: 'F_Back_Hair', bottom: 34 },
    { name: 'F_Waist_Belt', bottom: 37 }, { name: 'F_Ear', x: -240, bottom: -90 },
    { name: 'F_Tail', bottom: 31 }, { name: 'Weapon', x: 180, bottom: 32 },
    { name: 'B_Chest', bottom: 320, alpha: 0 }]);
  const box = sleep(model);
  close(box.bottom, 42.15);
  close(box.support, 6.81);
  close(box.head, -110);
  close(box.left, -270);
  close(box.right, 210);
  close(box.top, -150);
  assert.deepEqual(sleep(model), box);
  assert.equal(model.state.tracks.length, 0);
  assert.ok(model.skeleton.slots[0].getAttachment().offset.every(n => !n));
  assert.equal(measure(model, 'Sit', null, null, Point).support, undefined);
});

test('a supporting forearm and foot stay planted and a tilted mesh cannot balance on a transparent corner', () => {
  const box = sleep(rig([{ ...head, bottom: -4 }, { name: 'F_Waist', bottom: -1.5 },
    { name: 'F_Forearmn_L', bottom: 10.6 }, { name: 'F_Foot_L', bottom: 9 },
    { name: 'F_Hair_L_IV', bottom: 11.2 }]));
  close(box.support, 10.6);
  const tilted = sleep(rig([waist, head,
    { name: 'F_R_Calf', vertices: [80, 25, 130, -25, 80, -75, 30, -25] }]));
  close(tilted.bottom, 25);
  assert.ok(tilted.support <= 11.18 + .001);
});

test('slot and bone aliases, missing markers, seated sleepers and remote spare parts', () => {
  for (const label of [{ slot: 'B_Pelvis_02' }, { slot: 'slot2', bone: 'Torso' }]) {
    close(sleep(rig([{ name: 'mesh2', bottom: 8, ...label }, hood])).support, 8);
  }
  for (const parts of [[{ name: 'unknown', bottom: 9 }, hood],
    [{ ...head, x: 0, bottom: -120 }, waist, { name: 'Skirt', bottom: 15 }]]) {
    const box = sleep(rig(parts));
    close(box.support, box.bottom);
  }
  const box = sleep(rig([waist, head, hood, { name: 'F_R_Hand_A', x: 720, bottom: 410 },
    { name: 'F_Pic_2', bottom: 925 }]));
  close(box.bottom, 42.15);
  close(box.support, 6.81);
});

test('outfit suffixes and alternate labels still distinguish a limb from a costume detail', () => {
  for (const label of ['F_Kua1', 'F_Body_Ab', 'Slp_Body', 'F_New_Chest']) {
    const box = sleep(rig([{ name: label, bottom: 6 }, { name: 'F_L_Dabi', bottom: 9 },
      { name: 'F_L_Xiezi2', bottom: 9 }, { name: 'F_Waist_bow', bottom: 32 },
      { name: 'F_Head_Acc_Bc', bottom: 40 }]));
    close(box.support, 9);
    close(box.bottom, 40);
    close(sleep(rig([{ name: label, bottom: 6 }, hood])).support, 6);
  }
  const seated = sleep(rig([{ ...head, x: 0, bottom: -110 }, waist,
    { name: 'F_R_Foot', bottom: 9 }, { name: 'F_Sword', bottom: 88 }]));
  close(seated.support, 9);
  close(seated.bottom, 88);
});

test('a short excursion late in the loop affects clipping but cannot raise every breath', () => {
  const bounce = new TranslateTimeline(4);
  bounce.boneIndex = 0;
  bounce.setFrame(0, 0, 0, 0);
  bounce.setFrame(1, 22 / 24, 0, 0);
  bounce.setFrame(2, 23 / 24, 0, -40);
  bounce.setFrame(3, 1, 0, 0);
  const model = rig([head, waist, hood], [bounce]);
  const first = sleep(model);
  close(first.bottom, 82.15);
  close(first.support, 6.81);
  model.state.setAnimation(0, 'sLeEp', true);
  model.state.update(.73);
  model.state.apply(model.skeleton);
  assert.deepEqual(sleep(model), first);
  close(model.state.tracks[0].trackTime, .73);
});

test('preview and desktop share the calibrated support at both facings, sizes and modes', () => {
  const box = sleep(rig([waist, head, hood]));
  for (const [bed, pillow, fixedWidth, fixedHeight, followWidth, followHeight] of [
    [.4699, .1463, 383, 155, 337, 136], [.4063, .2233, 389, 116, 343, 102],
  ]) for (const fixed of [true, false]) for (const flip of [true, false]) for (const dir of [1, -1]) {
    const width = fixed ? fixedWidth : followWidth, height = fixed ? fixedHeight : followHeight;
    const plan = { item: { bed, pillow }, phase: 'sleep', width, height, fixed, flip, slot: .5, dx: 0, dy: 0 };
    const scale = .88 * .62;
    const pose = fit(plan, box, dir, scale, -180, 180, 396, 0);
    const lift = height * (1 - bed);
    close(pose.scale, scale);
    const edge = Math.min(width / 2, 180);
    for (const end of [box.left, box.right]) {
      assert.ok(Math.abs(pose.x + end * pose.dir * pose.scale) <= edge - .5 + 1e-6);
    }
    close(pose.lift - box.support * pose.scale, lift);
    const scene = viewport(800, 210, plan, box, scale, bed);
    assert.ok((pose.lift - box.top * scale) * scene.zoom <= 174.001);
    assert.ok(pose.lift >= box.bottom * pose.scale);
    close((pose.lift - box.support * scale) * scene.zoom, scene.height * (1 - bed));
  }
});

test('a dangling accessory can limit scale without changing the selected contact', () => {
  const box = sleep(rig([head, waist, { name: 'F_Tail', bottom: 60 }]));
  const plan = { phase: 'sleep', item: { bed: .8, pillow: .5 }, width: 350, height: 100, dx: 0, dy: 3 };
  const pose = fit(plan, box, 1, .62, -180, 180, 396, 12);
  close(pose.lift - box.support * pose.scale, 17);
  close(box.bottom * pose.scale - pose.lift, plan.dy);
  assert.ok(pose.scale < .62);

  const shallow = { ...plan, height: 53, dy: 0, item: { bed: .4878, pillow: .5 } };
  const long = { ...box, bottom: box.support + 190 };
  const result = fit(shallow, long, 1, .465, -180, 180, 396, 0);
  close(result.lift - long.support * result.scale, 53 * (1 - shallow.item.bed));
  close(result.lift, long.bottom * result.scale);
});

test('taskbar space never changes sleep scale or pillow position, including at the calibration limit', () => {
  const box = sleep(rig([head, waist, hood]));
  let previous;
  for (const bed of [.90, .95, .99, 1]) {
    const plan = { phase: 'sleep', item: { bed, pillow: .1463 }, width: 383, height: 155, dx: 0, dy: 0 };
    const preview = fit(plan, box, 1, .88 * .62, -180, 180, 396, 0);
    for (const room of [24, 40, 120]) {
      assert.deepEqual(fit(plan, box, 1, .88 * .62, -180, 180, 396, room), preview);
    }
    assert.ok(preview.scale >= .88 * .62 / 2);
    assert.ok(preview.lift >= box.bottom * preview.scale);
    if (previous) assert.ok(preview.scale <= previous.scale);
    previous = preview;
  }
});
