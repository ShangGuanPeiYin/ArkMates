const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createPetSampler } = require('../src/renderer/petHost');
const { petFrameRate, packPetCells } = require('../src/renderer/petScene');
const { bufferExtent, petBufferExtent } = require('../src/renderer/petStage');
const renderQuality = require('../src/renderer/renderQuality');
const { normalizePerformance } = require('../src/renderer/performanceConfig');

const balanced = normalizePerformance({ mode: 'balanced' });
const eco = normalizePerformance({ mode: 'eco' });
const quality = normalizePerformance({ mode: 'quality' });

test('adaptive pacing takes the fastest visible actor, with explicit interaction boosts', () => {
  const sleep = { phase: () => 'sleep' }, sit = { phase: () => 'sit' };
  const walking = { phase: () => 'move' };
  assert.equal(petFrameRate(balanced, [sleep], 0), 15);
  assert.equal(petFrameRate(balanced, [sleep, sit], 0), 20);
  assert.equal(petFrameRate(balanced, [walking, sleep, sit], 0), 30);
  assert.equal(petFrameRate(eco, [walking], 0), 24);
  assert.equal(petFrameRate({ ...balanced, fps: 15 }, [walking], 0), 15);
  assert.equal(petFrameRate(quality, [sleep], 0), 60);
  sit.boostUntil = 100;
  assert.equal(petFrameRate(balanced, [sit], 99), 60);
  assert.equal(petFrameRate(balanced, [sit], 100), 20);
  sit.interacting = () => true;
  assert.equal(petFrameRate(balanced, [sit], 1000), 60);
  assert.equal(petFrameRate(eco, [sit], 1000), 20);
  assert.equal(petFrameRate({ fps: 90, boost: true }, [sit], 1000), 90);
  assert.equal(petFrameRate({ fps: 0, boost: true }, [sit], 1000), Infinity);
});

test('135% display crop aligns the inset and packed cells to backing-store pixels at every preset', () => {
  const pose = { x: 109, right: 243, width: 134, y: 266, height: 152 };
  for (const dpr of [1.35, Math.fround(1.35)]) {
    for (const options of [eco, balanced, quality]) {
      const scale = renderQuality.computeRenderResolution(dpr, options);
      assert.equal(scale, dpr * options.scale);
      const e = bufferExtent(pose, null, 360, 516, dpr, scale);
      assert.ok(e.left > 0 && e.left < pose.x && e.left + e.width > pose.right);
      assert.ok(e.height >= 516 - pose.y && e.width * e.height < 360 * 516 / 2);
      for (const edge of [e.left, e.width, e.height]) {
        for (const density of [dpr, scale]) {
          assert.ok(Math.abs(edge * density - Math.round(edge * density)) < .0001);
        }
      }
      const plan = packPetCells([{ extent: e }, { extent: e }, { extent: e }], scale, 1660);
      assert.ok(plan);
      for (const cell of plan.cells) {
        for (const v of [cell.x, cell.y]) assert.ok(Math.abs(v * scale - Math.round(v * scale)) < .0001);
      }
    }
  }
});

test('changing anisotropy updates each shared atlas once and disables an existing GL filter', () => {
  const pixi = { MIPMAP_MODES: { ON: 2 }, SCALE_MODES: { LINEAR: 1 }, BaseTexture: { defaultOptions: {} } };
  let changes = 0, releases = 0;
  const texture = { update() { changes++; }, dispose() { releases++; } };
  const resource = { spineAtlas: { pages: [{ baseTexture: texture }, { baseTexture: texture }] } };
  for (const profile of [quality, balanced, eco, eco]) {
    renderQuality.configurePixiClarity(pixi, profile);
    renderQuality.applySpineTextureClarity(resource, pixi, profile);
    assert.equal(texture.anisotropicLevel, profile.anisotropy);
    assert.equal(pixi.BaseTexture.defaultOptions.anisotropicLevel, profile.anisotropy);
  }
  assert.equal(changes, 3);
  assert.equal(releases, 1);
});

test('one timer batches hits, adopts a new interval immediately and stops when all pets hide', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sent = [];
  const host = createPetSampler({
    command: (...args) => sent.push(args), regions: rows => sent.push(rows),
  });
  const stopA = host.subscribe('a', () => [1]);
  t.mock.timers.tick(32);
  const stopB = host.subscribe('b', () => [2]);
  host.setHitInterval(100);
  t.mock.timers.tick(99);
  host.setHitInterval(100);
  assert.deepEqual(sent, [['a', 'hit', 1]]);
  t.mock.timers.tick(1);
  assert.deepEqual(sent.at(-1), [['a', 1], ['b', 2]]);
  stopA();
  host.setHitInterval(50);
  t.mock.timers.tick(50);
  assert.deepEqual(sent.at(-1), ['b', 'hit', 2]);
  stopB();
  t.mock.timers.tick(500);
  assert.equal(sent.length, 3);
});

function sceneFixture() {
  const frames = new Map(), timers = new Map(), renderers = [], reports = [];
  let id = 0, now = 0, failSwap = false;
  class Canvas extends EventTarget {
    style = {};
    remove() {}
    getContext() { return { canvas: this, drawImage() {} }; }
  }
  class Renderer {
    events = { setTargetElement() {} };
    gl = { MAX_VIEWPORT_DIMS: 1, getParameter: key => key === 1 ? [4096, 4096] : 4096 };
    view = new Canvas();
    context = { webGLVersion: 2 };
    texture = { managedTextures: [] };
    constructor(settings) {
      if (failSwap) throw new Error('unsupported');
      this.gpu = settings.powerPreference;
      renderers.push(this);
    }
    resize(w, h) { this.view.width = Math.round(w * this.resolution); this.view.height = Math.round(h * this.resolution); }
    render() { reports.push('draw'); }
    destroy() { this.disposed = true; }
  }
  class Container {
    children = [];
    removeChildren() { return []; }
    enableTempParent() {}
    updateTransform() {}
    disableTempParent() {}
    destroy() {}
  }
  const env = {
    AbortController, renderQuality, petBufferExtent, performance: { now: () => now },
    console: { warn() {} },
    PIXI: { Renderer, Container, Rectangle: class {}, BaseTexture: { defaultOptions: {} },
      MIPMAP_MODES: { ON: 2 }, SCALE_MODES: { LINEAR: 1 }, utils: { ProgramCache: {} } },
    window: { devicePixelRatio: 1.35, addEventListener() {} },
    document: { createElement: () => new Canvas() },
    setTimeout(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; },
    clearTimeout(key) { timers.delete(key); },
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key) { frames.delete(key); },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/petScene'), 'utf8'), env);
  return {
    renderers, reports, frames, timers,
    failNextSwap() { failSwap = true; },
    actor(phase = 'active') {
      const layer = env.createPetLayer({
        root: { style: {} }, stageWrap: { appendChild() {} }, width: 360, height: 516,
        phase: () => phase,
        onFirstFrame: () => reports.push('ready'),
      });
      layer.stage.children.push({ skeleton: { slots: [] },
        getBounds: () => ({ x: 108, right: 246, width: 138, y: 265, height: 151 }) });
      return layer;
    },
    step(time) {
      now = time;
      for (const [key, timer] of timers) {
        if (timer.at > now) continue;
        timers.delete(key);
        timer.fn();
      }
      const queued = [...frames.values()];
      frames.clear();
      assert.ok(queued.length <= 1);
      for (const callback of queued) callback(now);
    },
  };
}

test('VSync pacing maintains all caps without burst catch-up even on 165 Hz displays', () => {
  for (const hz of [60, 165]) {
    for (const fps of [0, 15, 24, 30, 45, 60, 90, 120]) {
      const s = sceneFixture();
      const actor = s.actor();
      actor.setPerformance({ fps });
      actor.start();
      for (let n = 0; n < hz; n++) s.step(n * 1000 / hz);
      assert.equal(s.reports.filter(tag => tag === 'draw').length, Math.min(hz, fps || hz), hz + ' Hz at ' + fps);
      s.step(8000);
      const count = s.reports.length;
      s.step(8001);
      assert.equal(s.reports.length, count + (fps ? 0 : 1));
      actor.destroy();
      assert.equal(s.frames.size + s.timers.size, 0);
    }
  }
});

test('GPU profile changes preserve the shared scene, first frames and hidden wake-up', () => {
  const s = sceneFixture();
  const a = s.actor('sleep');
  a.setPerformance(eco);
  assert.equal(s.renderers.length, 0);
  a.start();
  s.step(0);
  assert.deepEqual(s.reports, ['draw', 'ready']);
  assert.equal(s.renderers[0].gpu, 'low-power');
  assert.equal(s.renderers[0].resolution, 1.35);
  s.step(20);
  assert.equal(s.reports.length, 2);
  const b = s.actor();
  b.setPerformance(eco);
  b.start();
  s.step(25);
  assert.equal(s.renderers.length, 1);
  assert.deepEqual(s.reports, ['draw', 'ready', 'draw', 'ready']);
  a.setPerformance(balanced);
  b.setPerformance(balanced);
  s.step(30);
  assert.equal(s.renderers.length, 2);
  assert.equal(s.renderers[0].disposed, true);
  assert.equal(s.renderers[1].gpu, 'default');
  assert.equal(s.renderers[1].resolution, 1.35 * 1.5);
  a.stop();
  b.stop();
  s.step(34);
  const hidden = s.reports.length;
  s.step(12000);
  assert.equal(s.reports.length, hidden);
  assert.equal(s.frames.size + s.timers.size, 0);
  a.start(() => s.reports.push('resume'));
  s.step(12001);
  assert.deepEqual(s.reports.slice(-2), ['draw', 'resume']);
  a.interact();
  s.step(12003);
  assert.equal(s.reports.at(-1), 'draw');
  s.failNextSwap();
  a.setPerformance(quality);
  s.step(12005);
  assert.equal(s.renderers.length, 2);
  assert.ok(!s.renderers[1].disposed);
  assert.equal(s.reports.filter(x => x === 'ready').length, 2);
  a.destroy();
  b.destroy();
  assert.equal(s.frames.size + s.timers.size, 0);
});
