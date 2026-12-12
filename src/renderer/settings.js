(function () {
  const navBtns = document.querySelectorAll('.nav-btn');
  const panels = document.querySelectorAll('.tab-panel');
  const saveStatus = document.getElementById('save-status');

  const previewStage = document.getElementById('preview-stage');
  const previewName = document.getElementById('preview-name');
  const previewCode = document.getElementById('preview-code');
  const previewSkin = document.getElementById('preview-skin');
  const previewRarity = document.getElementById('preview-rarity');
  const previewAnimBtns = document.querySelectorAll('.preview-actions .chip-btn');

  const opCountPill = document.getElementById('op-count-pill');
  const opSearch = document.getElementById('op-search');
  const filterPills = document.querySelectorAll('.filter-pill');
  const opList = document.getElementById('op-list');

  const cfgScale = document.getElementById('cfg-scale');
  const valScale = document.getElementById('val-scale');
  const cfgOpacity = document.getElementById('cfg-opacity');
  const valOpacity = document.getElementById('val-opacity');
  const cfgFlipX = document.getElementById('cfg-flipx');
  const cfgRandomWalk = document.getElementById('cfg-random-walk');
  const cfgLockPos = document.getElementById('cfg-lock-pos');
  const cfgOpenSettings = document.getElementById('cfg-open-settings');

  const monAg = document.getElementById('mon-antigravity');
  const monCodex = document.getElementById('mon-codex');
  const monDsh = document.getElementById('mon-dsh');
  const cfgSound = document.getElementById('cfg-sound');
  const cfgDnd = document.getElementById('cfg-dnd');
  const cfgVolume = document.getElementById('cfg-volume');
  const valVolume = document.getElementById('val-volume');

  const cfgPomoMin = document.getElementById('cfg-pomo-min');
  const btnPomoToggle = document.getElementById('btn-pomo-toggle');
  const pomoStatusText = document.getElementById('pomo-status-text');
  const cfgWaterEnabled = document.getElementById('cfg-water-enabled');
  const cfgWaterMin = document.getElementById('cfg-water-min');

  const aiBase = document.getElementById('ai-base');
  const aiKey = document.getElementById('ai-key');
  const aiModel = document.getElementById('ai-model');
  const aiPersona = document.getElementById('ai-persona');
  const btnSaveAi = document.getElementById('btn-save-ai');

  let currentCfg = null;
  let activeTag = 'ALL';
  let searchTimer = null;

  // Live Spine preview PIXI app
  const previewApp = new PIXI.Application({
    width: 204,
    height: 162,
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });
  previewStage.appendChild(previewApp.view);

  let previewSpine = null;
  let previewAnimMap = { idle: null, move: null, interact: null };
  let loadedPreviewId = null;

  const sidebarFooter = saveStatus.closest('.sidebar-footer');
  let saveTimer = null;

  function flashSaved(msg = '已保存并实时同步') {
    saveStatus.textContent = msg;
    if (sidebarFooter) sidebarFooter.classList.add('is-saved');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveStatus.textContent = '设置自动实时生效';
      if (sidebarFooter) sidebarFooter.classList.remove('is-saved');
    }, 1800);
  }

  function getRarityMeta(tags = [], type = 'Operator') {
    if (type === 'Enemy') return { color: '#ef4444', stars: 'ENEMY' };
    if (tags.includes('Rarity_6')) return { color: '#f59e0b', stars: '★★★★★★' };
    if (tags.includes('Rarity_5')) return { color: '#eab308', stars: '★★★★★' };
    if (tags.includes('Rarity_4')) return { color: '#a855f7', stars: '★★★★' };
    if (tags.includes('Rarity_3')) return { color: '#38bdf8', stars: '★★★' };
    return { color: '#64748b', stars: '★★' };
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

  function applyPreviewStyle() {
    if (!previewSpine || !currentCfg) return;
    const scaleFactor = Math.max(0.24, Math.min(0.62, (currentCfg.scale || 0.75) * 0.48));
    const dir = currentCfg.flipX ? -1 : 1;
    previewSpine.scale.set(scaleFactor * dir, scaleFactor);
    previewSpine.alpha = Math.max(0.35, Math.min(1, Number(currentCfg.opacity) || 1));
    previewSpine.x = previewApp.screen.width / 2;
    previewSpine.y = previewApp.screen.height - 14;
  }

  function playPreviewAnim(kind) {
    if (!previewSpine) return;
    const anim = previewAnimMap[kind] || previewAnimMap.idle;
    if (!anim) return;
    try {
      const loop = kind !== 'interact';
      previewSpine.state.setAnimation(0, anim, loop);
      if (!loop && previewAnimMap.idle) {
        previewSpine.state.addAnimation(0, previewAnimMap.idle, true, 0);
      }
    } catch {
      // Ignore missing animation name.
    }
  }

  async function loadPreviewOperator(operatorId, itemMeta = null) {
    if (!operatorId || operatorId === loadedPreviewId) {
      applyPreviewStyle();
      return;
    }
    const assets = await window.arkPet.getOperatorAssets(operatorId);
    if (!assets) return;

    loadedPreviewId = assets.id;
    previewName.textContent = assets.name;
    previewCode.textContent = assets.appellation || assets.id;
    previewSkin.textContent = assets.skinGroupName || '默认服装';
    if (itemMeta) {
      const rm = getRarityMeta(itemMeta.sortTags, itemMeta.type);
      previewRarity.textContent = rm.stars;
      previewRarity.style.color = rm.color;
    }

    try {
      const resource = await PIXI.Assets.load(assets.skelUrl);
      if (!resource || !resource.spineData) return;

      if (previewSpine) {
        previewApp.stage.removeChild(previewSpine);
        previewSpine.destroy({ children: true });
      }
      previewSpine = new PIXI.spine.Spine(resource.spineData);
      previewAnimMap = resolveAnimations(previewSpine);
      applyPreviewStyle();
      previewApp.stage.addChild(previewSpine);
      playPreviewAnim('idle');
    } catch {
      // Keep UI usable even if a specific skin fails to parse.
    }
  }

  previewAnimBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      previewAnimBtns.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-pressed', 'true');
      playPreviewAnim(btn.dataset.anim);
    });
  });

  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      navBtns.forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      panels.forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      filterPills.forEach((p) => {
        p.classList.remove('active');
        p.setAttribute('aria-pressed', 'false');
      });
      pill.classList.add('active');
      pill.setAttribute('aria-pressed', 'true');
      activeTag = pill.dataset.tag;
      renderOperators(opSearch.value);
    });
  });

  async function renderOperators(query = '') {
    const items = await window.arkPet.searchOperators(query, activeTag);
    opCountPill.textContent = `当前显示 ${items.length} 个模型`;
    opList.innerHTML = '';

    if (items.length === 0) {
      opList.innerHTML = '<div class="empty-state">没有找到匹配的干员或皮肤，试试清空筛选条件</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const rarity = getRarityMeta(item.sortTags, item.type);
      const isSelected = currentCfg?.operatorId === item.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `op-card ${isSelected ? 'selected' : ''}`;
      card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      card.style.setProperty('--rarity-color', rarity.color);

      const nameRow = document.createElement('div');
      nameRow.className = 'op-name-row';
      const nameEl = document.createElement('span');
      nameEl.className = 'op-name';
      nameEl.textContent = item.name;
      nameRow.appendChild(nameEl);

      if (isSelected) {
        const tag = document.createElement('span');
        tag.className = 'op-deployed-tag';
        tag.textContent = '已部署';
        nameRow.appendChild(tag);
      }

      const subRow = document.createElement('div');
      subRow.className = 'op-sub';
      const skinEl = document.createElement('span');
      skinEl.className = 'op-skin';
      skinEl.textContent = item.skinGroupName || '默认服装';
      const starEl = document.createElement('span');
      starEl.className = 'op-stars';
      starEl.style.color = rarity.color;
      starEl.textContent = rarity.stars === 'ENEMY' ? '敌方' : rarity.stars;
      subRow.appendChild(skinEl);
      subRow.appendChild(starEl);

      card.appendChild(nameRow);
      card.appendChild(subRow);

      card.addEventListener('click', async () => {
        currentCfg = await window.arkPet.updateConfig({ operatorId: item.id });
        document.querySelectorAll('.op-card').forEach((c) => {
          c.classList.remove('selected');
          c.setAttribute('aria-pressed', 'false');
          const oldTag = c.querySelector('.op-deployed-tag');
          if (oldTag) oldTag.remove();
        });
        card.classList.add('selected');
        card.setAttribute('aria-pressed', 'true');
        const deployedTag = document.createElement('span');
        deployedTag.className = 'op-deployed-tag';
        deployedTag.textContent = '已部署';
        nameRow.appendChild(deployedTag);
        await loadPreviewOperator(item.id, item);
        flashSaved(`已部署干员：${item.name}`);
      });
      fragment.appendChild(card);

      if (isSelected) {
        loadPreviewOperator(item.id, item);
      }
    }
    opList.appendChild(fragment);
  }

  opSearch.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderOperators(opSearch.value), 160);
  });

  function syncForm(cfg) {
    currentCfg = cfg;
    const scalePct = Math.round((cfg.scale || 0.75) * 100);
    cfgScale.value = scalePct;
    valScale.textContent = `${scalePct}%`;

    const opPct = Math.round((cfg.opacity || 1) * 100);
    cfgOpacity.value = opPct;
    valOpacity.textContent = `${opPct}%`;

    cfgFlipX.checked = Boolean(cfg.flipX);
    cfgRandomWalk.checked = cfg.randomWalk !== false;
    cfgLockPos.checked = Boolean(cfg.lockPosition);
    cfgOpenSettings.checked = cfg.openSettingsOnStart !== false;

    monAg.checked = cfg.monitors?.antigravity !== false;
    monCodex.checked = cfg.monitors?.codex !== false;
    monDsh.checked = cfg.monitors?.dsh !== false;

    cfgSound.checked = cfg.soundEnabled !== false;
    cfgDnd.checked = cfg.dndWhenFocused !== false;
    const volPct = Math.round((cfg.soundVolume ?? 0.65) * 100);
    cfgVolume.value = volPct;
    valVolume.textContent = `${volPct}%`;

    cfgPomoMin.value = cfg.reminders?.pomodoroMinutes || 25;
    cfgWaterEnabled.checked = Boolean(cfg.reminders?.waterEnabled);
    cfgWaterMin.value = cfg.reminders?.waterMinutes || 45;

    aiBase.value = cfg.ai?.apiBase || '';
    aiKey.value = cfg.ai?.apiKey || '';
    aiModel.value = cfg.ai?.model || '';
    aiPersona.value = cfg.ai?.persona || 'arknights';

    applyPreviewStyle();
  }

  cfgScale.addEventListener('input', async () => {
    valScale.textContent = `${cfgScale.value}%`;
    currentCfg = await window.arkPet.updateConfig({ scale: Number(cfgScale.value) / 100 });
    applyPreviewStyle();
    flashSaved();
  });

  cfgOpacity.addEventListener('input', async () => {
    valOpacity.textContent = `${cfgOpacity.value}%`;
    currentCfg = await window.arkPet.updateConfig({ opacity: Number(cfgOpacity.value) / 100 });
    applyPreviewStyle();
    flashSaved();
  });

  cfgFlipX.addEventListener('change', async () => {
    currentCfg = await window.arkPet.updateConfig({ flipX: cfgFlipX.checked });
    applyPreviewStyle();
    flashSaved();
  });

  cfgRandomWalk.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ randomWalk: cfgRandomWalk.checked });
    flashSaved();
  });

  cfgLockPos.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ lockPosition: cfgLockPos.checked });
    flashSaved();
  });

  cfgOpenSettings.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ openSettingsOnStart: cfgOpenSettings.checked });
    flashSaved();
  });

  [
    [monAg, 'antigravity'],
    [monCodex, 'codex'],
    [monDsh, 'dsh'],
  ].forEach(([el, key]) => {
    el.addEventListener('change', async () => {
      await window.arkPet.updateConfig({ monitors: { [key]: el.checked } });
      flashSaved();
    });
  });

  document.querySelectorAll('.test-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.arkPet.testAlert(btn.dataset.tool);
      flashSaved('已发送桌面测试提醒');
    });
  });

  cfgSound.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ soundEnabled: cfgSound.checked });
    flashSaved();
  });

  cfgDnd.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ dndWhenFocused: cfgDnd.checked });
    flashSaved();
  });

  cfgVolume.addEventListener('input', async () => {
    valVolume.textContent = `${cfgVolume.value}%`;
    await window.arkPet.updateConfig({ soundVolume: Number(cfgVolume.value) / 100 });
    flashSaved();
  });

  cfgPomoMin.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ reminders: { pomodoroMinutes: Number(cfgPomoMin.value) || 25 } });
    flashSaved();
  });

  cfgWaterEnabled.addEventListener('change', async () => {
    await window.arkPet.updateConfig({
      reminders: {
        waterEnabled: cfgWaterEnabled.checked,
        waterMinutes: Number(cfgWaterMin.value) || 45,
      },
    });
    flashSaved();
  });

  cfgWaterMin.addEventListener('change', async () => {
    await window.arkPet.updateConfig({
      reminders: { waterMinutes: Number(cfgWaterMin.value) || 45 },
    });
    flashSaved();
  });

  function updatePomoUI(st) {
    if (st && st.active) {
      const m = String(Math.floor(st.remainingSec / 60)).padStart(2, '0');
      const s = String(st.remainingSec % 60).padStart(2, '0');
      btnPomoToggle.textContent = '停止番茄钟';
      btnPomoToggle.classList.add('is-stop');
      pomoStatusText.textContent = `倒计时 ${m}:${s}`;
      pomoStatusText.classList.add('is-running');
    } else {
      btnPomoToggle.textContent = '开始番茄钟';
      btnPomoToggle.classList.remove('is-stop');
      pomoStatusText.textContent = '未启动';
      pomoStatusText.classList.remove('is-running');
    }
  }

  btnPomoToggle.addEventListener('click', async () => {
    const st = await window.arkPet.getPomodoroState();
    const next = st.active ? await window.arkPet.stopPomodoro() : await window.arkPet.startPomodoro();
    updatePomoUI(next);
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      aiBase.value = btn.dataset.base;
      aiModel.value = btn.dataset.model;
    });
  });

  btnSaveAi.addEventListener('click', async () => {
    await window.arkPet.updateConfig({
      ai: {
        enabled: Boolean(aiKey.value.trim()),
        apiBase: aiBase.value.trim(),
        apiKey: aiKey.value.trim(),
        model: aiModel.value.trim(),
        persona: aiPersona.value,
      },
    });
    flashSaved('AI 对话配置已保存');
  });

  window.arkPet.onConfigChanged((cfg) => syncForm(cfg));
  window.arkPet.onPomodoroTick((st) => updatePomoUI(st));

  (async () => {
    const cfg = await window.arkPet.getConfig();
    syncForm(cfg);
    await renderOperators('');
    await loadPreviewOperator(cfg.operatorId);
    updatePomoUI(await window.arkPet.getPomodoroState());
  })();
})();
