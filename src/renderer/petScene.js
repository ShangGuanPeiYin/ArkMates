// One renderer per pet window. The model poses and their input/HUD elements
// remain owned by their actors, in the same stacking order as their DOM roots.
let petScene;

function createPetLayer(options) {
  petScene ??= createPetScene(options.width, options.height);
  return petScene.add(options);
}

// Layout is in CSS pixels. The original projection is anchored at the lower
// left of each cell. Extra space between cells isolates the bilinear samples.
function packPetCells(actors, resolution, limit) {
  let x = 0, y = 0, row = 0, width = 0;
  const cells = [];
  for (const { extent } of actors) {
    if (x && (x + extent.width) * resolution > Math.min(4096, limit)) {
      y += row + 8;
      x = row = 0;
    }
    cells.push({ x, y });
    row = Math.max(row, extent.height);
    width = Math.max(width, x + extent.width);
    x += extent.width + 8;
  }
  const height = y + row;
  // Avoid very large contiguous multisample allocations. Larger models can
  // always use the original actor-sized drawing buffer one at a time.
  if (Math.max(width, height) * resolution > limit ||
      width * height * resolution * resolution > 4096 * 4096) return null;
  return { width, height, cells };
}

// Spine caches currentGraphics even when a later frame removes the clip.
// Match SpineBase's display-list test instead of treating the cache as active.
function hasPetClip(model) {
  return model.skeleton.slots.some(slot => slot.currentGraphics && slot.getAttachment());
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
  renderQuality.configurePixiClarity(PIXI);
  const renderer = new PIXI.Renderer({
    width: 1, height: 1, backgroundAlpha: 0, antialias: true,
    powerPreference: 'high-performance', resolution: 1, autoDensity: true,
  });
  renderer.events.setTargetElement(null);
  const sheet = renderer.view;
  Object.assign(sheet.style, { position: 'absolute', left: '0', pointerEvents: 'none' });
  const members = new Set();
  const output = new PIXI.Container();
  const pass = new PIXI.Container();
  const full = new PIXI.Rectangle(0, 0, width, height);
  const events = new AbortController();
  let visible = [], atlas, plan, stripe, mode, scale, dpr, limit, samples;
  let frame = null, releaseTimer, lost = false, dirty = true, fallback = false;

  function limits() {
    const gl = renderer.gl;
    limit = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    samples = gl.getParameter(gl.SAMPLES);
    fallback = false;
  }
  limits();

  function releaseAtlas() {
    for (const sprite of output.removeChildren()) {
      sprite.destroy({ texture: true, baseTexture: false });
    }
    atlas?.destroy(true);
    atlas = null;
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
      for (let i = 0; i < visible.length; i++) {
        const { stage, extent } = visible[i];
        const { x, y } = plan.cells[i];
        gl.scissor(x * scale, y * scale, extent.width * scale, extent.height * scale);
        target.framebuffer.setViewport(x * scale, y * scale, width * scale, height * scale);
        stage.render(target);
        target.batch.flush();
      }
    } finally {
      target.mask.enableScissor = allowScissor;
      gl.disable(gl.SCISSOR_TEST);
    }
  };

  function layoutMode() {
    if (visible.length === 1) return 'direct';
    if (fallback || renderer.context.webGLVersion < 2 || !Number.isInteger(dpr * 8) ||
        !Number.isInteger(scale * 8)) return 'serial';
    if (visible.some(actor => actor.separate()) || samples < 2 ||
        renderer.framebuffer.detectSamples(samples) !== samples) return 'copy';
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
    if (next === 'composite' || next === 'copy') {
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
    if (mode === 'direct') {
      const actor = visible[0];
      if (sheet.parentNode !== actor.stageWrap) actor.stageWrap.appendChild(sheet);
      renderer.resolution = scale;
      renderer.resize(width, height);
      const e = actor.extent;
      if (sheet.width !== Math.round(e.width * scale)) sheet.width = Math.round(e.width * scale);
      if (sheet.height !== Math.round(e.height * scale)) sheet.height = Math.round(e.height * scale);
      sheet.style.width = e.width + 'px';
      sheet.style.height = e.height + 'px';
    } else if (mode === 'composite') {
      if (sheet.parentNode !== document.body) document.body.prepend(sheet);
      renderer.resolution = dpr;
      if (!fitStripe()) return configure('serial');
      atlas = PIXI.RenderTexture.create({
        width: plan.width, height: plan.height, resolution: scale, multisample: samples,
        mipmap: PIXI.MIPMAP_MODES.OFF, scaleMode: PIXI.SCALE_MODES.LINEAR,
      });
      // Verify the actual target before relying on its sample count.
      if (!checkPetTarget(renderer, atlas.framebuffer, samples, visible.some(a => a.clipping))) {
        fallback = true;
        return configure('serial');
      }
      for (let i = 0; i < visible.length; i++) {
        const { x, y } = plan.cells[i];
        const e = visible[i].extent;
        const frame = new PIXI.Rectangle(x, y, e.width, e.height);
        const sprite = new PIXI.Sprite(new PIXI.Texture(atlas.baseTexture, frame));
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
    actor.clipping = hasPetClip(model);
    const top = parseFloat(actor.root.style.top) || 0;
    // Absolute CSS top snaps to a physical pixel, translated X does not.
    actor.bottom = renderQuality.snapToPhysicalPixel(top, dpr) + height;
    if (prev?.width === width && prev.height === height) return;
    const b = model.getBounds(true);
    if (prev && b.width > 0 && b.height > 0 &&
        (prev.width === width || b.right <= prev.width - 4) &&
        (prev.height === height || height - b.y <= prev.height - 4)) return;
    const next = bufferExtent(b, prev, width, height, dpr, scale);
    if (next.width !== prev?.width || next.height !== prev.height) {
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
      renderer.render(pass, { renderTexture: atlas, clear: true, blit: true, skipUpdateTransform: true });
      for (let i = 0; i < visible.length; i++) {
        const actor = visible[i];
        output.children[i].position.set(actor.x, actor.bottom - stripe.top);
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
        renderer.render(actor.stage, { clear: true, skipUpdateTransform: true });
      } else {
        x = plan.cells[i].x * scale;
        y = plan.cells[i].y * scale;
      }
      // No CPU pixel readback. Preserve the original CSS transform, clip and
      // stacking context whenever another actor may cover this actor's HUD.
      actor.copy.drawImage(sheet, x, sheet.height - y - h, w, h, 0, 0, w, h);
    }
  }

  let preferred;
  function draw() {
    if (lost || renderer.context.isLost) return;
    if (dpr !== window.devicePixelRatio) {
      dpr = window.devicePixelRatio;
      scale = renderQuality.computeRenderResolution(dpr);
      for (const actor of members) actor.extent = null;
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
      sheet.style.display = 'none';
      releaseTimer ??= setTimeout(releaseHidden, 10000);
      return;
    }
    clearTimeout(releaseTimer);
    releaseTimer = null;
    const next = layoutMode();
    if (dirty || preferred !== next) {
      preferred = next;
      configure(next);
    } else if (atlas && !atlas.framebuffer.stencil && visible.some(a => a.clipping) &&
               !checkPetTarget(renderer, atlas.framebuffer, samples, true)) {
      fallback = true;
      configure('serial');
    }
    drawLayers();
  }

  function schedule() {
    if (frame !== null || lost) return;
    frame = requestAnimationFrame(now => {
      frame = null;
      for (const actor of members) {
        if (actor.active && !actor.root.hidden) actor.beforeRender?.(now);
      }
      draw();
      for (const actor of members) {
        if (actor.active && !actor.root.hidden && (actor.stage.children.length || actor.animating())) {
          schedule();
          break;
        }
      }
    });
  }

  const listener = { signal: events.signal };
  window.addEventListener('resize', () => { dirty = true; }, listener);
  sheet.addEventListener('webglcontextlost', event => {
    // Pixi's context system requests restoration and allocates a new UID.
    // Detach old per-context texture slots while the old UID is still valid.
    event.preventDefault();
    lost = true;
    window.arkPet?.contextFailure?.();
    cancelAnimationFrame(frame);
    frame = null;
    releaseAtlas();
    renderQuality.releaseRendererResources(renderer, PIXI);
  }, listener);
  sheet.addEventListener('webglcontextrestored', () => {
    lost = false;
    limits();
    dirty = true;
    schedule();
  }, listener);

  function add({ root, stageWrap, separate, beforeRender, animating }) {
    const stage = new PIXI.Container();
    const actor = {
      root, stageWrap, stage, separate, beforeRender, animating, active: false, x: 0,
      start() { actor.active = true; schedule(); },
      stop() { actor.active = false; schedule(); },
      render() { actor.active = true; draw(); },
      destroy() {
        if (!members.delete(actor)) return;
        releaseCopy(actor);
        stage.destroy({ children: true });
        if (members.size) {
          schedule();
          return;
        }
        cancelAnimationFrame(frame);
        clearTimeout(releaseTimer);
        events.abort();
        releaseAtlas();
        output.destroy();
        pass.destroy();
        renderQuality.releaseRendererResources(renderer, PIXI);
        renderer.destroy(true);
        petScene = null;
      },
    };
    stage.resetBuffer = () => { actor.extent = null; };
    stage.render = function (target) {
      if (mode === 'direct' && target === renderer && !target.renderTexture.current) {
        target.framebuffer.setViewport(0, 0, width * scale, height * scale);
      }
      PIXI.Container.prototype.render.call(this, target);
    };
    members.add(actor);
    return actor;
  }

  return { add };
}

if (typeof module !== 'undefined') module.exports = { packPetCells, hasPetClip, checkPetTarget };
