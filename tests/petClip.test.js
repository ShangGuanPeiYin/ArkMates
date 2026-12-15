const test = require('node:test');
const assert = require('node:assert/strict');
const { packPetCells, planPetAtlases, preparePetSlots, needsPetLayers, checkPetTarget } = require('../src/renderer/petScene');
const { petBufferExtent } = require('../src/renderer/petStage');

test('a late Spine mask expands its own cell before the cached bounds shortcut', () => {
  let attachment = null;
  const model = {
    skeleton: { slots: [{ currentGraphics: {}, getAttachment: () => attachment }] },
    getBounds: () => ({ right: 274, y: 231, width: 139, height: 165 }),
  };
  const measure = previous => petBufferExtent(model, previous, preparePetSlots(model), 360, 420, 1, 2);
  const small = measure(null);
  assert.deepEqual(small, { width: 296, height: 208 });
  attachment = { endSlot: {} };
  const full = measure(small);
  assert.deepEqual(full, { width: 360, height: 420 });
  const plan = packPetCells([{ extent: full }, { extent: small }], 2, 4096);
  assert.deepEqual(plan.cells, [{ x: 0, y: 0 }, { x: 0, y: 428 }]);
  assert.equal(plan.height, 636);
  attachment = null;
  assert.equal(measure(full), full);
  assert.deepEqual(measure(null), small);
});

test('masked pets keep the entire viewport across zoom and display resets', () => {
  const model = { getBounds() { assert.fail('mask must bypass pose trimming'); } };
  for (const dpr of [1, 1.25, 1.5, 2]) {
    const extent = petBufferExtent(model, null, true, 360, 420, dpr, dpr * 2);
    assert.deepEqual(extent, { width: 360, height: 420 });
    assert.equal(petBufferExtent(model, extent, true, 360, 420, dpr, dpr * 2), extent);
  }
});

test('keep the atlas cells separated, wrap rows and reject oversized surfaces', () => {
  const wide = { extent: { width: 360, height: 420 } };
  const small = { extent: { width: 248, height: 176 } };
  const plan = packPetCells([wide, small, wide], 2, 1800);
  assert.deepEqual(plan, {
    width: 728, height: 604,
    cells: [{ x: 0, y: 0 }, { x: 0, y: 428 }, { x: 368, y: 0 }],
  });
  assert.equal(packPetCells([wide, wide], 4, 1024), null);
  assert.equal(packPetCells(Array(8).fill(wide), 4, 16384), null);
});

test('atlas plans stay in actor order and do not overlap at any supported count', () => {
  for (const scale of [2, 2.5, 3, 3.5, 4]) {
    for (let n = 2; n <= 12; n++) {
      const actors = Array.from({ length: n }, (_, i) => ({
        extent: { width: 184 + (i * 7 % 18) * 8, height: 104 + (i * 5 % 14) * 8 },
      }));
      const { cells, width, height } = packPetCells(actors, scale, 8192);
      assert.ok(width * height * scale ** 2 <= 4096 ** 2);
      for (const [i, a] of cells.entries()) {
        const e = actors[i].extent;
        assert.ok(a.x >= 0 && a.x + e.width <= width && a.y >= 0 && a.y + e.height <= height);
        for (let j = 0; j < i; j++) {
          const b = cells[j], f = actors[j].extent;
          assert.ok(a.x + e.width + 8 <= b.x || b.x + f.width + 8 <= a.x ||
            a.y + e.height + 8 <= b.y || b.y + f.height + 8 <= a.y);
        }
      }
    }
  }
});

test('mixed atlases isolate stencil without changing actor order and reject unsupported sizes', () => {
  const large = { extent: { width: 360, height: 420 }, masked: true };
  const small = { extent: { width: 152, height: 168 } };
  const last = { ...small };
  const actors = [small, large, last];
  const [plain, clips] = planPetAtlases(actors, 3, 8192, 4);
  assert.deepEqual(plain.actors, [small, last]);
  assert.equal(plain.stencil, false);
  assert.deepEqual(clips.actors, [large]);
  assert.equal(clips.stencil, true);
  assert.equal(actors[1], large);
  assert.equal(planPetAtlases([small, last], 3, 8192, 4).length, 1);
  assert.equal(planPetAtlases([large, { ...large }], 3, 8192, 4).length, 1);
  assert.deepEqual(planPetAtlases(actors, 3, 1024, 4), []);
  const oversized = Array.from({ length: 8 }, (_, i) => ({ ...large, masked: i % 2 === 0 }));
  assert.deepEqual(planPetAtlases(oversized, 4, 16384, 4), []);
});

test('a detached mesh is skipped until its slot becomes active again', () => {
  let active = true, updates = 0;
  const mesh = { visible: true, renderable: true, verticesBuffer: { update() { updates++; } } };
  const slot = { currentMesh: mesh, getAttachment: () => active ? {} : null };
  const model = { skeleton: { slots: [slot] } };
  preparePetSlots(model);
  active = false;
  preparePetSlots(model);
  assert.equal(updates, 1);
  active = true;
  preparePetSlots(model);
  assert.equal(updates, 2);
});

test('a deform changes Pixi bounds before the same frame is drawn, even with a static transform', t => {
  const { settings } = require('@pixi/settings');
  t.mock.method(settings.ADAPTER, 'createCanvas', () => ({ getContext: () => null }));
  const { SimpleMesh } = require('@pixi/mesh-extras');
  const mesh = new SimpleMesh(undefined, new Float32Array([0, 0, 10, 0, 0, 5]));
  const model = { skeleton: { slots: [{ currentMesh: mesh, getAttachment: () => ({}) }] } };
  assert.equal(mesh.getBounds().width, 10);
  for (const width of [100, 25, 310]) {
    mesh.vertices[2] = width;
    preparePetSlots(model);
    assert.equal(mesh.getBounds().width, width);
    assert.equal(mesh.autoUpdate, false);
  }
  mesh.destroy();
});

test('only an earlier HUD under a later body needs copy, including partially masked meshes', () => {
  const hud = { center: 180, bottom: 180, width: 100, height: 24 };
  const body = { x: 140, right: 220, y: 221, bottom: 400, width: 80, height: 179 };
  const mesh = { visible: true, renderable: true, getBounds: () => body };
  const slot = { currentMesh: mesh, getAttachment: () => ({}) };
  const model = { getBounds: () => body, skeleton: { slots: [slot] } };
  const back = { x: 0, bottom: 420, separate: () => false, overlayBounds: () => hud };
  const front = { ...back, x: 160, extent: { width: 360, height: 420 }, stage: { children: [model] } };
  const layers = () => needsPetLayers([back, front], 420);
  assert.equal(layers(), false);
  front.x = 0;
  assert.equal(layers(), true);
  slot.getAttachment = () => null;
  assert.equal(layers(), false);
  slot.getAttachment = () => ({});
  front.extent = { left: 136, width: 96, height: 420 };
  front.x = -110;
  assert.equal(layers(), true);
  front.x = 0;
  front.clipping = true;
  model.getBounds = () => assert.fail('never trust clipped bounds');
  assert.equal(layers(), true);
  front.bottom += 100;
  assert.equal(layers(), false);
  front.bottom -= 100;
  back.overlayBounds = () => ({ width: 0, height: 0 });
  assert.equal(layers(), true);
  back.overlayBounds = () => null;
  assert.equal(layers(), false);
  front.separate = () => true;
  assert.equal(layers(), true);
});

test('a cached clipping polygon is only active when the attachment is still present', () => {
  let attachment = null;
  const model = {
    skeleton: { slots: [{}, { currentGraphics: {}, getAttachment: () => attachment }] },
  };
  assert.equal(preparePetSlots(model), false);
  attachment = { endSlot: {} };
  assert.equal(preparePetSlots(model), true);
  attachment = null;
  assert.equal(preparePetSlots(model), false);
});

function target() {
  const calls = [];
  const gl = {
    SAMPLES: 1, STENCIL_BITS: 2, FRAMEBUFFER: 3, FRAMEBUFFER_COMPLETE: 4,
    samples: 4, stencilBits: 8, status: 4,
    checkFramebufferStatus(target) {
      assert.equal(target, this.FRAMEBUFFER);
      return this.status;
    },
    getParameter(key) {
      if (key === this.SAMPLES) return this.samples;
      if (key === this.STENCIL_BITS) return this.stencilBits;
      assert.fail('unexpected GL parameter');
    },
  };
  const fb = {
    stencil: false,
    enableStencil() { calls.push('attach'); this.stencil = true; },
  };
  const renderer = {
    gl,
    framebuffer: {
      bind(framebuffer) {
        assert.ok(framebuffer === fb || framebuffer === null);
        calls.push(framebuffer ? 'target' : 'screen');
      },
    },
  };
  return { gl, fb, calls, check: active => checkPetTarget(renderer, fb, 4, active) };
}

test('a clip appearing later attaches stencil once and keeps the actual MSAA sample count', () => {
  const { check, fb, calls, gl } = target();
  gl.stencilBits = 0;
  assert.ok(check(false));
  assert.equal(fb.stencil, false);
  gl.stencilBits = 8;
  assert.ok(check(true));
  assert.equal(fb.stencil, true);
  assert.ok(check(true));
  assert.deepEqual(calls, ['target', 'screen', 'attach', 'target', 'screen', 'target', 'screen']);
});

test('reject incomplete or under-sampled targets and always release the framebuffer binding', () => {
  for (const invalid of [{ status: 0 }, { samples: 2 }, { stencilBits: 0 }]) {
    const { gl, check, calls } = target();
    Object.assign(gl, invalid);
    assert.equal(check(true), false);
    assert.equal(calls.at(-1), 'screen');
  }
});
