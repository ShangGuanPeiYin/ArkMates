// Isolated calibration scene. Shares texture ownership with the outfit picker,
// never the live desktop actor, its animation state or a seat reservation.
const FurniturePreview = (() => {
  const limit = (n, min, max) => Math.max(min, Math.min(max, n));
  const mirror = (value, flip) => flip ? 1 - value : value;

  function adjustment(phase, flip, x, y) {
    const level = limit(y, 0, 1);
    return phase === 'sleep' ? { bed: level, pillow: limit(mirror(x, flip), .1, .9) } : { seat: level };
  }

  function action(animations, requested) {
    const clip = kind => animations.find(a => a.duration > 0 && a.name.toLowerCase() === kind)?.name;
    if (requested === 'sleep' && clip('sleep')) return { name: clip('sleep'), phase: 'sleep' };
    if (clip('sit')) return { name: clip('sit'), phase: 'sit',
      message: requested === 'sleep' ? '该造型没有 Sleep 动作，自动入睡时会保持坐姿。' : '' };
    return { message: requested === 'sleep' ? '该造型缺少睡眠和坐下动作，自动入睡时保留待机。'
      : '该造型没有 Sit 动作，可切换造型或仅校准家具。' };
  }

  // Keep the pose and image in a shared coordinate system while resizing.
  // The viewport can zoom out, but must not move the normalized contacts.
  function viewport(width, height, size, bounds, scale, level) {
    const lift = size.height * (1 - level);
    const above = bounds ? scale * ((bounds.support ?? 0) - bounds.top) + lift : size.height;
    const extent = bounds ? Math.max(size.width, (bounds.right - bounds.left) * scale) : size.width;
    const silhouette = bounds?.support != null ? scale * (bounds.bottom - bounds.top) : 0;
    const zoom = Math.min(1.25, (width - 32) / extent, (height - 36) / Math.max(size.height, above, silhouette, 1));
    return { zoom, width: size.width * zoom, height: size.height * zoom,
      x: width / 2, bottom: height - 18 };
  }

  function create(acquire) {
    const root = document.createElement('div');
    root.className = 'fp-scene';
    function element(tag, cls) {
      const node = document.createElement(tag);
      node.className = cls;
      root.append(node);
      return node;
    }
    const back = element('img', 'fp-layer');
    const front = element('img', 'fp-layer');
    const guides = element('div', 'fp-guides');
    const level = document.createElement('div');
    level.className = 'fp-level';
    guides.append(level);
    const points = [0, 1].map(() => {
      const point = document.createElement('button');
      point.type = 'button';
      point.className = 'fp-point';
      guides.append(point);
      return point;
    });
    const notice = element('div', 'fp-notice');
    notice.setAttribute('role', 'status');
    let options, app, source, body, clip, modelId, pose, error = '', version = 0;
    let drag, patch, lastMessage;
    const actors = [];
    const observer = new ResizeObserver(draw);
    for (const img of [back, front]) {
      img.alt = '';
      img.draggable = false;
      img.onload = img.onerror = draw;
    }

    function message(value) {
      notice.textContent = value;
      notice.hidden = !value;
      if (value === lastMessage) return;
      lastMessage = value;
      options?.onMessage?.(value);
    }

    function releaseActors() {
      app?.stop();
      for (const actor of actors.splice(0)) {
        app.stage.removeChild(actor);
        actor.destroy({ children: true });
      }
      clip = pose = null;
      if (app) app.view.hidden = true;
    }

    function releaseModel() {
      version++;
      releaseActors();
      source?.release();
      modelId = body = source = null;
      error = '';
    }

    async function load(id) {
      releaseModel();
      modelId = id;
      const request = version;
      let next;
      try {
        const assets = id && await window.arkPet.getOperatorAssets(id);
        if (request !== version) return;
        if (!assets?.skelUrl) throw new Error('没有可用的本地造型，可先校准图片。');
        next = await acquire(assets.skelUrl);
        if (request !== version) return;
        renderQuality.applySpineTextureClarity(next.resource, PIXI);
        body = PetAnimationPatches.apply(next.resource.spineData, assets.id, assets.animationPatch);
        source = next;
        next = null;
      } catch (err) {
        if (request === version) error = err.message || '造型读取失败，请检查本地素材。';
      } finally {
        next?.release();
        if (request === version) draw();
      }
    }

    function ensureCanvas(width, height) {
      if (!app) {
        app = new PIXI.Application({ width, height, backgroundAlpha: 0, antialias: true,
          autoDensity: true, autoStart: false,
          resolution: renderQuality.computeRenderResolution(window.devicePixelRatio) });
        app.renderer.events.setTargetElement(null);
        app.ticker.maxFPS = 30;
        root.insertBefore(app.view, front);
      }
      if (app.screen.width !== width || app.screen.height !== height) app.renderer.resize(width, height);
    }

    function prepare(animation, count) {
      if (clip === animation.name && actors.length === count) return;
      releaseActors();
      clip = animation.name;
      for (let i = 0; i < count; i++) {
        const actor = new PIXI.spine.Spine(body.data);
        actors.push(actor);
        app.stage.addChild(actor);
        const idle = resolveAnimations(actor).idle;
        const sleep = animation.phase === 'sleep';
        if (sleep) prepareSleepPose(actor, idle, clip);
        actor.state.setAnimation(0, clip, true);
        actor.update(0);
        if (i === 0) {
          pose = FurnitureView.measure(actor, clip, sleep ? sleepingHead : null,
            sleep ? sample => prepareSleepPose(sample, idle, clip) : null);
        }
      }
    }

    function draw() {
      if (!options || !root.isConnected) return;
      const width = root.clientWidth, height = root.clientHeight;
      if (width < 40 || height < 40) return;
      const { cfg, phase, flip, debug, fixed = true, pair, scale = 1, opacity = 1 } = options;
      const item = { ...options.item, ...patch };
      const size = Furniture.dimensions(item, scale);
      const requested = phase === 'sleep' ? 'sleep' : 'sit';
      const animation = body && action(body.data.animations, requested);
      const actual = animation?.phase || requested;
      const slots = actual === 'sleep' ? [.5] : Furniture.slots(item);
      const count = pair ? slots.length : 1;
      let baseScale = (Number(cfg.scale) || .75) * .62, patchLift = -Infinity;
      if (animation?.name && !error) {
        try {
          ensureCanvas(width, height);
          prepare(animation, count);
          app.view.hidden = false;
          if (body.fit) {
            const patched = PetAnimationPatches.fitPose(body.fit, actors[0].skeleton.bones[0].x, baseScale);
            baseScale = patched.scale;
            patchLift = patched.lift;
          }
        } catch (err) {
          error = '造型预览失败，请检查造型和图形加速。';
          console.warn(error, err.message);
          releaseActors();
        }
      } else if (actors.length) releaseActors();

      const frame = viewport(width, height, size, pose, baseScale,
        actual === 'sleep' ? item.bed : item.seat);
      const { x, bottom, zoom } = frame;
      for (const node of [back, front, guides]) {
        Object.assign(node.style, { left: (x - frame.width / 2) + 'px', top: (bottom - frame.height) + 'px',
          width: frame.width + 'px', height: frame.height + 'px' });
        if (node !== guides) {
          node.style.opacity = opacity;
          node.style.transform = flip ? 'scaleX(-1)' : '';
        }
      }
      const sleep = requested === 'sleep';
      guides.hidden = !debug;
      const dots = sleep ? [item.pillow] : Furniture.slots(item);
      const top = (sleep ? item.bed : item.seat) * 100 + '%';
      level.style.top = top;
      points.forEach((point, i) => {
        point.hidden = i >= dots.length;
        if (point.hidden) return;
        point.style.top = top;
        point.style.left = mirror(dots[i], flip) * 100 + '%';
        point.title = sleep ? '调整枕心和床面' : '调整座面';
        point.setAttribute('aria-label', point.title + '，方向键微调');
        point.classList.toggle('pillow', sleep);
      });
      actors.forEach((actor, i) => {
        const slot = count === 1 && slots.includes(options.slot) ? options.slot : slots[i];
        const center = (mirror(slot, flip) - .5) * size.width;
        const plan = { item, phase: actual, slot, fixed, flip, ...size, dx: -center, dy: 0 };
        const fit = FurnitureView.fit(plan, pose, cfg.flipX ? -1 : 1, baseScale,
          -180, 180, 396, 0);
        actor.scale.set(fit.scale * fit.dir * zoom, fit.scale * zoom);
        actor.position.set(x + (center + fit.x) * zoom, bottom - Math.max(fit.lift, patchLift) * zoom);
        actor.alpha = cfg.opacity ?? 1;
      });
      if (actors.length && !app.ticker.started) app.start();
      const failed = [back, front].find(n => !n.hidden && n.complete && !n.naturalWidth);
      message(failed ? (failed === back ? '底图' : '前层') + '读取失败，请重新导入。' :
        error || animation?.message || (body ? '' : '正在载入本地造型…'));
    }


    function finish(save) {
      if (!drag) return;
      const change = patch;
      drag = patch = null;
      if (save && change) {
        options = { ...options, item: { ...options.item, ...change } };
        options.onAdjust?.(change);
      }
      draw();
    }

    guides.addEventListener('pointerdown', event => {
      if (!points.includes(event.target) || event.button !== 0 || drag) return;
      event.preventDefault();
      drag = { id: event.pointerId, bounds: guides.getBoundingClientRect() };
      event.target.focus({ preventScroll: true });
      event.target.setPointerCapture(event.pointerId);
    });
    guides.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const { left, top, width, height } = drag.bounds;
      patch = adjustment(options.phase, options.flip, (event.clientX - left) / width, (event.clientY - top) / height);
      draw();
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      guides.addEventListener(name, event => {
        if (event.pointerId === drag?.id) finish(name === 'pointerup');
      });
    }
    guides.addEventListener('keydown', event => {
      if (!points.includes(event.target) || !/^Arrow(Up|Down|Right|Left)$/.test(event.key)) return;
      event.preventDefault();
      const { item, flip, phase } = options;
      const step = event.shiftKey ? .05 : .01;
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
      const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
      const y = phase === 'sleep' ? item.bed : item.seat;
      const change = adjustment(phase, flip, mirror(item.pillow, flip) + dx, y + dy);
      options = { ...options, item: { ...item, ...change } };
      options.onAdjust?.(change);
      draw();
    });

    function show(host, next) {
      if (!next.item?.back) return clear();
      if (options?.item.id !== next.item.id || options?.phase !== next.phase || options?.flip !== next.flip) {
        drag = patch = null;
      }
      options = next;
      if (root.parentNode !== host) {
        host.replaceChildren(root);
        observer.observe(root);
        lastMessage = null;
      }
      for (const [img, url] of [[back, next.item.back], [front, next.front === false ? '' : next.item.front]]) {
        img.hidden = !url;
        if (!url) img.removeAttribute('src');
        else if (img.getAttribute('src') !== url) img.src = url;
      }
      if (modelId !== next.cfg.operatorId || !source && !modelId && !error) load(next.cfg.operatorId);
      draw();
    }

    function clear() {
      observer.disconnect();
      options = drag = patch = lastMessage = null;
      releaseModel();
      root.remove();
      back.removeAttribute('src');
      front.removeAttribute('src');
    }

    function destroy() {
      clear();
      if (!app) return;
      renderQuality.releaseRendererResources(app.renderer, PIXI);
      app.destroy(true, { children: true });
      app = null;
    }

    return { show, clear, destroy };
  }

  return { create, action, adjustment, viewport };
})();

if (typeof module !== 'undefined') module.exports = FurniturePreview;
