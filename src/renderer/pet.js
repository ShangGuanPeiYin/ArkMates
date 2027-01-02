// Spine advances a queued track using the last *applied* timestamp. After a
// long pause, apply elapsed time, then let the queued idle track take over
// before the first visible draw. No hidden-frame loop or catch-up rendering.
function advanceHiddenPose(spine, now = Date.now()) {
  if (!spine?.lastTime) return;
  const elapsed = Math.max(0, (now - spine.lastTime) / 1000);
  spine.lastTime = now;
  spine.update(elapsed);
  if (spine.state.tracks[0]?.next) spine.update(0);
}

const APPROVAL_LINE = '博士，这里有个权限需要你审批。';
const TOOL_LABELS = {
  antigravity: 'Antigravity', codex: 'Codex', dsh: 'DSH 客户端', claude: 'Claude Code',
  minimax: 'MiniMax Code', kimi: 'Kimi Code', mimo: 'MiMo Code',
};

function statusPills(active, approvals) {
  const labels = new Set([...approvals.map(id => TOOL_LABELS[id]).filter(Boolean), ...active]);
  return [...labels].map(label => {
    const tool = Object.keys(TOOL_LABELS).find(id => TOOL_LABELS[id] === label);
    const waiting = approvals.includes(tool);
    return { tool, label, waiting, text: label + (waiting ? ' 等待审批' : ' 运行中…') };
  });
}

// Each actor gets one performance per idle period. Automatic walks only defer it.
function createIdleSpecial(ready, play) {
  let timer;
  function attempt() {
    if (ready()) play();
    else timer = setTimeout(attempt, 1000);
  }
  return function reset(enabled, seconds = 30) {
    clearTimeout(timer);
    if (enabled) timer = setTimeout(attempt, seconds * 1000);
  };
}

// Sit uses the skeleton origin as the seat. Only fit the pose if its
// dangling feet would extend beyond the physical display.
function seatedOffset(model, clip, Point = PIXI.Point) {
  if (clip?.toLowerCase() !== 'sit') return 0;
  // Spine mesh vertices may still contain the previous pose until rendered.
  const origin = new Point(), size = new Point();
  model.skeleton.getBounds(origin, size, []);
  const bottom = origin.y + size.y;
  return size.y > 0 && Number.isFinite(bottom) ? bottom : 0;
}

// The scene computes the screen fit before PIXI updates world transforms.
// Advance Spine here exactly once so the fit and the draw share a pose.
function advancePetFrame(model, fit, now = Date.now()) {
  if (!model) return;
  const elapsed = model.lastTime ? Math.max(0, now - model.lastTime) / 1000 : 0;
  model.lastTime = now;
  model.update(elapsed);
  fit();
}

// Non-looping interactions can already have idle queued. Preserve that queue
// unless a seated sleeper is changing its actual sleep clip.
function keepsLoop(current, kind, track, clip) {
  return current === kind && !!track && (kind !== 'sleep' || track.animation.name === clip);
}

function mixSeconds(from, to, previousClip, nextClip) {
  // Releasing the neighbouring seat can change Sit to Sleep without
  // changing the logical sleep state. Blend the actual clips in that case.
  if (from === 'sleep' && to === 'sleep' && previousClip && nextClip) {
    from = previousClip.toLowerCase();
    to = nextClip.toLowerCase();
  }
  if (!from || from === to) return 0;
  if (to === 'sleep') return .60;
  if (to === 'sit') return .40;
  if (from === 'sleep') return .50;
  if (from === 'sit') return .35;
  if (to === 'interact') return .10;
  if (to === 'special') return .25;
  if (to === 'move') return .15;
  return from === 'move' ? .20 : .25;
}

// Sample independently because the first blended frame is still standing.
function measureSeat(model, name) {
  if (name?.toLowerCase() !== 'sit') return 0;
  const skeleton = new model.skeleton.constructor(model.skeleton.data);
  const state = new model.state.constructor(model.state.data);
  const entry = state.setAnimation(0, name, true);
  let drop = 0;
  for (let i = 0; i <= 12; i++) {
    state.update(i ? entry.animation.duration / 12 : 0);
    state.apply(skeleton);
    skeleton.updateWorldTransform();
    drop = Math.max(drop, seatedOffset({ skeleton }, name));
  }
  return drop;
}

function seatLift(scale, drop, room, bottomPadding = Infinity) {
  // Keep the seat on a raised edge even when dangling accessories clip.
  if (room >= bottomPadding) return 0;
  // Only move up by the overflow, leaving one pixel for rounding.
  return drop > 0 && room >= 0 ? Math.max(0, scale * drop - room + 1) : 0;
}
if (typeof module !== 'undefined') module.exports = { ...require('./restPose'), createIdleSpecial, advanceHiddenPose, statusPills, APPROVAL_LINE, seatedOffset, seatLift, keepsLoop, mixSeconds, measureSeat, advancePetFrame };

function createPetActor(root, petId, api, acquireModel) {
  const part = name => root.querySelector('[data-part="' + name + '"]');
  const lifecycle = new AbortController();
  function listen(type, callback, capture = false) {
    window.addEventListener(type, callback, { capture, signal: lifecycle.signal });
  }
  const hitBox = part('body-hit');
  const ACTOR_W = 360;
  const ACTOR_H = 420;
  const GROUND = ACTOR_H - 24;
  const DRAW_H = ACTOR_H + 96;
  const petActor = part('pet-actor');
  const stageWrap = part('stage-wrap');
  stageWrap.style.height = DRAW_H + 'px';
  const topOverlay = part('top-overlay');
  const statusList = part('status-list');
  const todoCard = part('todo-card');
  const todoToggle = part('todo-toggle');
  const todoSummary = part('todo-summary');
  const todoCaret = part('todo-caret');
  const todoManage = part('todo-manage');
  const todoList = part('todo-list');
  let todoCollapsed = true;
  todoToggle?.addEventListener('click', (e) => {
    e.stopPropagation();
    todoCollapsed = !todoCollapsed;
    todoCard?.classList.toggle('collapsed', todoCollapsed);
    if (todoCaret) todoCaret.textContent = todoCollapsed ? '▸' : '▾';
    overlayReady = false;
    requestAnimationFrame(positionOverlay);
  });
  todoManage?.addEventListener('click', (e) => {
    e.stopPropagation();
    window.arkPet?.focusGuard?.('open').catch(() => {});
  });
  const pomodoroPill = part('pomodoro-pill');
  const pomodoroText = part('pomodoro-text');
  const passCancelBtn = part('pass-cancel');
  let pillMode = '';
  passCancelBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const action = pillMode === 'break' ? 'cancel-break' : 'cancel-pass';
    window.arkPet?.focusGuard?.(action).catch(() => {});
  });
  const alertBubble = part('alert-bubble');
  const alertTag = part('alert-tag');
  const alertTitle = part('alert-title');
  const alertDetail = part('alert-detail');
  const alertClose = part('alert-close');

  const guide = part('track-guide');
  let guideFadingUntil = 0;
  let gliding = false;
  const overlay = {};
  let overlayReady = false;
  function overlayBounds() {
    if (statusList.classList.contains('hidden') && alertBubble.classList.contains('hidden') &&
        pomodoroPill.classList.contains('hidden') && (!todoCard || todoCard.classList.contains('hidden'))) return null;
    // A content change invalidates the previous measurement before the
    // next animation frame. Never use the old size for a larger bubble.
    if (!overlayReady) positionOverlay();
    overlay.center = lastAppliedOverlayLeft;
    return overlay;
  }
  let loadingReported = false, readyReported = false;
  function reportReady() {
    if (readyReported || lifecycle.signal.aborted) return;
    readyReported = true;
    window.arkPet?.rendererReady?.(petId);
  }
  const app = createPetLayer({
    root, stageWrap, width: ACTOR_W, height: DRAW_H,
    onFirstFrame: reportReady,
    separate: () => stageWrap.classList.contains('pet-land') ||
      guide.dataset.mode !== 'off' || performance.now() < guideFadingUntil,
    overlayBounds,
    animating: () => gliding,
    phase: () => (gliding || isWalkingNow || poseMix) ? 'move' : posture,
    interacting: () => isDragging || Boolean(guideDrag || behaviorTrack),
    beforeRender: now => {
      if (gliding) glide(now);
      advancePetFrame(spineObj, advancePosture);
      if (posture === 'sleep' && spineObj && (poseMix || now >= nextHeadSample)) {
        positionSleepMark(now);
      }
    },
  });

  let drawing = null;
  let config = null;
  let spineObj = null;
  let animMap = { idle: null, move: null, interact: null };
  let isWorking = false;
  let isWalkingNow = false;
  let walkFacing = null;
  let walkTimeScale = 1.0;
  let currentAnimKind = null;
  let interactPauseTimer = null;
  let isDragging = false;
  let dragMoved = false;
  let dragLastScreenX = 0;
  let dragLastScreenY = 0;
  let currentAlertTool = null;
  let liveApproval = false;
  let alertHideTimer = null;
  let cachedPetTopY = null;
  let cachedOverlayW = 0;
  let viewportWidth = window.innerWidth || ACTOR_W;
  let solo = false;
  let lastAppliedOverlayLeft = null;
  let lastStatusToolsKey = '';

  // Glide uses elapsed time at both capped and display-native refresh rates.
  let renderActorX = 0;
  let targetActorX = 0;
  let targetActorVx = 0;
  let targetMinActorX = -200;
  let targetMaxActorX = 4000;
  let targetReceivedAt = performance.now();
  let lastGlideFrameAt = performance.now();

  const stopWatchingDpr = renderQuality.watchDisplayDpr(() => {
    app.stage.resetBuffer();
    applyActorTransform(!gliding && !isDragging);
  });
  listen('pagehide', stopWatchingDpr);

  function clampNum(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function updateOverlayEdgeClamp() {
    if (!topOverlay) return;
    // ResizeObserver refreshes cachedOverlayW, including a valid zero
    // when the HUD is empty. Do not force geometry reads after each glide.
    const winW = viewportWidth;
    const halfW = cachedOverlayW / 2;
    const margin = 8;
    const minLeft = margin - renderActorX + halfW;
    const maxLeft = Math.max(minLeft, winW - margin - renderActorX - halfW);
    const desiredLeft = Math.round(clampNum(spineObj?.x ?? ACTOR_W / 2, minLeft, maxLeft));
    if (desiredLeft !== lastAppliedOverlayLeft) {
      lastAppliedOverlayLeft = desiredLeft;
      topOverlay.style.left = `${desiredLeft}px`;
    }
  }

  function applyActorTransform(settled = false) {
    if (!petActor) return;
    // Snap only the displayed position. Keep the glide integrator subpixel-accurate.
    const x = settled ? renderQuality.snapToPhysicalPixel(renderActorX, window.devicePixelRatio)
      : renderActorX.toFixed(2);
    app.x = Number(x);
    petActor.style.setProperty('--pet-x', x + 'px');
    if (furniturePlan && !furniturePlan.fixed) paintFurniture();
    updateOverlayEdgeClamp();
  }

  function glide(now) {
    const dtSec = clampNum((now - lastGlideFrameAt) / 1000, 0.001, 0.1);
    lastGlideFrameAt = now;

    if (Math.abs(targetActorVx) > 0.01) {
      const elapsed = clampNum((now - targetReceivedAt) / 1000, 0, 0.12);
      const predictedX = clampNum(targetActorX + targetActorVx * elapsed, targetMinActorX, targetMaxActorX);
      renderActorX += targetActorVx * dtSec;
      const blend = 1 - Math.exp(-14 * dtSec);
      renderActorX = clampNum(renderActorX + (predictedX - renderActorX) * blend, targetMinActorX, targetMaxActorX);
      applyActorTransform();
      return;
    }

    const diff = targetActorX - renderActorX;
    if (Math.abs(diff) <= 0.15) {
      gliding = false;
      renderActorX = targetActorX;
      applyActorTransform(true);
      return;
    }
    renderActorX += diff * (1 - Math.exp(-18 * dtSec));
    applyActorTransform();
  }

  function syncActorPos(pos) {
    if (!pos || !Number.isFinite(pos.actorX)) return;
    targetActorX = pos.actorX;
    targetActorVx = Number.isFinite(pos.vx) ? pos.vx : 0;
    const minX = Number.isFinite(pos.glideMinActorX) ? pos.glideMinActorX : pos.minActorX;
    const maxX = Number.isFinite(pos.glideMaxActorX) ? pos.glideMaxActorX : pos.maxActorX;
    // Include the last rendered frame when IPC advances faster than display refresh.
    targetMinActorX = Math.min(renderActorX, pos.actorX, Number.isFinite(minX) ? minX : targetMinActorX);
    targetMaxActorX = Math.max(renderActorX, pos.actorX, Number.isFinite(maxX) ? maxX : targetMaxActorX);
    targetReceivedAt = performance.now();

    if (pos.immediate || isDragging) {
      gliding = false;
      renderActorX = pos.actorX;
      applyActorTransform(!isDragging && Math.abs(targetActorVx) <= 0.01);
      return;
    }

    if (!gliding) {
      lastGlideFrameAt = performance.now();
      if (!spineObj && drawing) app.start();
    }
    gliding = true;
  }

  const player = createAudioPlayer(api, () => config);
  const routine = PetRoutine.create();
  const sleepMark = part('sleep-mark');
  let posture = 'active', routineTimer;
  let seatOffset = 0;
  let poseFit, fitRoot, fittedRootX;
  let seatDrop = 0, poseMix = null, pendingPat = false;
  let queuedBehavior = null, behaviorTrack = null;
  const requests = FurnitureView.requests(api.requestFurniture);
  const measurements = new Map();
  let intended = 'active', furniturePlan = null, changingModel = false;

  function paintFurniture() {
    api.showFurniture(furniturePlan, app.x + ACTOR_W / 2, (parseFloat(root.style.top) || 0) + GROUND);
  }

  function facing() {
    return walkFacing !== null && (isWalkingNow || config.walk?.enabled !== false)
      ? walkFacing : (config.flipX ? -1 : 1);
  }

  function releaseBehavior() {
    queuedBehavior = null;
    if (behaviorTrack) behaviorTrack.listener = null;
    behaviorTrack = null;
    api.setWalkPause('behavior', false);
  }

  function runBehavior() {
    if (!queuedBehavior || poseMix) return;
    const kind = queuedBehavior;
    queuedBehavior = null;
    if (kind === 'special' || kind === 'interact') {
      behaviorTrack = playAnim(kind, false, true);
      if (behaviorTrack) {
        behaviorTrack.listener = { end: releaseBehavior };
        return;
      }
    } else if (posture === 'active') {
      playAnim('idle');
    }
    releaseBehavior();
  }

  let trial;
  function reportTrial(code) {
    if (!trial) return;
    api.furnitureResult(trial.id, code);
    trial = null;
  }
  api.onBehavior((kind, requestId) => {
    if (!drawing || !spineObj || changingModel || isDragging) {
      if (requestId) api.furnitureResult(requestId, isDragging ? 'cancelled' : 'loading');
      return;
    }
    if (kind !== 'auto' && !resolveAnimations.available(spineObj).includes(kind)) {
      if (requestId) api.furnitureResult(requestId, 'missing');
      return;
    }
    reportTrial('cancelled');
    if (requestId) trial = { id: requestId, kind };
    app.interact?.();
    api.setWalkPause('behavior', true);
    if (behaviorTrack) behaviorTrack.listener = null;
    behaviorTrack = null;
    pendingPat = false;
    clearTimeout(interactPauseTimer);
    api.setWalkPause('interact', false);
    releaseSpecial();
    api.manualWalk(kind === 'move');
    queuedBehavior = kind;
    if (!spineObj.state.tracks[0]?.loop) currentAnimKind = null;
    tickRoutine(true, kind);
    if (kind === 'auto') reportTrial('auto');
    resetSpecial();
    runBehavior();
  });
  function alignPose(entry, origin) {
    const target = animMap[furniturePlan?.phase || posture]?.toLowerCase() === 'sit' ? seatDrop : 0;
    poseMix = { entry, from: seatOffset, target, origin, t: 0 };
    advancePosture();
  }

  function advancePosture() {
    if (!spineObj) return;
    // A hidden actor may resume halfway through a Spine mix after the
    // posture timer has finished. Keep following its actual root position.
    if (!poseMix) {
      if (fitRoot && fitRoot.x !== fittedRootX) applyVisualTransform();
      return;
    }
    const { entry, from, target } = poseMix;
    const t = drawing && entry && entry === spineObj.state.tracks[0] && entry.mixingFrom && entry.mixDuration
      ? Math.min(1, entry.mixTime / entry.mixDuration) : 1;
    poseMix.t = t;
    const interpolated = from + (target - from) * t;
    // Bone rotation can extend a foot below the interpolated end points.
    seatOffset = t < 1 && (from || target)
      ? Math.max(interpolated, seatedOffset(spineObj, 'sit')) : interpolated;
    applyVisualTransform();
    if (t < 1) return;
    poseMix = null;
    refreshRestHeadY();
    positionOverlay();
    if (posture === 'active') {
      api.setWalkPause('rest', false);
      if (pendingPat && !isDragging && drawing) {
        api.setWalkPause('behavior', true);
        queuedBehavior = 'interact';
      } else if (isWalkingNow && requests.pending) playAnim('move', true, false, walkTimeScale);
      pendingPat = false;
    }
    runBehavior();
  }
  function setPosture(next, plan = null) {
    if (next !== 'active') api.setWalkPause('rest', true);
    if (next !== posture || furniturePlan !== plan) {
      const origin = spineObj && (furniturePlan || plan || poseMix?.origin) ? {
        x: spineObj.x - ACTOR_W / 2, lift: GROUND - spineObj.y, scale: Math.abs(spineObj.scale.y),
        dir: Math.sign(spineObj.scale.x),
      } : null;
      furniturePlan = plan;
      paintFurniture();
      posture = next;
      releaseSpecial();
      resetSpecial();
      poseMix = null;
      const entry = playAnim(posture === 'active' ? 'idle' : posture);
      if (spineObj) {
        spineObj.update(0);
        alignPose(entry, origin);
      } else if (posture === 'active') api.setWalkPause('rest', false);
    }
    sleepMark.hidden = !drawing || posture !== 'sleep';
    nextHeadSample = 0;
    sleepMark.classList.toggle('asleep', posture === 'sleep');
  }

  function seek(phase, cfg, arrive, retry = false) {
    if (!drawing || isDragging || changingModel || !spineObj || phase === 'active') return false;
    const prefs = Furniture.preferences(config, petId);
    if (!prefs.enabled || (phase === 'drop' && prefs.mode !== 'fixed')) return false;
    const choice = prefs.mode !== 'fixed' ? prefs[phase] :
      phase !== 'drop' && !Furniture.fixedEnabled(prefs, phase) ? 'none' : undefined;
    const payload = FurnitureView.requestFor(phase, resolveAnimations.available(spineObj),
      PetRoutine.nightStart(Date.now(), cfg) != null, facing(), choice);
    if (!payload) return false;
    if (retry) payload.retry = true;
    // Leave the old reservation in place for a sit-to-sleep upgrade. The main
    // process can reuse it without standing up or giving the seat to a sibling.
    releaseBehavior();
    releaseSpecial();
    clearTimeout(interactPauseTimer);
    api.setWalkPause('interact', false);
    api.setWalkPause('rest', false);
    requests.start(payload, arrive);
    resetSpecial();
    return true;
  }

  function tickRoutine(input = false, command, refresh = false, arrived = null, retry = false) {
    clearTimeout(routineTimer);
    if (!config || lifecycle.signal.aborted) return;
    const cfg = PetRoutine.clean(config.routine, config.routineDefaults || PetRoutine.defaults);
    const next = routine.update(Date.now(), cfg, input || isDragging, command);
    if (trial && trial.kind !== 'auto' && (next !== trial.kind || !drawing || changingModel)) reportTrial('cancelled');
    // A second explicit preview can take a seat that was occupied last time.
    const preview = command === 'sit' || command === 'sleep';
    if (next !== intended || refresh || preview || (input && requests.pending)) {
      const track = spineObj?.state.tracks[0];
      const finishing = !refresh && !command && next === 'sit' && posture === 'active' && track && !track.loop && !track.isComplete();
      if (!finishing) {
        intended = next;
        const finish = (plan, code) => {
          setPosture(next, plan);
          if (plan && next === 'sit') routine.seated(Date.now());
          if (trial?.kind === next) {
            const expected = animMap[plan?.phase || next];
            reportTrial(expected && spineObj?.state.tracks[0]?.animation.name === expected ? code : 'cancelled');
          }
        };
        if (arrived) finish(arrived, 'arrived');
        else if (!seek(next, cfg, finish, retry)) {
          requests.cancel();
          finish(null, 'rest');
        }
      }
    }
    routineTimer = setTimeout(tickRoutine, next !== intended ? 250 : routine.delay(Date.now()));
  }

  let specialTrack;
  function releaseSpecial() {
    if (!specialTrack) return;
    specialTrack.listener = null;
    specialTrack = null;
    api.setWalkPause('special', false);
  }

  const scheduleSpecial = createIdleSpecial(
    () => !isWalkingNow && !gliding && !currentAlertTool &&
      guide.dataset.mode !== 'edit' && spineObj?.state.tracks[0]?.animation.name === animMap.idle,
    () => {
      specialTrack = playAnim('special', false, true);
      if (!specialTrack) return;
      api.setWalkPause('special', true);
      specialTrack.listener = { end: releaseSpecial };
    },
  );

  function resetSpecial() {
    scheduleSpecial(posture === 'active' && !requests.pending && drawing && animMap.special && !isWorking && !isDragging, config?.idleSpecialSeconds);
  }

  function playAnim(kind, loop = true, fallbackToIdle = false, timeScale = 1.0) {
    if (!spineObj || behaviorTrack) return;
    if (posture !== 'active' && kind !== posture) return;
    if (poseMix && posture === 'active') return;
    if (kind === 'interact') {
      app.interact?.();
      resetSpecial();
    }
    // A sleeper may keep a shared seat when the other seat is occupied.
    const animName = animMap[kind === 'sleep' && furniturePlan?.phase === 'sit' ? 'sit' : kind] || animMap.idle;
    if (!animName) {
      if (['idle','sit','sleep'].includes(kind)) {
        spineObj.state.clearTrack(0);
        spineObj.skeleton.setToSetupPose();
        currentAnimKind = null;
      }
      return;
    }
    try {
      if (drawing === false && (!loop || kind !== currentAnimKind)) advanceHiddenPose(spineObj);
      const targetScale = kind === 'move' ? timeScale : 1.0;
      const state = spineObj.state;
      const prev = state.tracks[0];
      if (loop && keepsLoop(currentAnimKind, kind, prev, animName)) {
        if (kind === 'move') prev.timeScale = targetScale;
        return;
      }
      if (specialTrack) releaseSpecial();
      const from = prev?.loop ? currentAnimKind : prev ? 'interact' : null;
      if (prev) {
        state.data.setMix(prev.animation.name, animName, mixSeconds(from, kind, prev.animation.name, animName));
        if (from === 'move' && !isWalkingNow) prev.timeScale = 0;
      }
      currentAnimKind = kind;
      const entry = spineObj.state.setAnimation(0, animName, loop);
      entry.timeScale = targetScale;
      if (!loop && fallbackToIdle && animMap.idle) {
        currentAnimKind = 'idle';
        state.data.setMix(animName, animMap.idle, mixSeconds(kind, 'idle'));
        state.addAnimation(0, animMap.idle, true, entry.animation.duration);
      }
      return entry;
    } catch {
      // Ignore missing animation name edge cases.
    }
  }

  function refreshRestHeadY() {
    if (!spineObj) {
      cachedPetTopY = ACTOR_H - 180;
      return;
    }
    const b = spineObj.getBounds();
    if (b.height > 10) {
      cachedPetTopY = clampNum(b.y, 40, ACTOR_H - 60);
    }
  }

  let nextHeadSample = 0;
  const headVertices = [];
  function positionSleepMark(now) {
    nextHeadSample = now + 100;
    const head = sleepingHead(spineObj.skeleton, headVertices);
    const x = head ? spineObj.x + head.x * spineObj.scale.x : spineObj.x;
    const y = head ? spineObj.y + head.y * spineObj.scale.y : cachedPetTopY ?? GROUND;
    const margin = 32;
    const left = clampNum(x, margin - renderActorX, viewportWidth - renderActorX - margin);
    sleepMark.style.left = Math.round(left) + 'px';
    sleepMark.style.bottom = Math.round(Math.min(ACTOR_H - 48, ACTOR_H - y + 5)) + 'px';
  }

  function positionOverlay() {
    if (!topOverlay) return;
    const petTopY = Number.isFinite(cachedPetTopY) ? cachedPetTopY : ACTOR_H - 180;
    cachedOverlayW = topOverlay.offsetWidth || 0;
    const overlayH = topOverlay.offsetHeight || 0;
    const margin = 8;

    // Anchor 10px directly above the operator's rest head height, without clipping past the top edge
    let desiredBottom = ACTOR_H - petTopY + 10;
    const fontSize = Math.min(32, Math.max(14, 24 * (config?.scale ?? .75)));
    sleepMark.style.fontSize = fontSize + 'px';
    if (posture === 'sleep' && spineObj) {
      positionSleepMark(performance.now());
      desiredBottom = Math.max(desiredBottom, parseFloat(sleepMark.style.bottom) + fontSize * 1.4 + 20);
    }
    const maxBottom = Math.max(margin, ACTOR_H - overlayH - margin);
    const clampedBottom = Math.max(margin, Math.min(maxBottom, desiredBottom));

    overlay.bottom = Math.round(clampedBottom) + DRAW_H - ACTOR_H;
    overlay.height = overlayH;
    overlay.width = cachedOverlayW;
    overlayReady = true;
    topOverlay.style.bottom = `${Math.round(clampedBottom)}px`;
    updateOverlayEdgeClamp();
  }

  function applyVisualTransform(updateAnchor = false) {
    if (!spineObj || !config) return;
    const baseScale = (Number(config.scale) || 0.75) * 0.62;
    const room = Math.min(DRAW_H, window.innerHeight - (parseFloat(root.style.top) || 0)) - GROUND;
    const lift = seatLift(baseScale, seatOffset, room, ACTOR_H - GROUND);
    let dir = facing();
    fittedRootX = fitRoot?.x;
    const fit = poseFit && PetAnimationPatches.fitPose(poseFit, fittedRootX, baseScale);
    let scale = fit ? fit.scale : baseScale;
    let x = 0, raised = fit && !seatOffset ? fit.lift : lift;
    if (furniturePlan) {
      const { phase } = furniturePlan;
      if (!measurements.has(phase)) {
        const sleep = phase === 'sleep';
        measurements.set(phase, FurnitureView.measure(spineObj, animMap[phase],
          sleep ? sleepingHead : null,
          sleep ? sample => prepareSleepPose(sample, animMap.idle, animMap.sleep) : null));
      }
      const half = ACTOR_W / 2;
      const pose = FurnitureView.fit(furniturePlan, measurements.get(phase), dir, scale,
        Math.max(-half, -app.x - half), Math.min(half, viewportWidth - app.x - half),
        GROUND + Math.min(0, parseFloat(root.style.top) || 0), room);
      x = pose.x;
      dir = pose.dir;
      raised = pose.lift;
      scale = pose.scale;
    }
    if (poseMix?.origin) {
      const { origin, t } = poseMix;
      if (!furniturePlan && t < 1) dir = origin.dir || dir;
      x = origin.x + (x - origin.x) * t;
      scale = origin.scale + (scale - origin.scale) * t;
      raised = origin.lift + (raised - origin.lift) * t;
    }
    if (furniturePlan || poseMix?.origin) {
      // A prone rig can have its origin below the support. Only apply real
      // clearance constraints, never clamp the interpolated lift to zero.
      if (fit) raised = Math.max(raised, fit.lift);
      const overflow = seatLift(scale, seatOffset, room, ACTOR_H - GROUND);
      if (overflow > 0) raised = Math.max(raised, overflow);
    }
    spineObj.scale.set(scale * dir, scale);
    spineObj.alpha = Math.max(0.25, Math.min(1, Number(config.opacity) || 1));
    spineObj.x = ACTOR_W / 2 + x;
    spineObj.y = GROUND - raised;
    if (updateAnchor || !Number.isFinite(cachedPetTopY)) {
      requestAnimationFrame(() => {
        refreshRestHeadY();
        positionOverlay();
      });
    }
  }

  listen('resize', () => {
    viewportWidth = window.innerWidth || ACTOR_W;
    if (seatOffset || furniturePlan) applyVisualTransform(true);
    overlayReady = false;
    updateOverlayEdgeClamp();
  });

  let currentModel;
  let loadVersion = 0;
  async function loadOperator(operatorId, reload = false) {
    const request = ++loadVersion;
    let next, assets;
    if (!loadingReported) {
      loadingReported = true;
      window.arkPet?.rendererLoading?.(petId);
    }
    try {
      assets = await api.getOperatorAssets(operatorId);
      if (request !== loadVersion) return;
      if (assets && !reload && spineObj && root.dataset.operator === assets.id) return;
      if (!assets) {
        showBubble('欢迎使用 ArkMates', '尚未配置干员素材库', '点击此气泡打开设置终端，可在线下载或选择已有目录', '__open_settings__', 0);
        reportReady();
        return;
      }
      next = await acquireModel(assets.skelUrl);
      const { resource } = next;
      if (request !== loadVersion) return;
      if (!resource || !resource.spineData) {
        throw new Error('SpineData empty');
      }
      renderQuality.applySpineTextureClarity(resource, PIXI, config.performance);
      const { data, fit } = PetAnimationPatches.apply(resource.spineData, assets.id, assets.animationPatch);
      const replacement = new PIXI.spine.Spine(data);
      replacement.autoUpdate = false;

      releaseBehavior();
      releaseSpecial();
      if (spineObj) {
        app.stage.removeChild(spineObj);
        spineObj.destroy({ children: true });
        spineObj = null;
      }

      currentModel?.release();
      currentModel = next;
      next = null;
      poseMix = null;
      pendingPat = false;
      spineObj = replacement;
      measurements.clear();
      poseFit = fit;
      fitRoot = fit ? replacement.skeleton.bones[0] : null;
      seatOffset = 0;
      animMap = resolveAnimations(spineObj);
      const clip = key => spineObj.skeleton.data.animations.find(a => a.duration > 0 && a.name.toLowerCase() === key)?.name;
      animMap.sit = clip('sit') || animMap.idle;
      animMap.sleep = clip('sleep') || animMap.sit;
      prepareSleepPose(spineObj, animMap.idle, animMap.sleep);
      seatDrop = measureSeat(spineObj, animMap.sit);
      resetSpecial();
      currentAnimKind = null;
      cachedPetTopY = null;
      app.stage.resetBuffer();
      app.stage.addChild(spineObj);
      if (drawing) app.start(publishHitRegions);
      applyVisualTransform(false);
      // Sample rest-pose head height once so status pills stay rock-steady while walking
      playAnim(posture === 'active' ? 'idle' : posture, true);
      try {
        spineObj.update(0);
        alignPose();
      } catch {
        // Ignore initial tick edge cases.
      }
      refreshRestHeadY();
      positionOverlay();
      if (isWalkingNow) {
        playAnim('move', true, false, walkTimeScale);
      } else if (isWorking && config?.walk?.walkWhileWorking === false) {
        playAnim('move', true, false, 1.0);
      }
      if (currentAlertTool === '__open_settings__') hideBubble();
      root.dataset.operator = assets.id;
      delete root.dataset.error;
      if (document.querySelector('[data-pet]') === root) {
        window.__petLoadedOperator = assets.id;
        window.__petAnimations = Object.values(animMap);
      }
    } catch (err) {
      if (request !== loadVersion) return;
      root.dataset.error = String(err.message || err);
      window.arkPet?.modelFailure?.();
      if (document.querySelector('[data-pet]') === root) window.__petLoadError = root.dataset.error;
      showBubble('模型加载失败', assets?.name || operatorId, root.dataset.error, null);
      reportReady();
    } finally {
      next?.release();
      // Reusing a cached model and keeping the old one after a failed
      // lookup both need to restore its actions. A stale load must not.
      if (request === loadVersion) {
        changingModel = false;
        api.furnitureActions(spineObj ? resolveAnimations.available(spineObj) : []);
        tickRoutine(false, undefined, true);
      }
    }
  }

  function showBubble(tag, title, detail, toolId = null, autoHideMs = 10000, approval = false) {
    clearDaily();
    currentAlertTool = toolId;
    liveApproval = approval;
    alertBubble.classList.toggle('approval', title === APPROVAL_LINE);
    alertTag.textContent = tag;
    alertTitle.textContent = title;
    alertDetail.textContent = detail;
    alertBubble.classList.remove('hidden');
    overlayReady = false;
    api.setWalkPause('alert', true);
    requestAnimationFrame(positionOverlay);

    if (alertHideTimer) clearTimeout(alertHideTimer);
    if (autoHideMs > 0) {
      alertHideTimer = setTimeout(hideBubble, autoHideMs);
    }
  }

  function hideBubble() {
    clearDaily();
    if (alertHideTimer) clearTimeout(alertHideTimer);
    alertBubble.classList.add('hidden');
    overlayReady = false;
    currentAlertTool = null;
    liveApproval = false;
    api.setWalkPause('alert', false);
  }

  const overlayObserver = new ResizeObserver(positionOverlay);
  overlayObserver.observe(topOverlay);

  function petRectangles(updateHitBox = false) {
    if (!spineObj) return null;
    const b = spineObj.getBounds(true);
    // Clip to the actual canvas, including the landing animation.
    const stage = stageWrap.getBoundingClientRect();
    const sx = stage.width / ACTOR_W;
    const sy = stage.height / DRAW_H;
    const rect = pad => [
      stage.left + Math.max(0, b.x - pad) * sx,
      stage.top + Math.max(0, b.y - pad) * sy,
      stage.left + Math.min(ACTOR_W, b.x + b.width + pad) * sx,
      stage.top + Math.min(DRAW_H, b.y + b.height + pad) * sy,
    ];
    const hit = rect(10);
    let hitTransform;
    if (updateHitBox && !solo && sx && sy) {
      const edges = [(hit[0] - stage.left) / sx, (hit[1] - stage.top) / sy,
        (hit[2] - hit[0]) / sx, (hit[3] - hit[1]) / sy];
      const [x, y, width, height] = edges;
      hitTransform = `translate(${x}px, ${y}px) scale(${Math.max(0, width)}, ${Math.max(0, height)})`;
    }
    return { hit, body: rect(0), hitTransform };
  }

  function isPointOverPet(x, y) {
    const r = petRectangles()?.hit;
    return r && x >= r[0] && y >= r[1] && x < r[2] && y < r[3];
  }

  const guideTools = guide.querySelector('.guide-tools');
  const guideLeft = guide.querySelector('[data-drag="left"] span');
  const guideRight = guide.querySelector('[data-drag="right"] span');
  const readout = part('guide-readout');
  const guideTargets = [...guide.querySelectorAll(':scope > [data-drag]'), guideTools];
  let guideDrag = null;
  let dragFrame = null;
  let guideHandles = [];

  function measureGuide() {
    if (guide.dataset.mode !== 'edit') return [];
    return guideTargets.map(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const offset = parseFloat(root.style.top) || 0;
      return [left, top - offset, right, bottom - offset];
    });
  }

  function moveGuide(event) {
    if (!guideDrag || event.pointerId !== guideDrag.id) return;
    guideDrag.action.dx = event.screenX - guideDrag.x;
    guideDrag.action.dy = event.screenY - guideDrag.y;
    if (dragFrame !== null) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = null;
      api.updateGuide(guideDrag.action);
    });
  }

  function releaseGuide(event, commit = true) {
    if (!guideDrag || (event && event.pointerId !== guideDrag.id)) return;
    const { target, id, action } = guideDrag;
    guideDrag = null;
    if (dragFrame !== null) cancelAnimationFrame(dragFrame);
    dragFrame = null;
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
    if (commit) {
      api.updateGuide(action, true);
      api.guideDragging(false);
    }
  }

  guide.addEventListener('pointerdown', event => {
    const target = event.target.closest('[data-drag]');
    if (!target || guide.dataset.mode !== 'edit' || guideDrag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    target.setPointerCapture(event.pointerId);
    guideDrag = {
      target, id: event.pointerId, x: event.screenX, y: event.screenY,
      action: { type: target.dataset.drag, dx: 0, dy: 0 },
    };
    app.interact?.();
    api.guideDragging(true);
  });
  // A fast release can land on another element before pointer capture takes effect.
  listen('pointermove', moveGuide, true);
  listen('pointerup', event => {
    moveGuide(event);
    releaseGuide(event);
  }, true);
  for (const type of ['pointercancel', 'lostpointercapture']) {
    listen(type, event => releaseGuide(event), true);
  }
  listen('blur', () => releaseGuide());
  function finishGuide() {
    releaseGuide();
    api.setGuide('off');
  }
  part('guide-done').addEventListener('click', finishGuide);
  listen('keydown', event => {
    if (event.key === 'Escape' && guide.dataset.mode !== 'off') {
      event.preventDefault();
      event.stopImmediatePropagation();
      finishGuide();
    }
  }, true);

  api.onGuideState(({ mode, geometry: g, fade }) => {
    guideFadingUntil = fade ? performance.now() + 200 : 0;
    const editing = mode === 'edit';
    if (!editing) releaseGuide(null, false);
    guide.inert = !editing;
    guide.setAttribute('aria-hidden', String(!editing));
    guide.classList.toggle('fading', Boolean(fade));
    guide.dataset.mode = mode;
    if (mode !== 'off') {
      guide.style.setProperty('--foot', g.baselineBottomPx + 'px');
      guide.style.setProperty('--start', g.leftX + 'px');
      guide.style.setProperty('--span', g.spanPx + 'px');
      guide.classList.toggle('narrow', g.spanPx < 88);
      guideLeft.textContent = '◀ ' + g.minPct + '%';
      guideRight.textContent = g.maxPct + '% ▶';
      readout.textContent = g.minPct + '% — ' + g.maxPct + '% · ' +
        (editing ? '' : '高度 ') + '+' + g.groundOffsetPx + ' px';
    }
    guideHandles = measureGuide();
    publishHitRegions();
  });

  let previousRegions = '';
  function readHitRegions() {
    const { hit: pet, body, hitTransform } = petRectangles(true) || {};
    const regions = pet ? [pet] : [];
    function addOverlay(el) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) regions.push([r.left, r.top, r.right, r.bottom]);
    }
    if (!statusList.classList.contains('hidden')) {
      for (const el of statusList.children) addOverlay(el);
    }
    if (todoCard && !todoCard.classList.contains('hidden')) addOverlay(todoCard);
    if (!pomodoroPill.classList.contains('hidden')) addOverlay(pomodoroPill);
    if (!alertBubble.classList.contains('hidden')) addOverlay(alertBubble);
    if (hitTransform) hitBox.style.transform = hitTransform;
    const offset = parseFloat(root.style.top) || 0;
    const local = rect => offset && rect ? [rect[0], rect[1] - offset, rect[2], rect[3] - offset] : rect;
    const localRegions = regions.map(local);
    const localBody = local(body);
    const key = JSON.stringify([localRegions, guideHandles, localBody]);
    if (key === previousRegions) return;
    previousRegions = key;
    return [localRegions, guideHandles, localBody];
  }

  function publishHitRegions() {
    const regions = readHitRegions();
    if (regions) api.setHitRegions(...regions);
  }

  // Visibility comes from the deployment list. With backgroundThrottling off,
  // document.hidden can remain false even after the native window is hidden.
  let surfaceVisible = true;
  let stopSampling;
  function syncDrawing(cfg) {
    const visible = surfaceVisible && cfg.pets?.find(p => p.id === petId)?.visible !== false;
    if (visible === drawing) return;
    drawing = visible;
    tickRoutine(false, undefined, true);
    resetSpecial();
    overlayReady = false;
    if (!visible) {
      // Mouse events still arrive for other actors in this same document.
      isDragging = false;
      dragMoved = false;
      stopSampling?.();
      stopSampling = null;
      pendingPat = false;
      releaseBehavior();
      advancePosture();
      app.stop();
      gliding = false;
      renderActorX = targetActorX;
      applyActorTransform(true);
      return;
    }
    if (spineObj) {
      if (!changingModel) api.furnitureActions(resolveAnimations.available(spineObj));
      advanceHiddenPose(spineObj);
      previousRegions = '';
    }
    // All actors restored together share one draw. Publish the updated
    // bounds after that draw, before the browser presents the frame.
    app.start(spineObj ? publishHitRegions : null);
    stopSampling = api.sampleRegions(() => isDragging ? null : readHitRegions());
  }

  function cancelDrag() {
    if (!isDragging) return;
    isDragging = false;
    resetSpecial();
    if (dragMoved) api.saveWindowPos();
    else api.setWalkPause('drag', false);
    dragMoved = false;
  }
  listen('blur', cancelDrag);
  listen('pointercancel', cancelDrag, true);

  listen('mousemove', (e) => {
    if (isDragging) {
      if (!config?.lockPosition) {
        const dx = e.screenX - dragLastScreenX;
        const dy = e.screenY - dragLastScreenY;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          pendingPat = false;
          dragMoved = true;
          dragLastScreenX = e.screenX;
          dragLastScreenY = e.screenY;
          renderActorX += dx;
          targetActorX = renderActorX;
          targetActorVx = 0;
          applyActorTransform();
          api.moveWindowBy(dx, dy);
        }
      }
    }
  });

  stageWrap.addEventListener('mousedown', (e) => {
    if (guide.dataset.mode === 'edit') return;
    if (e.button === 0 && isPointOverPet(e.clientX, e.clientY)) {
      stageWrap.classList.remove('pet-land');
      isDragging = true;
      app.interact?.();
      if (queuedBehavior || behaviorTrack) releaseBehavior();
      tickRoutine(true);
      resetSpecial();
      dragMoved = false;
      dragLastScreenX = e.screenX;
      dragLastScreenY = e.screenY;
      api.setWalkPause('drag', true);
    } else if (e.button === 2 && isPointOverPet(e.clientX, e.clientY)) {
      resetSpecial();
      api.showContextMenu(resolveAnimations.available(spineObj));
    }
  });

  listen('mouseup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    tickRoutine(true);
    resetSpecial();
    if (dragMoved && !gliding) applyActorTransform(true);
    publishHitRegions();
    if (dragMoved) {
      // Release the drag pause and start recovery atomically in the main process.
      api.saveWindowPos();
      const cfg = PetRoutine.clean(config.routine, config.routineDefaults || PetRoutine.defaults);
      seek('drop', cfg, plan => {
        if (plan) tickRoutine(true, plan.phase, false, plan);
        else resetSpecial();
      });
      return;
    }
    api.setWalkPause('drag', false);
    if (e.button === 0) {
      player.click();
      // Single click headpat interaction: pause walking briefly while playing interact animation
      api.setWalkPause('interact', true);
      if (interactPauseTimer) clearTimeout(interactPauseTimer);
      interactPauseTimer = setTimeout(() => {
        api.setWalkPause('interact', false);
      }, 1800);
      if (poseMix && posture === 'active') pendingPat = true;
      else playAnim('interact', false, true, 1.0);
    }
  });

  stageWrap.addEventListener('dblclick', (e) => {
    if (!config?.ai.chatEnabled || !config.ai.doubleClickChat) return;
    if (isPointOverPet(e.clientX, e.clientY)) {
      publishHitRegions();
      player.cancelClick();
      api.toggleChat();
    }
  });

  alertClose.addEventListener('click', (e) => {
    e.stopPropagation();
    hideBubble();
  });

  alertBubble.addEventListener('click', () => {
    if (currentAlertTool === '__open_settings__') {
      api.openSettings();
    } else if (currentAlertTool) {
      api.focusTool(currentAlertTool);
    }
    hideBubble();
  });

  alertBubble.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (currentAlertTool === '__open_settings__') {
        api.openSettings();
      } else if (currentAlertTool) {
        api.focusTool(currentAlertTool);
      }
      hideBubble();
    } else if (e.key === 'Escape') {
      hideBubble();
    }
  });

  // Subscribe to main-process events
  api.onActorPos(syncActorPos);
  api.onPetLanded(({ impactSpeed }) => {
    if (!isDragging && !gliding) applyActorTransform(true);
    if (!isDragging && impactSpeed >= 180 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      app.interact?.();
      stageWrap.classList.add('pet-land');
    }
  });
  stageWrap.addEventListener('animationend', (event) => {
    if (event.animationName === 'petLandSquash') stageWrap.classList.remove('pet-land');
  });

  function applyPerformance(options) {
    app.setPerformance?.(options);
    api.setHitInterval?.(options?.hitMs);
    if (currentModel && options?.anisotropy !== config?.performance?.anisotropy) {
      renderQuality.applySpineTextureClarity(currentModel.resource, PIXI, options);
    }
  }

  api.onConfigChanged(async (nextCfg, refreshOperator) => {
    // Downloading the configured default may replace a fallback without changing operatorId.
    const rootChanged = nextCfg.arkPetsRoot !== config?.arkPetsRoot;
    const opChanged = nextCfg.operatorId !== config?.operatorId || refreshOperator;
    const scaleChanged = !config || nextCfg.scale !== config.scale;
    const refreshFurniture = config && (scaleChanged || nextCfg.flipX !== config.flipX ||
      nextCfg.lockPosition !== config.lockPosition || JSON.stringify(nextCfg.walk) !== JSON.stringify(config.walk) ||
      JSON.stringify(Furniture.preferences(nextCfg, petId)) !== JSON.stringify(Furniture.preferences(config, petId)) ||
      JSON.stringify(nextCfg.furnitureRoom) !== JSON.stringify(config.furnitureRoom));
    if (config && nextCfg.flipX !== config.flipX) {
      walkFacing = null;
    }
    const changed = key => JSON.stringify(nextCfg.audio[key]) !== JSON.stringify(config?.audio?.[key]);
    if (opChanged || rootChanged || changed('defaults') || changed('perOperator')) player.cancelClick();
    if (opChanged || rootChanged || !nextCfg.soundEnabled || changed('alerts') ||
        config?.approvalSpeech !== nextCfg.approvalSpeech) player.cancelAlert();
    const delayChanged = config?.idleSpecialSeconds !== nextCfg.idleSpecialSeconds;
    applyPerformance(nextCfg.performance);
    config = nextCfg;
    if (opChanged || rootChanged) {
      changingModel = true;
      api.furnitureActions(null);
    }
    const wasDrawing = drawing;
    syncDrawing(config);
    if (drawing === wasDrawing) tickRoutine(false, undefined, Boolean(refreshFurniture || changingModel));
    if (delayChanged) resetSpecial();
    if (opChanged || rootChanged) {
      await loadOperator(config.operatorId, rootChanged || refreshOperator);
    } else {
      if (scaleChanged) app.stage.resetBuffer();
      applyVisualTransform(scaleChanged);
    }
  });

  api.onWalkState((st) => {
    if (!st) return;
    isWalkingNow = Boolean(st.moving);
    if (isWalkingNow && requests.pending && posture !== 'active') setPosture('active');
    if (st.facing === 1 || st.facing === -1) {
      walkFacing = st.facing;
    }
    walkTimeScale = Number.isFinite(st.animTimeScale) ? st.animTimeScale : 1.0;
    applyVisualTransform(false);
    if (isWalkingNow) {
      playAnim('move', true, false, walkTimeScale);
    } else if (st.manual || !isWorking || config?.walk?.walkWhileWorking !== false) {
      playAnim('idle', true, false, 1.0);
    }
  });

  function renderStatusList(activeTools, approvals) {
    const nextKey = activeTools.join('|') + '/' + approvals.join('|');
    if (nextKey === lastStatusToolsKey) {
      return false;
    }
    lastStatusToolsKey = nextKey;
    overlayReady = false;
    statusList.innerHTML = '';
    if (!activeTools.length && !approvals.length) {
      statusList.classList.add('hidden');
      return true;
    }
    const frag = document.createDocumentFragment();
    for (const item of statusPills(activeTools, approvals)) {
      const { label, tool: toolId } = item;
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `status-pill${toolId ? ` tool-${toolId}` : ''}`;
      if (item.waiting) pill.classList.add('approval');
      pill.title = toolId === 'claude' ? '点击尝试切回标题含 Claude Code 的终端或编辑器' : `点击切到 ${label}`;

      const dot = document.createElement('span');
      dot.className = 'pulse-dot';
      dot.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.textContent = item.text;

      pill.appendChild(dot);
      pill.appendChild(text);
      if (toolId) {
        pill.addEventListener('click', () => api.focusTool(toolId));
      }
      frag.appendChild(pill);
    }
    statusList.appendChild(frag);
    statusList.classList.remove('hidden');
    return true;
  }

  api.onMonitorStatus((evt) => {
    const active = Array.isArray(evt.activeTools) ? evt.activeTools : [];
    const approvals = evt.approvalTools || [];
    if (liveApproval && !approvals.includes(currentAlertTool)) {
      player.cancelAlert();
      hideBubble();
    }
    if (renderStatusList(active, approvals)) requestAnimationFrame(positionOverlay);
    const wasWorking = isWorking;
    isWorking = active.length > 0;
    if (wasWorking !== isWorking) resetSpecial();
    if (isWorking) {
      if (!isWalkingNow) {
        playAnim('move', true, false, 1.0);
      }
    } else {
      if (evt.state !== 'completed' && !isWalkingNow) {
        playAnim('idle', true, false, 1.0);
      }
    }

    if (evt.state === 'approval') {
      playAnim('interact', false, true);
      if (!evt.mutedByFocus) {
        if (evt.speaker) player.alert(evt.tool, false, APPROVAL_LINE);
        showBubble(`${evt.label} · 等待审批`, APPROVAL_LINE,
          '点击切回客户端，查看后再决定', evt.tool, 15000, !evt.preview);
      }
    } else if (evt.state === 'completed') {
      playAnim('interact', false, true);
      if (!evt.mutedByFocus) {
        player.alert(evt.tool);
        const hint = evt.tool === 'claude' ? '点击尝试切回 Claude Code 窗口' : '点击气泡快速切回对应窗口';
        showBubble(`${evt.label} 完成`, evt.detail || `${evt.label} 回复好了！`, hint, evt.tool, 12000);
      }
    }
  });

  const actions=document.createElement('div');
  actions.className='daily-actions';
  alertBubble.append(actions);
  actions.addEventListener('click',e=>e.stopPropagation());
  actions.addEventListener('keydown',e=>e.stopPropagation());
  function clearDaily() {
    player.cancelDaily();
    player.cancelFocus?.();
    actions.replaceChildren();
    alertBubble.classList.remove('daily-active', 'focus-active', 'focus-reward');
  }
  alertBubble.addEventListener('mouseenter',()=>{
    if (alertBubble.classList.contains('daily-active') || alertBubble.classList.contains('focus-active')) {
      clearTimeout(alertHideTimer);
    }
  });
  alertBubble.addEventListener('mouseleave',()=>{
    if (alertBubble.classList.contains('daily-active') || alertBubble.classList.contains('focus-active')) {
      clearTimeout(alertHideTimer);
      alertHideTimer=setTimeout(hideBubble, 15000);
    }
  });
  let lastLine=-1;
  function showDaily(evt) {
    if (evt.mode==='clear') {
      if (alertBubble.classList.contains('daily-active')) hideBubble();
      return;
    }
    if (liveApproval) return;
    const lines=['博士，今天的日常做了吗？','博士，别忘了领取今天的任务奖励哦。','博士，忙完手头的事，回罗德岛看看吧！'];
    lastLine=(lastLine+1+Math.floor(Math.random()*(lines.length-1)))%lines.length;
    const replies={done:'辛苦啦，博士！今日日常已完成。',skip:'今天就好好休息吧，博士。',undo:'好的，已恢复今日提醒。',
      later:evt.next?'好的，博士。'+evt.next+' 再来提醒你。':'已暂缓，本游戏日剩余时间免打扰。'};
    const preview=evt.preview || evt.mode==='test';
    const reply=replies[evt.mode];
    if (evt.motion) playAnim('interact',false,true);
    showBubble('明日方舟 · 日常',reply||evt.message||lines[lastLine],
      '',null,reply?8000:evt.duration*1000);
    alertBubble.classList.add('daily-active');
    player.dailyReminder(evt);
    function button(label,fn) {
      const b=document.createElement('button');
      b.textContent=label;
      b.onclick=fn;
      actions.append(b);
    }
    async function act(action,value) {
      const source=actions.firstChild;
      const result=await window.arkPet.daily(action,value,evt.start,evt.id,preview).catch(()=>null);
      if (source!==actions.firstChild) return;
      if (preview && result && !result.error) {
        return showDaily({...evt,preview:true,mode:action,next:result.next});
      }
      if (!result || result.error) {
        alertDetail.textContent=result?.error||'操作失败，请重试';
        requestAnimationFrame(positionOverlay);
      }
    }
    if (reply) {
      if (evt.mode!=='undo') button('撤销',()=>act('undo'));
      return;
    }
    button('我今天已经做啦 ✓',()=>act('done'));
    button('稍后提醒',()=>{
      actions.replaceChildren();
      for (const n of [10,30,60,120]) button(n+' 分',()=>act('later',n));
      button('21:00',()=>act('later','21:00'));
      button('自定义…',()=>window.arkPet.daily('open',null,evt.start,evt.id));
      requestAnimationFrame(positionOverlay);
    });
    button('今天跳过',()=>act('skip'));
  }
  function showFocus(evt) {
    if (evt.mode === 'clear') {
      if (alertBubble.classList.contains('focus-active') || alertBubble.classList.contains('focus-reward')) hideBubble();
      return;
    }
    if (liveApproval) return;
    playAnim('interact', false, true);

    const syncSubtitle = (line) => {
      if (line && evt.subtitles && typeof evt.subtitles[line] === 'string' && evt.subtitles[line]) {
        if (alertTitle.textContent !== evt.subtitles[line]) {
          alertTitle.textContent = evt.subtitles[line];
          overlayReady = false;
          requestAnimationFrame(positionOverlay);
        }
      }
    };

    const addBtn = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      actions.append(b);
    };

    if (evt.mode === 'catch') {
      showBubble(evt.tag || '🎯 专注督导', evt.title, evt.detail || '', null, 24000);
      alertBubble.classList.add('focus-active');
      player.focusCue({
        voice: evt.voice,
        fallbackVoices: evt.fallbackVoices,
        preview: Boolean(evt.preview),
        onVoiceResolved: syncSubtitle,
      });

      const allowMin = evt.allowMinutes || 10;
      const gain = evt.resistGain || 2;
      addBtn(`🌟 听你的，不看了！ (+${gain}% 信赖)`, () => {
        window.arkPet?.focusGuard?.('resist', { preview: Boolean(evt.preview) }).catch(() => {});
      });
      addBtn(`⏳ 只看 ${allowMin} 分钟`, () => {
        window.arkPet?.focusGuard?.('allow', allowMin).catch(() => {});
      });
      if (allowMin !== 5) {
        addBtn('5 分钟', () => {
          window.arkPet?.focusGuard?.('allow', 5).catch(() => {});
        });
      }
      requestAnimationFrame(positionOverlay);
      return;
    }

    if (evt.mode === 'break-end') {
      showBubble(evt.tag || '☕ 休息结束', evt.title, evt.detail || '', null, 24000);
      alertBubble.classList.add('focus-active');
      player.focusCue({
        voice: evt.voice,
        fallbackVoices: evt.fallbackVoices,
        preview: Boolean(evt.preview),
        onVoiceResolved: syncSubtitle,
      });
      addBtn('🍅 开始下一轮专注', () => {
        hideBubble();
        window.arkPet?.startPomodoro?.().catch(() => {});
      });
      addBtn('好的，回去干活', () => hideBubble());
      requestAnimationFrame(positionOverlay);
      return;
    }

    const duration = evt.mode === 'allow-ack' ? 8000 : 12000;
    showBubble(evt.tag || '🧡 专注督导', evt.title, evt.detail || '', null, duration);
    alertBubble.classList.add('focus-reward');
    player.focusCue({
      sfx: evt.sfx,
      voice: evt.voice,
      fallbackVoices: evt.fallbackVoices,
      preview: Boolean(evt.preview),
      onVoiceResolved: syncSubtitle,
    });
  }

  api.onReminder((evt) => {
    if (evt.kind==='daily') return showDaily(evt);
    if (evt.kind==='focus') return showFocus(evt);
    if (alertBubble.classList.contains('daily-active') || alertBubble.classList.contains('focus-active')) hideBubble();
    playAnim('interact', false, true);
    player.alert(evt.tool);
    showBubble('贴心提醒', evt.title, evt.detail, null, 15000);
  });

  api.onPomodoroTick((st) => {
    overlayReady = false;
    if (st && st.active) {
      const m = String(Math.floor(st.remainingSec / 60)).padStart(2, '0');
      const s = String(st.remainingSec % 60).padStart(2, '0');
      const isPass = st.mode === 'pass';
      const isBreak = st.mode === 'break';
      pillMode = st.mode || '';
      pomodoroText.textContent = st.label ? `${st.label} ${m}:${s}` : `${m}:${s}`;
      pomodoroPill.classList.toggle('pass-mode', isPass);
      pomodoroPill.classList.toggle('break-mode', isBreak);
      if (passCancelBtn) {
        passCancelBtn.textContent = isBreak ? '结束休息' : '立即结束放行';
        passCancelBtn.title = isBreak ? '提前结束休息并恢复专注督导' : '立即结束放行并恢复专注督导';
        passCancelBtn.classList.toggle('hidden', !isPass && !isBreak);
      }
      pomodoroPill.classList.remove('hidden');
      requestAnimationFrame(positionOverlay);
    } else {
      pillMode = '';
      passCancelBtn?.classList.add('hidden');
      pomodoroPill.classList.remove('pass-mode', 'break-mode');
      pomodoroPill.classList.add('hidden');
    }
  });

  function renderTodos(payload) {
    if (!todoCard || !todoList || !todoSummary) return;
    const todos = Array.isArray(payload?.todos) ? payload.todos : [];
    const hasPending = todos.some(item => !item.done);
    const show = payload?.show === true && hasPending;
    overlayReady = false;
    if (!show) {
      todoCard.classList.add('hidden');
      requestAnimationFrame(positionOverlay);
      return;
    }
    const doneCount = todos.filter(item => item.done).length;
    todoSummary.textContent = `待办 ${doneCount}/${todos.length}`;
    const gain = Number.isInteger(payload?.gain) ? payload.gain : 3;
    todoList.replaceChildren(
      ...todos.map(item => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'todo-item-btn' + (item.done ? ' done' : '');
        btn.title = item.done ? `${item.text}（已完成）` : `${item.text}（点击完成 +${gain}% 信赖）`;
        const box = document.createElement('span');
        box.textContent = item.done ? '☑' : '☐';
        const txt = document.createElement('span');
        txt.className = 'todo-item-text';
        txt.textContent = item.text;
        btn.append(box, txt);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          window.arkPet?.focusGuard?.('toggle-todo', item.id).catch(() => {});
        });
        li.append(btn);
        return li;
      }),
    );
    todoCard.classList.remove('hidden');
    requestAnimationFrame(positionOverlay);
  }
  api.onFocusTodos?.(renderTodos);

  api.onPetReact(() => playAnim('interact', false, true));
  api.onRoutineResume(() => tickRoutine());
  api.onFurnitureReload(() => tickRoutine(false, undefined, true));
  api.onFurnitureRetry(version => {
    if (requests.isCurrent(version) && intended !== 'active' && drawing && !isDragging && !changingModel) {
      tickRoutine(false, undefined, true, null, true);
    }
  });

  window.petSurface.boot(petId).then(data => {
    if (!data || lifecycle.signal.aborted || config) return;
    applyPerformance(data.config.performance);
    config = data.config;
    syncDrawing(config);
    syncActorPos(data.position);
    window.arkPet?.focusGuard?.('read').then(view => {
      if (view) renderTodos({ show: view.c?.showTodosOnPet === true, todos: view.todos || [], gain: view.c?.todoTrustGain || 3 });
    }).catch(() => {});
    return loadOperator(config.operatorId);
  });

  return {
    syncVisibility(visible) {
      surfaceVisible = visible;
      if (config) syncDrawing(config);
    },
    onBandMoved() {
      if (furniturePlan && !furniturePlan.fixed) paintFurniture();
      if (seatOffset || furniturePlan) applyVisualTransform(true);
    },
    setSolo(value) {
      if (value === solo) return;
      solo = value;
      // With one visible actor, native passthrough plus isPointOverPet
      // already enforces the exact hit region. As soon as a sibling is
      // visible, restore the local hit box for stacking and click routing.
      stageWrap.style.pointerEvents = solo ? 'auto' : '';
      hitBox.hidden = solo;
      if (!solo && drawing && !root.hidden) publishHitRegions();
    },
    dispose() {
      reportTrial('cancelled');
      requests.cancel();
      clearTimeout(routineTimer);
      releaseBehavior();
      api.setWalkPause('rest', false);
      scheduleSpecial(false);
      releaseSpecial();
      lifecycle.abort();
      loadVersion++;
      stopWatchingDpr();
      overlayObserver.disconnect();
      stopSampling?.();
      clearTimeout(alertHideTimer);
      clearTimeout(interactPauseTimer);
      cancelAnimationFrame(dragFrame);
      player.dispose();
      app.destroy();
      spineObj = null;
      currentModel?.release();
    },
  };
}
