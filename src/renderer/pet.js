(function () {
  const ACTOR_W = 360;
  const ACTOR_H = 420;
  const petActor = document.getElementById('pet-actor');
  const stageWrap = document.getElementById('stage-wrap');
  const topOverlay = document.getElementById('top-overlay');
  const statusList = document.getElementById('status-list');
  const pomodoroPill = document.getElementById('pomodoro-pill');
  const pomodoroText = document.getElementById('pomodoro-text');
  const alertBubble = document.getElementById('alert-bubble');
  const alertTag = document.getElementById('alert-tag');
  const alertTitle = document.getElementById('alert-title');
  const alertDetail = document.getElementById('alert-detail');
  const alertClose = document.getElementById('alert-close');

  const chatPanel = document.getElementById('chat-panel');
  const chatOpName = document.getElementById('chat-op-name');
  const chatMessages = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const btnPomo = document.getElementById('btn-pomo');
  const btnSettings = document.getElementById('btn-settings');
  const btnChatClose = document.getElementById('btn-chat-close');

  const app = new PIXI.Application({
    width: ACTOR_W,
    height: ACTOR_H,
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });
  stageWrap.appendChild(app.view);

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
  let alertHideTimer = null;
  let cachedPetTopY = null;
  let cachedOverlayW = 0;
  let lastAppliedOverlayLeft = null;
  let lastStatusToolsKey = '';

  // VSync 165Hz GPU actor glide state
  let renderActorX = 0;
  let targetActorX = 0;
  let targetActorVx = 0;
  let targetMinActorX = -200;
  let targetMaxActorX = 4000;
  let targetReceivedAt = performance.now();
  let lastGlideFrameAt = performance.now();
  let glideRafId = null;

  const chatMemory = document.getElementById('chat-memory');
  const chatSend = document.getElementById('chat-send');
  let memory = null;
  let sendingKey = null;
  let chatError = '';

  function clampNum(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function updateOverlayEdgeClamp() {
    if (!topOverlay) return;
    const winW = window.innerWidth || ACTOR_W;
    const halfW = (cachedOverlayW || topOverlay.offsetWidth || 0) / 2;
    const margin = 8;
    const minLeft = margin - renderActorX + halfW;
    const maxLeft = Math.max(minLeft, winW - margin - renderActorX - halfW);
    const desiredLeft = Math.round(clampNum(ACTOR_W / 2, minLeft, maxLeft));
    if (desiredLeft !== lastAppliedOverlayLeft) {
      lastAppliedOverlayLeft = desiredLeft;
      topOverlay.style.left = `${desiredLeft}px`;
    }
  }

  function applyActorTransform() {
    if (!petActor) return;
    petActor.style.transform = `translate3d(${renderActorX.toFixed(2)}px, 0px, 0px)`;
    updateOverlayEdgeClamp();
  }

  function startActorGlideLoop() {
    if (glideRafId !== null) return;
    lastGlideFrameAt = performance.now();
    const tick = (now) => {
      glideRafId = null;
      const dtSec = clampNum((now - lastGlideFrameAt) / 1000, 0.001, 0.05);
      lastGlideFrameAt = now;

      if (Math.abs(targetActorVx) > 0.01) {
        const elapsed = clampNum((now - targetReceivedAt) / 1000, 0, 0.12);
        const predictedX = clampNum(targetActorX + targetActorVx * elapsed, targetMinActorX, targetMaxActorX);
        renderActorX += targetActorVx * dtSec;
        const blend = 1 - Math.exp(-14 * dtSec);
        renderActorX = clampNum(renderActorX + (predictedX - renderActorX) * blend, targetMinActorX, targetMaxActorX);
        applyActorTransform();
        glideRafId = requestAnimationFrame(tick);
        return;
      }

      const diff = targetActorX - renderActorX;
      if (Math.abs(diff) <= 0.15) {
        renderActorX = targetActorX;
        applyActorTransform();
        return;
      }
      renderActorX += diff * (1 - Math.exp(-18 * dtSec));
      applyActorTransform();
      glideRafId = requestAnimationFrame(tick);
    };
    glideRafId = requestAnimationFrame(tick);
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
      if (glideRafId !== null) {
        cancelAnimationFrame(glideRafId);
        glideRafId = null;
      }
      renderActorX = pos.actorX;
      applyActorTransform();
      return;
    }

    startActorGlideLoop();
  }

  function playChime() {
    if (!config || !config.soundEnabled) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const vol = Math.max(0.05, Math.min(1, Number(config.soundVolume) || 0.65)) * 0.25;
      const notes = [659.25, 880.0]; // E5 -> A5 pleasant chime
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.12;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(vol, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.38);
      });
    } catch {
      // Ignore audio errors if audio device unavailable.
    }
  }

  function resolveAnimations(spine) {
    const names = (spine.skeleton?.data?.animations || []).map((a) => a.name);
    const findMatch = (candidates) => {
      for (const c of candidates) {
        const exact = names.find((n) => n.toLowerCase() === c.toLowerCase());
        if (exact) return exact;
      }
      for (const c of candidates) {
        const partial = names.find((n) => n.toLowerCase().includes(c.toLowerCase()));
        if (partial) return partial;
      }
      return names[0] || null;
    };
    return {
      idle: findMatch(['Relax', 'Idle', 'Default', 'Stand']),
      move: findMatch(['Move', 'Walk', 'Run']),
      interact: findMatch(['Interact', 'Special', 'Attack', 'Skill']),
    };
  }

  function playAnim(kind, loop = true, fallbackToIdle = false, timeScale = 1.0) {
    if (!spineObj) return;
    const animName = animMap[kind] || animMap.idle;
    if (!animName) return;
    try {
      const targetScale = kind === 'move' ? timeScale : 1.0;
      spineObj.state.timeScale = targetScale;
      if (loop && currentAnimKind === kind) {
        return;
      }
      currentAnimKind = kind;
      spineObj.state.setAnimation(0, animName, loop);
      if (!loop && fallbackToIdle && animMap.idle) {
        currentAnimKind = 'idle';
        spineObj.state.addAnimation(0, animMap.idle, true, 0);
      }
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

  function positionOverlay() {
    if (!topOverlay) return;
    const petTopY = Number.isFinite(cachedPetTopY) ? cachedPetTopY : ACTOR_H - 180;
    cachedOverlayW = topOverlay.offsetWidth || 0;
    const overlayH = topOverlay.offsetHeight || 0;
    const margin = 8;

    // Anchor 10px directly above the operator's rest head height, without clipping past the top edge
    const desiredBottom = ACTOR_H - petTopY + 10;
    const maxBottom = Math.max(margin, ACTOR_H - overlayH - margin);
    const clampedBottom = Math.max(margin, Math.min(maxBottom, desiredBottom));

    topOverlay.style.bottom = `${Math.round(clampedBottom)}px`;
    updateOverlayEdgeClamp();
  }

  function applyVisualTransform(updateAnchor = false) {
    if (!spineObj || !config) return;
    const baseScale = (Number(config.scale) || 0.75) * 0.62;
    const dir = walkFacing !== null && config.walk?.enabled !== false ? walkFacing : (config.flipX ? -1 : 1);
    spineObj.scale.set(baseScale * dir, baseScale);
    spineObj.alpha = Math.max(0.25, Math.min(1, Number(config.opacity) || 1));
    spineObj.x = ACTOR_W / 2;
    spineObj.y = ACTOR_H - 24;
    if (updateAnchor || !Number.isFinite(cachedPetTopY)) {
      requestAnimationFrame(() => {
        refreshRestHeadY();
        positionOverlay();
      });
    }
  }

  window.addEventListener('resize', () => {
    updateOverlayEdgeClamp();
  });

  let loadVersion = 0;
  async function loadOperator(operatorId, reload = false) {
    const request = ++loadVersion;
    const assets = await window.arkPet.getOperatorAssets(operatorId);
    if (request !== loadVersion) return;
    if (assets && !reload && spineObj && window.__petLoadedOperator === assets.id) return;
    if (!assets) {
      showBubble('欢迎使用 ArkMates', '尚未配置干员素材库', '点击此气泡打开设置终端，可在线下载或选择已有目录', '__open_settings__', 0);
      return;
    }

    chatOpName.textContent = `${assets.name} · 罗德岛助手`;

    try {
      const resource = await PIXI.Assets.load(assets.skelUrl);
      if (request !== loadVersion) return;
      if (!resource || !resource.spineData) {
        throw new Error('SpineData empty');
      }

      if (spineObj) {
        app.stage.removeChild(spineObj);
        spineObj.destroy({ children: true });
        spineObj = null;
      }

      spineObj = new PIXI.spine.Spine(resource.spineData);
      animMap = resolveAnimations(spineObj);
      currentAnimKind = null;
      cachedPetTopY = null;
      app.stage.addChild(spineObj);
      applyVisualTransform(false);
      // Sample rest-pose head height once so status pills stay rock-steady while walking
      playAnim('idle', true);
      try {
        spineObj.update(0);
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
      window.__petLoadedOperator = assets.id;
      window.__petAnimations = Object.values(animMap);
    } catch (err) {
      if (request !== loadVersion) return;
      window.__petLoadError = String(err.message || err);
      showBubble('模型加载失败', assets.name, String(err.message || err), null);
    }
  }

  function showBubble(tag, title, detail, toolId = null, autoHideMs = 10000) {
    currentAlertTool = toolId;
    alertTag.textContent = tag;
    alertTitle.textContent = title;
    alertDetail.textContent = detail;
    alertBubble.classList.remove('hidden');
    window.arkPet.setWalkPause('alert', true);
    requestAnimationFrame(positionOverlay);

    if (alertHideTimer) clearTimeout(alertHideTimer);
    if (autoHideMs > 0) {
      alertHideTimer = setTimeout(() => {
        alertBubble.classList.add('hidden');
        currentAlertTool = null;
        window.arkPet.setWalkPause('alert', false);
      }, autoHideMs);
    }
  }

  function hideBubble() {
    if (alertHideTimer) clearTimeout(alertHideTimer);
    alertBubble.classList.add('hidden');
    currentAlertTool = null;
    window.arkPet.setWalkPause('alert', false);
  }

  function timeLabel(date) {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const pad = (n) => String(n).padStart(2, '0');
    let day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    if (date.toDateString() === today.toDateString()) day = '今天';
    if (date.toDateString() === yesterday.toDateString()) day = '昨天';
    return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  let chatRows = new Map();

  function renderChat(forceBottom = false) {
    if (!memory) return;
    const { messages, threadKey, stats } = memory;
    chatMemory.textContent = `记忆 ${stats.factCount}`;
    chatMemory.setAttribute('aria-label', `管理长期记忆，已有 ${stats.factCount} 条`);
    chatMemory.title = `${threadKey === 'global' ? '全局共享' : memory.operatorName} · 历史消息 ${stats.messageCount} 条 · 点击管理长期记忆`;
    const follow = forceBottom || chatMessages.scrollHeight - chatMessages.clientHeight - chatMessages.scrollTop <= 24;
    const rows = new Map();
    function append(key, className, text) {
      const div = chatRows.get(key) || document.createElement('div');
      if (div.className !== className) div.className = className;
      if (div.textContent !== text) div.textContent = text;
      rows.set(key, div);
    }
    if (!messages.length) {
      append('welcome', 'msg pet', `${config?.ai?.userNickname || '博士'}，我在呢。今天过得怎么样？`);
    }
    let previous;
    const visibleMessages = messages.length > 200 ? messages.slice(-200) : messages;
    for (const message of visibleMessages) {
      const date = new Date(message.timestamp);
      if (!previous || date - previous > 1800000 || date.toDateString() !== previous.toDateString()) {
        append('time:' + message.id, 'chat-time', timeLabel(date));
      }
      append('msg:' + message.id, message.role === 'user' ? 'msg user' : 'msg pet', message.content);
      previous = date;
    }
    if (sendingKey === threadKey) append('thinking', 'msg pet thinking', '正在思考…');
    if (chatError) append('error', 'msg pet error', chatError);
    for (const [key, row] of chatRows) {
      if (!rows.has(key)) row.remove();
    }
    let cursor = chatMessages.firstElementChild;
    for (const row of rows.values()) {
      if (row !== cursor) chatMessages.insertBefore(row, cursor);
      else cursor = cursor.nextElementSibling;
    }
    chatRows = rows;
    positionOverlay();
    if (follow) chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function syncMemory(snapshot) {
    const reset = snapshot.threadKey !== memory?.threadKey || !snapshot.messages.length;
    if (reset) chatError = '';
    memory = snapshot;
    renderChat(reset);
  }

  async function refreshMemory() {
    const before = memory;
    const snapshot = await window.arkPet.getMemory();
    if (before === memory) syncMemory(snapshot);
  }

  window.arkPet.onMemoryUpdated(syncMemory);
  chatMemory.addEventListener('click', () => window.arkPet.openSettings('memory'));
  new ResizeObserver(positionOverlay).observe(topOverlay);

  function toggleChatPanel(forceOpen) {
    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : chatPanel.classList.contains('hidden');
    if (willOpen) {
      chatPanel.classList.remove('hidden');
      window.arkPet.setWalkPause('chat', true);
      window.arkPet.setFocusable(true);
      requestAnimationFrame(() => {
        positionOverlay();
        chatMessages.scrollTop = chatMessages.scrollHeight;
        publishHitRegions();
      });
      void refreshMemory();
      setTimeout(() => chatInput.focus(), 60);
    } else {
      chatPanel.classList.add('hidden');
      window.arkPet.setWalkPause('chat', false);
      window.arkPet.setFocusable(false);
      // A click on the close button can leave the pointer over empty space.
      publishHitRegions();
    }
  }

  function petRect() {
    if (!spineObj) return null;
    const b = spineObj.getBounds();
    const pad = 10;
    // Clip to the actual canvas, including the landing animation.
    const stage = stageWrap.getBoundingClientRect();
    const sx = stage.width / ACTOR_W;
    const sy = stage.height / ACTOR_H;
    return [
      stage.left + Math.max(0, b.x - pad) * sx,
      stage.top + Math.max(0, b.y - pad) * sy,
      stage.left + Math.min(ACTOR_W, b.x + b.width + pad) * sx,
      stage.top + Math.min(ACTOR_H, b.y + b.height + pad) * sy,
    ];
  }

  function isPointOverPet(x, y) {
    const r = petRect();
    return r && x >= r[0] && y >= r[1] && x < r[2] && y < r[3];
  }

  const guide = document.getElementById('track-guide');
  const guideTools = guide.querySelector('.guide-tools');
  const guideLeft = guide.querySelector('[data-drag="left"] span');
  const guideRight = guide.querySelector('[data-drag="right"] span');
  const readout = document.getElementById('guide-readout');
  const guideTargets = [...guide.querySelectorAll(':scope > [data-drag]'), guideTools];
  let guideDrag = null;
  let dragFrame = null;
  let guideHandles = [];

  function measureGuide() {
    if (guide.dataset.mode !== 'edit') return [];
    return guideTargets.map(el => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return [left, top, right, bottom];
    });
  }

  function moveGuide(event) {
    if (!guideDrag || event.pointerId !== guideDrag.id) return;
    guideDrag.action.dx = event.screenX - guideDrag.x;
    guideDrag.action.dy = event.screenY - guideDrag.y;
    if (dragFrame !== null) return;
    dragFrame = requestAnimationFrame(() => {
      dragFrame = null;
      window.arkPet.updateGuide(guideDrag.action);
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
      window.arkPet.updateGuide(action, true);
      window.arkPet.guideDragging(false);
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
    window.arkPet.guideDragging(true);
  });
  // A fast release can land on another element before pointer capture takes effect.
  window.addEventListener('pointermove', moveGuide, true);
  window.addEventListener('pointerup', event => {
    moveGuide(event);
    releaseGuide(event);
  }, true);
  for (const type of ['pointercancel', 'lostpointercapture']) {
    window.addEventListener(type, event => releaseGuide(event), true);
  }
  window.addEventListener('blur', () => releaseGuide());
  function finishGuide() {
    releaseGuide();
    window.arkPet.setGuide('off');
  }
  document.getElementById('guide-done').addEventListener('click', finishGuide);
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && guide.dataset.mode !== 'off') {
      event.preventDefault();
      event.stopImmediatePropagation();
      finishGuide();
    }
  }, true);

  window.arkPet.onGuideState(({ mode, geometry: g, fade }) => {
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
      guideLeft.textContent = '◀ ' + g.minPct + '%';
      guideRight.textContent = g.maxPct + '% ▶';
      readout.textContent = g.minPct + '% — ' + g.maxPct + '% · ' +
        (editing ? '' : '高度 ') + '+' + g.groundOffsetPx + ' px';
    }
    guideHandles = measureGuide();
    publishHitRegions();
  });

  let previousRegions = '';
  function publishHitRegions() {
    const pet = petRect();
    const regions = pet ? [pet] : [];
    // display:none (including a hidden ancestor) yields an empty client rect.
    for (const el of [...statusList.querySelectorAll('.status-pill'), pomodoroPill, alertBubble, chatPanel]) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) regions.push([r.left, r.top, r.right, r.bottom]);
    }
    const key = JSON.stringify([regions, guideHandles]);
    if (key === previousRegions) return;
    previousRegions = key;
    window.arkPet.setHitRegions(regions, guideHandles);
  }

  // Sample the displayed pose independently of mouse events and the glide loop.
  setInterval(() => {
    if (!isDragging) publishHitRegions();
  }, 32);

  window.addEventListener('mousemove', (e) => {
    if (isDragging) {
      if (!config?.lockPosition) {
        const dx = e.screenX - dragLastScreenX;
        const dy = e.screenY - dragLastScreenY;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          dragMoved = true;
          dragLastScreenX = e.screenX;
          dragLastScreenY = e.screenY;
          renderActorX += dx;
          targetActorX = renderActorX;
          targetActorVx = 0;
          applyActorTransform();
          window.arkPet.moveWindowBy(dx, dy);
        }
      }
    }
  });

  stageWrap.addEventListener('mousedown', (e) => {
    if (guide.dataset.mode === 'edit') return;
    if (e.button === 0 && isPointOverPet(e.clientX, e.clientY)) {
      stageWrap.classList.remove('pet-land');
      isDragging = true;
      dragMoved = false;
      dragLastScreenX = e.screenX;
      dragLastScreenY = e.screenY;
      window.arkPet.setWalkPause('drag', true);
    } else if (e.button === 2 && isPointOverPet(e.clientX, e.clientY)) {
      window.arkPet.showContextMenu();
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (!isDragging) return;
    isDragging = false;
    publishHitRegions();
    if (dragMoved) {
      // Release the drag pause and start recovery atomically in the main process.
      window.arkPet.saveWindowPos();
      return;
    }
    window.arkPet.setWalkPause('drag', false);
    if (e.button === 0) {
      // Single click headpat interaction: pause walking briefly while playing interact animation
      window.arkPet.setWalkPause('interact', true);
      if (interactPauseTimer) clearTimeout(interactPauseTimer);
      interactPauseTimer = setTimeout(() => {
        window.arkPet.setWalkPause('interact', false);
      }, 1800);
      playAnim('interact', false, true, 1.0);
    }
  });

  stageWrap.addEventListener('dblclick', (e) => {
    if (isPointOverPet(e.clientX, e.clientY)) {
      toggleChatPanel();
    }
  });

  alertClose.addEventListener('click', (e) => {
    e.stopPropagation();
    hideBubble();
  });

  alertBubble.addEventListener('click', () => {
    if (currentAlertTool === '__open_settings__') {
      window.arkPet.openSettings();
    } else if (currentAlertTool) {
      window.arkPet.focusTool(currentAlertTool);
    }
    hideBubble();
  });

  alertBubble.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (currentAlertTool === '__open_settings__') {
        window.arkPet.openSettings();
      } else if (currentAlertTool) {
        window.arkPet.focusTool(currentAlertTool);
      }
      hideBubble();
    } else if (e.key === 'Escape') {
      hideBubble();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !chatPanel.classList.contains('hidden')) {
      toggleChatPanel(false);
    }
  });

  btnChatClose.addEventListener('click', () => toggleChatPanel(false));
  btnSettings.addEventListener('click', () => window.arkPet.openSettings());

  btnPomo.addEventListener('click', async () => {
    const st = await window.arkPet.getPomodoroState();
    if (st.active) {
      await window.arkPet.stopPomodoro();
    } else {
      await window.arkPet.startPomodoro();
    }
  });

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || sendingKey || !memory) return;
    sendingKey = memory.threadKey;
    chatError = '';
    chatInput.disabled = chatSend.disabled = true;
    chatInput.value = '';
    renderChat(true);
    playAnim('move', true);
    try {
      await window.arkPet.askPet({ message: text });
      playAnim('interact', false, true);
    } catch (err) {
      if (memory.threadKey === sendingKey) {
        chatError = String(err.message || err).replace(/^Error invoking remote method .*?: Error: /, '');
        if (!config?.ai?.enabled || !config?.ai?.apiKey || !config?.ai?.apiBase) chatInput.value = text;
      }
      playAnim('idle', true);
    } finally {
      sendingKey = null;
      chatInput.disabled = chatSend.disabled = false;
      renderChat();
      if (!chatPanel.classList.contains('hidden')) chatInput.focus();
    }
  });

  // Subscribe to main-process events
  window.arkPet.onActorPos(syncActorPos);
  window.arkPet.onPetLanded(({ impactSpeed }) => {
    if (!isDragging && impactSpeed >= 180 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stageWrap.classList.add('pet-land');
    }
  });
  stageWrap.addEventListener('animationend', (event) => {
    if (event.animationName === 'petLandSquash') stageWrap.classList.remove('pet-land');
  });

  window.arkPet.onConfigChanged(async (nextCfg, refreshOperator) => {
    // Downloading the configured default may replace a fallback without changing operatorId.
    const rootChanged = nextCfg.arkPetsRoot !== config?.arkPetsRoot;
    const opChanged = nextCfg.operatorId !== config?.operatorId || refreshOperator;
    const scaleChanged = !config || nextCfg.scale !== config.scale;
    if (config && nextCfg.flipX !== config.flipX) {
      walkFacing = null;
    }
    config = nextCfg;
    if (!memory?.messages.length) renderChat();
    if (opChanged || rootChanged) {
      await loadOperator(config.operatorId, rootChanged);
    } else {
      applyVisualTransform(scaleChanged);
    }
  });

  window.arkPet.onWalkState((st) => {
    if (!st) return;
    isWalkingNow = Boolean(st.moving);
    if (st.facing === 1 || st.facing === -1) {
      walkFacing = st.facing;
    }
    walkTimeScale = Number(st.animTimeScale) || 1.0;
    applyVisualTransform(false);
    if (isWalkingNow) {
      playAnim('move', true, false, walkTimeScale);
    } else if (!isWorking || config?.walk?.walkWhileWorking !== false) {
      playAnim('idle', true, false, 1.0);
    }
  });

  function resolveToolIdFromLabel(label) {
    const lower = String(label || '').toLowerCase();
    if (lower.includes('antigravity')) return 'antigravity';
    if (lower.includes('codex')) return 'codex';
    if (lower.includes('dsh')) return 'dsh';
    return null;
  }

  function renderStatusList(activeTools) {
    const nextKey = activeTools.join('|');
    if (nextKey === lastStatusToolsKey) {
      return false;
    }
    lastStatusToolsKey = nextKey;
    statusList.innerHTML = '';
    if (!activeTools.length) {
      statusList.classList.add('hidden');
      return true;
    }
    const frag = document.createDocumentFragment();
    for (const label of activeTools) {
      const toolId = resolveToolIdFromLabel(label);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `status-pill${toolId ? ` tool-${toolId}` : ''}`;
      pill.title = `点击切到 ${label}`;

      const dot = document.createElement('span');
      dot.className = 'pulse-dot';
      dot.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.textContent = `${label} 运行中…`;

      pill.appendChild(dot);
      pill.appendChild(text);
      if (toolId) {
        pill.addEventListener('click', () => window.arkPet.focusTool(toolId));
      }
      frag.appendChild(pill);
    }
    statusList.appendChild(frag);
    statusList.classList.remove('hidden');
    return true;
  }

  window.arkPet.onMonitorStatus((evt) => {
    const active = Array.isArray(evt.activeTools) ? evt.activeTools : [];
    const listChanged = renderStatusList(active);
    if (active.length > 0) {
      isWorking = true;
      if (listChanged) {
        requestAnimationFrame(positionOverlay);
      }
      if (!isWalkingNow) {
        playAnim('move', true, false, 1.0);
      }
    } else {
      isWorking = false;
      if (evt.state !== 'completed' && !isWalkingNow) {
        playAnim('idle', true, false, 1.0);
      }
    }

    if (evt.state === 'completed') {
      playAnim('interact', false, true);
      if (!evt.mutedByFocus) {
        playChime();
        showBubble(`${evt.label} 完成`, evt.detail || `${evt.label} 回复好了！`, '点击气泡快速切回对应窗口', evt.tool, 12000);
      }
    }
  });

  window.arkPet.onReminder((evt) => {
    playAnim('interact', false, true);
    playChime();
    showBubble('贴心提醒', evt.title, evt.detail, null, 15000);
  });

  window.arkPet.onPomodoroTick((st) => {
    if (st && st.active) {
      const m = String(Math.floor(st.remainingSec / 60)).padStart(2, '0');
      const s = String(st.remainingSec % 60).padStart(2, '0');
      pomodoroText.textContent = `${m}:${s}`;
      pomodoroPill.classList.remove('hidden');
      requestAnimationFrame(positionOverlay);
    } else {
      pomodoroPill.classList.add('hidden');
    }
  });

  window.arkPet.onToggleChat(() => toggleChatPanel());

  // Initial boot
  (async () => {
    config = await window.arkPet.getConfig();
    if (typeof window.arkPet.getActorPos === 'function') {
      const initPos = await window.arkPet.getActorPos();
      syncActorPos(initPos);
    }
    void refreshMemory();
    await loadOperator(config.operatorId);
  })();
})();
