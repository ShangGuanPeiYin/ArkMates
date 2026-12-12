(function () {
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
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });
  stageWrap.appendChild(app.view);

  let config = null;
  let currentOperator = null;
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
  let currentIgnoreMouse = true;
  let chatHistory = [];

  function setIgnoreMouse(ignore) {
    if (ignore !== currentIgnoreMouse) {
      currentIgnoreMouse = ignore;
      window.arkPet.setIgnoreMouse(ignore);
    }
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

  function positionOverlay() {
    if (!topOverlay) return;
    const winW = window.innerWidth || 360;
    const winH = window.innerHeight || 420;
    if (!spineObj) {
      topOverlay.style.left = `${Math.round(winW / 2)}px`;
      topOverlay.style.bottom = '180px';
      return;
    }

    const b = spineObj.getBounds();
    const petCenterX = b.width > 0 ? b.x + b.width / 2 : winW / 2;
    const petTopY = b.height > 0 ? b.y : winH - 180;

    const overlayW = topOverlay.offsetWidth || 0;
    const overlayH = topOverlay.offsetHeight || 0;
    const margin = 8;

    const minCenterX = overlayW / 2 + margin;
    const maxCenterX = Math.max(minCenterX, winW - overlayW / 2 - margin);
    const clampedX = Math.max(minCenterX, Math.min(maxCenterX, petCenterX));

    // Anchor 10px directly above the operator's head, without clipping past the top edge
    const desiredBottom = winH - petTopY + 10;
    const maxBottom = Math.max(margin, winH - overlayH - margin);
    const clampedBottom = Math.max(margin, Math.min(maxBottom, desiredBottom));

    topOverlay.style.left = `${Math.round(clampedX)}px`;
    topOverlay.style.bottom = `${Math.round(clampedBottom)}px`;
  }

  function applyVisualTransform() {
    if (!spineObj || !config) return;
    const baseScale = (Number(config.scale) || 0.75) * 0.62;
    const dir = walkFacing !== null && config.walk?.enabled !== false ? walkFacing : (config.flipX ? -1 : 1);
    spineObj.scale.set(baseScale * dir, baseScale);
    spineObj.alpha = Math.max(0.25, Math.min(1, Number(config.opacity) || 1));
    spineObj.x = app.screen.width / 2;
    spineObj.y = app.screen.height - 24;
    requestAnimationFrame(positionOverlay);
  }

  window.addEventListener('resize', () => {
    applyVisualTransform();
  });

  async function loadOperator(operatorId) {
    const assets = await window.arkPet.getOperatorAssets(operatorId);
    if (!assets) {
      showBubble('欢迎使用 ArkMates', '尚未配置干员素材库', '点击此气泡打开设置终端，可在线下载或选择已有目录', '__open_settings__', 0);
      return;
    }

    currentOperator = assets;
    chatOpName.textContent = `${assets.name} · 罗德岛助手`;

    try {
      const resource = await PIXI.Assets.load(assets.skelUrl);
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
      applyVisualTransform();
      app.stage.addChild(spineObj);
      if (isWalkingNow) {
        playAnim('move', true, false, walkTimeScale);
      } else if (isWorking && config?.walk?.walkWhileWorking === false) {
        playAnim('move', true, false, 1.0);
      } else {
        playAnim('idle', true);
      }
      window.__petLoadedOperator = assets.id;
      window.__petAnimations = Object.values(animMap);
    } catch (err) {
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

  function appendChatMsg(role, text) {
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function toggleChatPanel(forceOpen) {
    const willOpen = typeof forceOpen === 'boolean' ? forceOpen : chatPanel.classList.contains('hidden');
    if (willOpen) {
      chatPanel.classList.remove('hidden');
      window.arkPet.setWalkPause('chat', true);
      window.arkPet.setFocusable(true);
      requestAnimationFrame(positionOverlay);
      if (chatMessages.children.length === 0) {
        const name = currentOperator?.name || '阿米娅';
        appendChatMsg('pet', `博士，${name}随时待命。需要我帮你看下什么问题吗？`);
      }
      setIgnoreMouse(false);
      setTimeout(() => chatInput.focus(), 60);
    } else {
      chatPanel.classList.add('hidden');
      window.arkPet.setWalkPause('chat', false);
      window.arkPet.setFocusable(false);
    }
  }

  function isPointOverOverlay(clientX, clientY) {
    const statusPills = statusList.classList.contains('hidden')
      ? []
      : Array.from(statusList.querySelectorAll('.status-pill'));
    const elements = [...statusPills, pomodoroPill, alertBubble, chatPanel];
    for (const el of elements) {
      if (el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return true;
      }
    }
    return false;
  }

  function isPointOverPet(clientX, clientY) {
    if (!spineObj) return false;
    const b = spineObj.getBounds();
    const pad = 10;
    return (
      clientX >= b.x - pad &&
      clientX <= b.x + b.width + pad &&
      clientY >= b.y - pad &&
      clientY <= b.y + b.height + pad
    );
  }

  // Hit-testing for transparent click-through
  window.addEventListener('mousemove', (e) => {
    if (isDragging) {
      if (!config?.lockPosition) {
        const dx = e.screenX - dragLastScreenX;
        const dy = e.screenY - dragLastScreenY;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          dragMoved = true;
          dragLastScreenX = e.screenX;
          dragLastScreenY = e.screenY;
          window.arkPet.moveWindowBy(dx, dy);
        }
      }
      return;
    }
    const interactive = isPointOverOverlay(e.clientX, e.clientY) || isPointOverPet(e.clientX, e.clientY);
    setIgnoreMouse(!interactive);
  });

  stageWrap.addEventListener('mousedown', (e) => {
    if (e.button === 0 && isPointOverPet(e.clientX, e.clientY)) {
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
    window.arkPet.setWalkPause('drag', false);
    if (dragMoved) {
      window.arkPet.saveWindowPos();
    } else if (e.button === 0) {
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
    if (!text) return;
    chatInput.value = '';
    appendChatMsg('user', text);

    if (!config?.ai?.apiKey) {
      appendChatMsg('pet', '尚未配置 AI API Key，点击右上角设置图标进入 PRTS 终端即可启用对话。');
      return;
    }

    playAnim('move', true);
    try {
      const reply = await window.arkPet.askPet({ message: text, history: chatHistory });
      chatHistory.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
      if (chatHistory.length > 16) chatHistory = chatHistory.slice(-16);
      appendChatMsg('pet', reply);
      playAnim('interact', false, true);
    } catch (err) {
      appendChatMsg('pet', `出错了：${err.message || err}`);
      playAnim('idle', true);
    }
  });

  // Subscribe to main-process events
  window.arkPet.onConfigChanged(async (nextCfg) => {
    const opChanged = !config || nextCfg.operatorId !== config.operatorId || nextCfg.arkPetsRoot !== config.arkPetsRoot;
    if (config && nextCfg.flipX !== config.flipX) {
      walkFacing = null;
    }
    config = nextCfg;
    if (opChanged) {
      await loadOperator(config.operatorId);
    } else {
      applyVisualTransform();
    }
  });

  window.arkPet.onWalkState((st) => {
    if (!st) return;
    isWalkingNow = Boolean(st.moving);
    if (st.facing === 1 || st.facing === -1) {
      walkFacing = st.facing;
    }
    walkTimeScale = Number(st.animTimeScale) || 1.0;
    applyVisualTransform();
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
    statusList.innerHTML = '';
    if (!activeTools.length) {
      statusList.classList.add('hidden');
      return;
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
  }

  window.arkPet.onMonitorStatus((evt) => {
    const active = Array.isArray(evt.activeTools) ? evt.activeTools : [];
    renderStatusList(active);
    if (active.length > 0) {
      isWorking = true;
      requestAnimationFrame(positionOverlay);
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
    await loadOperator(config.operatorId);
  })();
})();
