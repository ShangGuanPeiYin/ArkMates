const test = require('node:test');
const assert = require('node:assert/strict');
const { packPetCells, hasPetClip, checkPetTarget } = require('../src/renderer/petScene');
const { petBufferExtent } = require('../src/renderer/petStage');

test('a late Spine mask expands its own cell before the cached bounds shortcut', () => {
  let attachment = null;
  const model = {
    skeleton: { slots: [{ currentGraphics: {}, getAttachment: () => attachment }] },
    getBounds: () => ({ right: 274, y: 231, width: 139, height: 165 }),
  };
  const measure = previous => petBufferExtent(model, previous, hasPetClip(model), 360, 420, 1, 2);
  const small = measure(null);
  assert.deepEqual(small, { width: 296, height: 208 });
  attachment = { endSlot: {} };
  const full = measure(small);
  assert.deepEqual(full, { width: 360, height: 420 });
  const plan = packPetCells([{ extent: full }, { extent: small }], 2, 4096);
  assert.equal(plan.height, 420);
  assert.equal(plan.cells[1].x, 368);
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
    width: 616, height: 848,
    cells: [{ x: 0, y: 0 }, { x: 368, y: 0 }, { x: 0, y: 428 }],
  });
  assert.equal(packPetCells([wide, wide], 4, 1024), null);
  assert.equal(packPetCells(Array(8).fill(wide), 4, 16384), null);
});

test('a cached clipping polygon is only active when the attachment is still present', () => {
  let attachment = null;
  const model = {
    skeleton: { slots: [{}, { currentGraphics: {}, getAttachment: () => attachment }] },
  };
  assert.equal(hasPetClip(model), false);
  attachment = { endSlot: {} };
  assert.equal(hasPetClip(model), true);
  attachment = null;
  assert.equal(hasPetClip(model), false);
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
