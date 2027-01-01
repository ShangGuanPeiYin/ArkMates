// One renderer per pet window. The model poses and their input/HUD elements
// remain owned by their actors, in the same stacking order as their DOM roots.
let petScene;
const maxPetAtlasPixels = 4096 * 4096;

function createPetLayer(options) {
  petScene ??= createPetScene(options.width, options.height);
  return petScene.add(options);
}

// The entire window uses one WebGL scene. Visible actors share the fastest
// requested cadence so a sleeping pet never slows its moving neighbours.
function petFrameRate(options, actors, now) {
  const cap = options.fps || Infinity;
  if (!options.adaptive && !options.boost) return cap;
  let fps = options.adaptive ? 0 : cap;
  for (const actor of actors) {
    if (options.boost && (now < actor.boostUntil || actor.interacting?.())) return Math.max(60, fps || 0);
    if (!options.adaptive) continue;
    const phase = actor.phase?.();
    const limit = phase === 'sleep' ? 15 : phase === 'sit' ? 20 : 30;
    fps = Math.max(fps, Math.min(cap, limit));
  }
  return fps || cap;
}

// Carry fractional deadlines across VSync ticks. Rounding each interval to
// whole display frames, for example, would turn 24 FPS on a 60 Hz panel into 20.
function nextPetFrame(now, due, fps) {
  if (!Number.isFinite(fps)) return 0;
  const interval = 1000 / fps;
  return (due && now - due < interval ? due : now) + interval;
}

// Layout is in CSS pixels. The original projection is anchored at the lower
// left of each cell. Extra space between cells isolates the bilinear samples.
function packPetCells(actors, resolution, limit) {
  const order = actors.map((_, i) => i);
  const byHeight = order.slice().sort((a, b) => actors[b].extent.height - actors[a].extent.height);
  let best = null;
  // Keep the original layout on ties. A narrow last row can otherwise
  // allocate almost a second full row of multisampled transparent pixels.
  for (const indices of [order, byHeight]) {
    for (let columns = actors.length; columns > 0; columns--) {
      const plan = packRows(actors, indices, columns, resolution, limit);
      if (plan && (!best || plan.width * plan.height < best.width * best.height)) best = plan;
    }
  }
  return best;
}

function packRows(actors, indices, columns, resolution, limit) {
  let x = 0, y = 0, row = 0, width = 0;
  let count = 0;
  // Copy-mode atlases can have fractional DPR. Snap every cell origin to
  // the backing store, including the gutter between consecutive cells.
  const afterGap = edge => Math.round((edge + 8) * resolution) / resolution;
  const cells = [];
  for (const index of indices) {
    const { extent } = actors[index];
    if (count === columns || (x && (x + extent.width) * resolution > Math.min(4096, limit))) {
      y = afterGap(y + row);
      x = row = count = 0;
    }
    cells[index] = { x, y };
    count++;
    row = Math.max(row, extent.height);
    width = Math.max(width, x + extent.width);
    x = afterGap(x + extent.width);
  }
  const height = y + row;
  // Avoid very large contiguous multisample allocations. Larger models can
  // always use the original actor-sized drawing buffer one at a time.
  if (Math.max(width, height) * resolution > limit ||
      width * height * resolution * resolution > maxPetAtlasPixels) return null;
  return { width, height, cells };
}

// A stencil attachment spans its entire framebuffer, including every MSAA
// sample. Split mixed scenes only if we save space even after repacking.
function planPetAtlases(actors, resolution, limit, samples) {
  const group = (list, stencil) => {
    const layout = packPetCells(list, resolution, limit);
    return layout && { ...layout, actors: list, stencil };
  };
  const masked = actors.filter(a => a.masked);
  const shared = group(actors, masked.length > 0);
  // Splitting must not bypass the original budget or promote a scene
  // that depended on the serial fallback to two large allocations.
  if (!shared) return [];
  if (masked.length && masked.length < actors.length) {
    const plain = group(actors.filter(a => !a.masked), false);
    const clips = group(masked, true);
    // Color resolve + multisampled color and optional depth/stencil.
    const cost = p => p.width * p.height * (1 + samples * (p.stencil ? 2 : 1));
    if (plain && clips && cost(plain) + cost(clips) < cost(shared) &&
        (plain.width * plain.height + clips.width * clips.height) * resolution ** 2 <= maxPetAtlasPixels) {
      return [plain, clips];
    }
  }
  return [shared];
}

// Spine caches currentGraphics even when a later frame removes the clip.
function preparePetSlots(model) {
  let clipping = false;
  for (const slot of model.skeleton.slots) {
    if (slot.currentGraphics && slot.getAttachment()) clipping = true;
    // Spine writes into SimpleMesh.vertices in place during updateTransform.
    // Mark this version before getBounds, instead of waiting for _render.
    const mesh = slot.currentMesh;
    if (mesh?.visible && mesh.renderable && slot.getAttachment()) {
      mesh.autoUpdate = false;
      mesh.verticesBuffer.update();
    }
  }
  return clipping;
}

// Ignore the mask when testing overlap. It can hide a sprite or mesh,
// but cannot paint outside the original geometry of that attachment.
function overlapsPetPose(front, left, top, right, bottom) {
  const model = front.stage.children[0];
  if (!front.clipping) {
    const b = model.getBounds(true);
    if (b.width > 0 && b.height > 0 &&
        (b.x > right || b.right < left || b.y > bottom || b.bottom < top)) return false;
  }
  for (const slot of model.skeleton.slots) {
    const part = slot.currentMesh || slot.currentSprite;
    // Spine hides the slot container but retains the last mesh or sprite.
    if (!part?.visible || !part.renderable || !slot.getAttachment()) continue;
    const b = part.getBounds(true);
    if (!(b.x > right || b.right < left || b.y > bottom || b.bottom < top)) return true;
  }
  return false;
}

// A body drawn on the shared canvas sits behind every DOM overlay. This
// changes the stacking order only if a later body can cover an earlier HUD.
function needsPetLayers(actors, height) {
  for (let i = 0; i < actors.length; i++) {
    const actor = actors[i];
    if (actor.separate()) return true;
    if (i === actors.length - 1) break;
    const hud = actor.overlayBounds?.();
    if (!hud) continue;
    if (!(hud.width > 0 && hud.height > 0 && Number.isFinite(hud.center))) return true;
    // Include CSS shadows, focus rings, the bubble's 6px entry animation,
    // and rounding of the cached CSS dimensions.
    const x = actor.x + hud.center;
    const half = hud.width / 2 + 32;
    const bottom = actor.bottom - hud.bottom;
    for (let j = i + 1; j < actors.length; j++) {
      const front = actors[j];
      const start = front.x + (front.extent.left || 0);
      if (start > x + half || start + front.extent.width < x - half ||
          front.bottom < bottom - hud.height - 32 || front.bottom - front.extent.height > bottom + 32) continue;
      const y = bottom - front.bottom + height;
      if (overlapsPetPose(front, x - half - front.x, y - hud.height - 32,
                          x + half - front.x, y + 32)) return true;
    }
  }
  return false;
}

// Provision a stencil attachment only when an active polygon needs it.
// A late clip can appear without an atlas resize or a new actor.
function checkPetTarget(renderer, framebuffer, samples, clipping) {
  if (clipping && !framebuffer.stencil) framebuffer.enableStencil();
  const gl = renderer.gl;
  try {
    renderer.framebuffer.bind(framebuffer);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE &&
      gl.getParameter(gl.SAMPLES) === samples &&
      (!clipping || gl.getParameter(gl.STENCIL_BITS) >= 8);
  } finally {
    renderer.framebuffer.bind(null);
  }
}

function createPetScene(width, height) {
  let renderer, sheet, contextEvents, gpu;
  let options = {};
  // Defer WebGL creation until boot has supplied the effective power profile.
  // GPU selection is a context attribute. Swap only the renderer on a change
  // so all actor poses, model leases and input handlers remain live.
  function ensureRenderer() {
    const requested = options.gpu || 'high-performance';
    if (renderer && gpu === requested) return;
    renderQuality.configurePixiClarity(PIXI, options);
    let next;
    try {
      next = new PIXI.Renderer({
        width: 1, height: 1, backgroundAlpha: 0, antialias: true,
        powerPreference: requested, resolution: 1, autoDensity: true,
      });
    } catch (error) {
      if (!renderer) throw error;
      console.warn('无法切换 GPU 偏好，保留当前渲染器', error);
      gpu = requested;
      return;
    }
    if (renderer) {
      contextEvents.abort();
      releaseAtlas();
      renderQuality.releaseRendererResources(renderer, PIXI);
      renderer.destroy(true);
    }
    renderer = next;
    gpu = requested;
    renderer.events.setTargetElement(null);
    sheet = renderer.view;
    Object.assign(sheet.style, { position: 'absolute', left: '0', pointerEvents: 'none' });
    contextEvents = new AbortController();
    sheet.addEventListener('webglcontextlost', onContextLost, { signal: contextEvents.signal });
    sheet.addEventListener('webglcontextrestored', onContextRestored, { signal: contextEvents.signal });
    limits();
    dirty = true;
  }

  const members = new Set();
  const output = new PIXI.Container();
  const pass = new PIXI.Container();
  const full = new PIXI.Rectangle(0, 0, width, height);
  const events = new AbortController();
  let visible = [], atlases = [], plan, stripe, mode, scale, dpr, limit, samples;
  let frame = null, wakeTimer = null, due = 0, releaseTimer;
  let lost = false, dirty = true, fallback = false;

  function limits() {
    const gl = renderer.gl;
    limit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    samples = gl.getParameter(gl.SAMPLES);
    fallback = false;
  }

  function releaseAtlas() {
    for (const sprite of output.removeChildren()) {
      sprite.destroy({ texture: true, baseTexture: false });
    }
    for (const group of atlases) group.texture?.destroy(true);
    atlases = [];
    plan = null;
  }

  function releaseCopy(actor) {
    if (!actor.copy) return;
    actor.copy.canvas.width = actor.copy.canvas.height = 1;
    actor.copy.canvas.remove();
    actor.copy = null;
  }

  function releaseHidden() {
    releaseTimer = null;
    if (visible.length) return;
    releaseAtlas();
    if (!lost) renderer.resize(1, 1);
    for (const actor of members) releaseCopy(actor);
    dirty = true;
  }

  // The atlas owns the scissor rectangle. Pixi can still push and pop
  // stencil masks inside it without resetting the actor's clip rectangle.
  pass.render = function (target) {
    const gl = target.gl;
    target.projection.update(full, full, scale, true);
    const allowScissor = target.mask.enableScissor;
    target.mask.enableScissor = false;
    try {
      gl.enable(gl.SCISSOR_TEST);
      const actors = plan.actors || visible;
      for (let i = 0; i < actors.length; i++) {
        const { stage, extent } = actors[i];
        const { x, y } = plan.cells[i];
        gl.scissor(Math.round(x * scale), Math.round(y * scale),
          Math.round(extent.width * scale), Math.round(extent.height * scale));
        target.framebuffer.setViewport(Math.round((x - (extent.left || 0)) * scale), Math.round(y * scale),
          Math.round(width * scale), Math.round(height * scale));
        stage.render(target);
        target.batch.flush();
      }
    } finally {
      target.mask.enableScissor = allowScissor;
      gl.disable(gl.SCISSOR_TEST);
    }
  };

  let layeredUntil = 0;
  function layoutMode() {
    if (visible.length === 1) return 'direct';
    if (fallback || renderer.context.webGLVersion < 2) return 'serial';
    if (!Number.isInteger(dpr * 8) || !Number.isInteger(scale * 8)) return 'copy';
    if (samples < 2 || renderer.framebuffer.detectSamples(samples) !== samples) return 'copy';
    // Switch immediately on contact. Let passing actors clear the boundary
    // before reallocating the output if hair or a tail crosses it repeatedly.
    if (needsPetLayers(visible, height)) {
      layeredUntil = performance.now() + 350;
      return 'copy';
    }
    if (mode === 'copy' && performance.now() < layeredUntil) return 'copy';
    return 'composite';
  }

  // Bound the screen-sized surface vertically. It only grows during a drag.
  function fitStripe() {
    let top = Infinity, bottom = -Infinity;
    for (const actor of visible) {
      top = Math.min(top, actor.bottom - actor.extent.height);
      bottom = Math.max(bottom, actor.bottom);
    }
    if (stripe && top >= stripe.top && bottom <= stripe.bottom) {
      // A long drag may have crossed the whole desktop. Once the band has
      // settled, let the driver reclaim the unused rows in one resize.
      const unused = stripe.bottom - stripe.top - (bottom - top);
      if (unused < 96 || performance.now() < stripe.shrinkAfter) return true;
      stripe = null;
    }
    top = Math.min(stripe?.top ?? Infinity, 8 * Math.floor((top - 8) / 8));
    bottom = Math.max(stripe?.bottom ?? -Infinity, 8 * Math.ceil((bottom + 8) / 8));
    if (Math.max(window.innerWidth, bottom - top) * dpr > limit) return false;
    stripe = { top, bottom, shrinkAfter: performance.now() + 1000 };
    sheet.style.top = top + 'px';
    renderer.resize(window.innerWidth, bottom - top);
    return true;
  }

  function configure(next) {
    releaseAtlas();
    stripe = null;
    if (next === 'composite') {
      atlases = planPetAtlases(visible, scale, limit, samples);
      if (!atlases.length) next = 'serial';
    } else if (next === 'copy') {
      plan = packPetCells(visible, scale, limit);
      if (!plan) next = 'serial';
    }
    mode = next;
    for (const actor of members) {
      if (actor.copy) actor.copy.canvas.style.display = 'none';
      if (mode === 'direct' || mode === 'composite' || !actor.active) releaseCopy(actor);
    }
    sheet.style.display = 'block';
    sheet.style.top = '';
    sheet.style.left = '0';
    if (mode === 'direct') {
      const actor = visible[0];
      if (sheet.parentNode !== actor.stageWrap) actor.stageWrap.appendChild(sheet);
      renderer.resolution = scale;
      const e = actor.extent;
      renderer.resize(e.width, e.height);
      sheet.style.left = (e.left || 0) + 'px';
    } else if (mode === 'composite') {
      if (sheet.parentNode !== document.body) document.body.prepend(sheet);
      renderer.resolution = dpr;
      if (!fitStripe()) return configure('serial');
      for (const group of atlases) {
        group.texture = PIXI.RenderTexture.create({
          width: group.width, height: group.height, resolution: scale, multisample: samples,
          mipmap: PIXI.MIPMAP_MODES.OFF, scaleMode: PIXI.SCALE_MODES.LINEAR,
        });
        if (!checkPetTarget(renderer, group.texture.framebuffer, samples, group.stencil)) {
          fallback = true;
          return configure('serial');
        }
      }
      // Grouping affects storage only. Blend in the original DOM order.
      for (const actor of visible) {
        const group = atlases.find(g => g.actors.includes(actor));
        const { x, y } = group.cells[group.actors.indexOf(actor)];
        const e = actor.extent;
        const frame = new PIXI.Rectangle(x, y, e.width, e.height);
        const sprite = new PIXI.Sprite(new PIXI.Texture(group.texture.baseTexture, frame));
        // The scene pass uses the original screen projection, even offscreen.
        sprite.scale.y = -1;
        output.addChild(sprite);
      }
    } else {
      sheet.remove();
      renderer.resolution = scale;
      if (mode === 'copy') renderer.resize(plan.width, plan.height);
      else renderer.resize(width, height);
      for (const actor of visible) {
        const canvas = actor.copy?.canvas || document.createElement('canvas');
        actor.copy ??= canvas.getContext('2d', { alpha: true });
        const e = actor.extent;
        if (canvas.width !== Math.round(e.width * scale)) canvas.width = Math.round(e.width * scale);
        if (canvas.height !== Math.round(e.height * scale)) canvas.height = Math.round(e.height * scale);
        canvas.style.width = e.width + 'px';
        canvas.style.left = (e.left || 0) + 'px';
        canvas.style.height = e.height + 'px';
        canvas.style.display = 'block';
        actor.copy.globalCompositeOperation = 'copy';
        actor.copy.imageSmoothingEnabled = false;
        if (!canvas.parentNode) actor.stageWrap.appendChild(canvas);
      }
    }
    dirty = false;
  }
  function prepare(actor) {
    const { stage } = actor;
    const parent = stage.enableTempParent();
    stage.updateTransform();
    stage.disableTempParent(parent);
    const model = stage.children[0];
    const prev = actor.extent;
    actor.clipping = preparePetSlots(model);
    // Pin the group after the first mask, even if the pose was already
    // full size. Blink animations must not reallocate on every transition.
    if (actor.clipping && !actor.masked) {
      actor.masked = true;
      dirty = true;
    }
    const top = parseFloat(actor.root.style.top) || 0;
    // Absolute CSS top snaps to a physical pixel, translated X does not.
    actor.bottom = renderQuality.snapToPhysicalPixel(top, dpr) + height;
    const next = petBufferExtent(model, prev, actor.clipping, width, height, dpr, scale, actor.history);
    if (next.width !== prev?.width || next.height !== prev.height || next.left !== prev.left) {
      actor.extent = next;
      dirty = true;
    }
  }

  function drawLayers() {
    if (mode === 'direct') {
      renderer.render(visible[0].stage, { skipUpdateTransform: true });
      return;
    }
    if (mode === 'composite' && fitStripe()) {
      for (const group of atlases) {
        plan = group;
        renderer.render(pass, { renderTexture: group.texture, clear: true, blit: true, skipUpdateTransform: true });
      }
      for (let i = 0; i < visible.length; i++) {
        const actor = visible[i];
        output.children[i].position.set(actor.x + (actor.extent.left || 0), actor.bottom - stripe.top);
      }
      renderer.render(output, { clear: true });
      return;
    }
    if (mode === 'composite') configure('serial');
    if (mode === 'copy') renderer.render(pass, { clear: true, skipUpdateTransform: true });
    for (let i = 0; i < visible.length; i++) {
      const actor = visible[i];
      const { width: w, height: h } = actor.copy.canvas;
      let x = 0, y = 0;
      if (mode === 'serial') {
        x = Math.round((actor.extent.left || 0) * scale);
        renderer.render(actor.stage, { clear: true, skipUpdateTransform: true });
      } else {
        x = Math.round(plan.cells[i].x * scale);
        y = Math.round(plan.cells[i].y * scale);
      }
      // No CPU pixel readback. Preserve the original CSS transform, clip and
      // stacking context whenever another actor may cover this actor's HUD.
      actor.copy.drawImage(sheet, x, sheet.height - y - h, w, h, 0, 0, w, h);
    }
  }

  let preferred;
  function draw() {
    if (lost || renderer?.context.isLost) return;
    if (dpr !== window.devicePixelRatio) {
      dpr = window.devicePixelRatio;
      scale = renderQuality.computeRenderResolution(dpr, options);
      for (const actor of members) actor.stage.resetBuffer();
      dirty = true;
    }
    let count = 0;
    for (const actor of members) {
      if (!actor.active || actor.root.hidden || !actor.stage.children.length) continue;
      prepare(actor);
      if (visible[count] !== actor) dirty = true;
      visible[count++] = actor;
    }
    if (visible.length !== count) dirty = true;
    visible.length = count;
    if (!count) {
      if (!renderer) return;
      sheet.style.display = 'none';
      releaseTimer ??= setTimeout(releaseHidden, 10000);
      return;
    }
    clearTimeout(releaseTimer);
    releaseTimer = null;
    ensureRenderer();
    const next = layoutMode();
    if (dirty || preferred !== next) {
      preferred = next;
      configure(next);
    }
    drawLayers();
    for (const actor of visible) {
      if (actor.onFirstFrame) {
        actor.onFirstFrame();
        actor.onFirstFrame = null;
      }
      if (!actor.onResume) continue;
      const callback = actor.onResume;
      actor.onResume = null;
      callback();
    }
  }

  function requestFrame() {
    wakeTimer = null;
    if (frame === null && !lost) frame = requestAnimationFrame(tick);
  }

  function schedule() {
    // First paint, visibility changes and input never queue behind a sleeping
    // actor. Multiple changes in the same event loop still share a frame.
    due = 0;
    clearTimeout(wakeTimer);
    requestFrame();
  }

  function waitForFrame() {
    // Sleep for the bulk of long intervals, leaving one 60 Hz refresh for
    // VSync. An early callback does no animation, bounds or GL work.
    const delay = due ? due - performance.now() - 17 : 0;
    if (delay > 1) wakeTimer = setTimeout(requestFrame, delay);
    else requestFrame();
  }

  function tick(now) {
    frame = null;
    if (lost) return;
    if (due && now + 0.5 < due) return waitForFrame();
    let gliding = false;
    for (const actor of members) {
      if (!actor.active || actor.root.hidden) continue;
      actor.beforeRender?.(now);
      if (actor.animating?.()) gliding = true;
    }
    draw();
    if (frame !== null || lost || (!visible.length && !gliding)) return;
    due = nextPetFrame(now, due, petFrameRate(options, visible, now));
    waitForFrame();
  }

  function setPerformance(next = {}) {
    if (['fps', 'scale', 'adaptive', 'boost', 'gpu', 'anisotropy'].every(key => options[key] === next[key])) return;
    if (options.scale !== next.scale) dpr = undefined;
    if (options.anisotropy !== next.anisotropy) renderQuality.configurePixiClarity(PIXI, next);
    options = next;
    if (visible.length) schedule();
  }

  const listener = { signal: events.signal };
  window.addEventListener('resize', () => {
    // fitStripe resizes the final canvas independently of the MSAA atlas.
    // Retry a size-limited fallback once the window fits again.
    stripe = null;
    if (preferred === 'composite' && mode !== 'composite') dirty = true;
  }, listener);
  function onContextLost(event) {
    // Pixi's context system requests restoration and allocates a new UID.
    // Detach old per-context texture slots while the old UID is still valid.
    event.preventDefault();
    lost = true;
    window.petSurface?.contextLost?.(true);
    window.arkPet?.contextFailure?.();
    cancelAnimationFrame(frame);
    clearTimeout(wakeTimer);
    frame = null;
    releaseAtlas();
    renderQuality.releaseRendererResources(renderer, PIXI);
  }
  function onContextRestored() {
    lost = false;
    limits();
    dirty = true;
    schedule();
    window.petSurface?.contextLost?.(false);
  }

  function add({ root, stageWrap, separate, overlayBounds, beforeRender, animating, onFirstFrame, phase, interacting }) {
    const stage = new PIXI.Container();
    const actor = {
      root, stageWrap, stage, separate, overlayBounds, beforeRender, animating, onFirstFrame, active: false, x: 0,
      history: {}, phase, interacting, setPerformance, boostUntil: 0,
      interact() {
        if (!options.boost || !actor.active || actor.root.hidden) return;
        const now = performance.now();
        if (now >= actor.boostUntil) schedule();
        actor.boostUntil = now + 900;
      },
      start(onResume) {
        actor.active = true;
        if (onResume) actor.onResume = onResume;
        schedule();
      },
      stop() { actor.active = false; actor.onResume = null; actor.boostUntil = 0; schedule(); },
      destroy() {
        if (!members.delete(actor)) return;
        releaseCopy(actor);
        stage.destroy({ children: true });
        if (members.size) {
          schedule();
          return;
        }
        cancelAnimationFrame(frame);
        clearTimeout(wakeTimer);
        clearTimeout(releaseTimer);
        if (lost) window.petSurface?.contextLost?.(false);
        events.abort();
        releaseAtlas();
        output.destroy();
        pass.destroy();
        if (renderer) {
          contextEvents.abort();
          renderQuality.releaseRendererResources(renderer, PIXI);
          renderer.destroy(true);
        }
        petScene = null;
      },
    };
    stage.resetBuffer = () => {
      actor.extent = null;
      actor.masked = false;
      actor.history.until = 0;
    };
    stage.render = function (target) {
      if (mode === 'direct' && target === renderer && !target.renderTexture.current) {
        target.projection.update(full, full, scale, true);
        target.framebuffer.setViewport(-Math.round((actor.extent.left || 0) * scale), 0,
          Math.round(width * scale), Math.round(height * scale));
      }
      PIXI.Container.prototype.render.call(this, target);
    };
    members.add(actor);
    return actor;
  }

  return { add };
}

if (typeof module !== 'undefined') module.exports = { petFrameRate, nextPetFrame, packPetCells, planPetAtlases, preparePetSlots, needsPetLayers, checkPetTarget };
