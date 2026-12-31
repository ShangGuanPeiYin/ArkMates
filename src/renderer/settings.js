(function () {
  // A temporary catalog can be usable while the saved drive is offline.
  // Display both locations, but let main decide which saved path to retry.
  function bindAssetLocation(doc, api, refreshFolder, notify) {
    const byId = id => doc.getElementById(id);
    const retry = byId('btn-retry-folder');
    const sync = byId('btn-onboard-sync');
    const error = byId('asset-retry-error');
    const setPath = (id, path) => {
      const node = byId(id);
      node.textContent = node.title = path;
    };
    let pending = '';

    retry.addEventListener('click', async () => {
      if (!pending || retry.disabled) return;
      const requested = pending;
      retry.disabled = true;
      retry.textContent = '正在读取…';
      error.textContent = '';
      let restored = false;
      try {
        const result = await api.retryAssetFolder();
        if (pending !== requested) return;
        if (!result?.ok) {
          error.textContent = result?.error || '仍无法读取原素材目录，请检查连接和目录权限。';
          return;
        }
        restored = true;
        await refreshFolder(result.meta);
        notify('已重新读取原素材目录');
      } catch (err) {
        if (restored) notify(err.message);
        else if (pending === requested) error.textContent = err.message;
      } finally {
        retry.disabled = false;
        retry.textContent = '重新读取';
      }
    });

    return meta => {
      const hasIndex = Boolean(meta?.hasIndex);
      const target = hasIndex ? meta.root : meta?.downloadRoot || meta?.defaultCacheRoot || meta?.root;
      pending = meta?.pendingRoot || '';
      const sameDestination = !hasIndex && !!pending && target === pending;
      error.textContent = '';
      setPath('asset-root-path', meta?.root || '未配置（点击在线同步或选择本地目录）');
      byId('asset-onboarding').classList.toggle('hidden', hasIndex && !pending);
      byId('asset-location-title').textContent = pending ? '原素材目录暂时无法读取' : '尚未配置干员素材库';
      const hint = byId('asset-location-hint');
      hint.textContent = pending
        ? '请确认存储设备已连接、目录内的 models_data.json 可用，再点击「重新读取」。'
        : '在线获取前可更改保存位置或新建文件夹。已有素材可直接选择本地文件夹。';
      if (sameDestination) hint.textContent += '在线获取默认使用原目录。';
      byId('asset-previous').classList.toggle('hidden', !pending);
      setPath('asset-previous-path', pending);
      byId('asset-target').classList.toggle('hidden', !target || sameDestination);
      byId('asset-target-label').textContent = hasIndex ? '暂用目录' : '默认下载位置';
      setPath('asset-target-path', target || '');
      retry.classList.toggle('hidden', !pending);
      sync.classList.toggle('hidden', hasIndex);
      sync.classList.toggle('btn-primary', !pending);
      sync.classList.toggle('btn-ghost', !!pending);
    };
  }

  if (typeof document === 'undefined') {
    module.exports = { bindAssetLocation };
    return;
  }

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

  const assetDrawer = document.getElementById('asset-bar-drawer');
  const btnToggleAssets = document.getElementById('btn-toggle-asset-bar');
  const renderAssetLocation = bindAssetLocation(document, window.arkPet, refreshFolder, flashSaved);
  const btnOnboardSync = document.getElementById('btn-onboard-sync');
  const btnOnboardFolder = document.getElementById('btn-onboard-folder');
  const btnRetryFolder = document.getElementById('btn-retry-folder');
  const btnPickFolder = document.getElementById('btn-pick-folder');
  const btnSyncIndex = document.getElementById('btn-sync-index');
  const btnDlStarter = document.getElementById('btn-dl-starter');
  const btnDlAll = document.getElementById('btn-dl-all');
  const cfgMirror = document.getElementById('cfg-mirror');
  const cfgCustomMirror = document.getElementById('cfg-custom-mirror');
  const dlProgressWrap = document.getElementById('dl-progress-wrap');
  const dlProgressText = document.getElementById('dl-progress-text');
  const dlProgressFill = document.getElementById('dl-progress-fill');
  const btnDlCancel = document.getElementById('btn-dl-cancel');

  const cfgScale = document.getElementById('cfg-scale');
  const valScale = document.getElementById('val-scale');
  const cfgOpacity = document.getElementById('cfg-opacity');
  const valOpacity = document.getElementById('val-opacity');
  const cfgFlipX = document.getElementById('cfg-flipx');
  const cfgIdleSpecial = document.getElementById('cfg-idle-special');
  const cfgLockPos = document.getElementById('cfg-lock-pos');
  const cfgOpenSettings = document.getElementById('cfg-open-settings');
  const cfgMaximized = document.getElementById('cfg-maximized');
  function showMaximizedOption() {
    document.getElementById('maximized-row').style.display =
      navigator.platform.startsWith('Win') && cfgHideFullscreen.checked ? '' : 'none';
  }
  const cfgHideFullscreen = document.getElementById('cfg-hide-fullscreen');
  const petShortcut = document.getElementById('cfg-pet-shortcut');
  const shortcutKey = document.getElementById('pet-shortcut-key');
  const shortcutStatus = document.getElementById('pet-shortcut-status');
  let shortcutHint;
  let recording = false;
  let savedKey, savedEnabled;

  const walkHorizonLine = document.getElementById('walk-horizon-line');
  const walkTrackFill = document.getElementById('walk-track-fill');
  const valWalkRange = document.getElementById('val-walk-range');
  const walkPresetBtns = document.querySelectorAll('.walk-preset-btn');
  const btnWalkSnap = document.getElementById('btn-walk-snap');
  const cfgWalkMinX = document.getElementById('cfg-walk-minx');
  const valWalkMinX = document.getElementById('val-walk-minx');
  const cfgWalkMaxX = document.getElementById('cfg-walk-maxx');
  const valWalkMaxX = document.getElementById('val-walk-maxx');
  const cfgWalkHeight = document.getElementById('cfg-walk-height');
  const valWalkHeight = document.getElementById('val-walk-height');
  const btnGroundTaskbar = document.getElementById('btn-ground-taskbar');
  const btnGroundCurrent = document.getElementById('btn-ground-current');
  const cfgWalkSpeed = document.getElementById('cfg-walk-speed');
  const valWalkSpeed = document.getElementById('val-walk-speed');
  const btnSpeedReset = document.getElementById('btn-speed-reset');
  const cfgWalkEnabled = document.getElementById('cfg-walk-enabled');
  const cfgWalkWorking = document.getElementById('cfg-walk-working');
  const cfgWalkSnap = document.getElementById('cfg-walk-snap');

  const monitorSwitches = [...document.querySelectorAll('.test-btn[data-tool]')].map(btn =>
    [document.getElementById('mon-' + btn.dataset.tool), btn.dataset.tool]);
  const cfgSound = document.getElementById('cfg-sound');
  const cfgApprovalSpeech = document.getElementById('cfg-approval-speech');
  const cfgDnd = document.getElementById('cfg-dnd');
  const cfgVolume = document.getElementById('cfg-volume');
  const valVolume = document.getElementById('val-volume');

  const cfgPomoMin = document.getElementById('cfg-pomo-min');
  const btnPomoToggle = document.getElementById('btn-pomo-toggle');
  const pomoStatusText = document.getElementById('pomo-status-text');
  const cfgWaterEnabled = document.getElementById('cfg-water-enabled');
  const waterInterval = document.getElementById('water-interval');
  const cfgWaterMin = document.getElementById('cfg-water-min');

  const aiBase = document.getElementById('ai-base');
  const aiShortcutEnabled = document.getElementById('ai-shortcut-enabled');
  const aiChatEnabled = document.getElementById('ai-chat-enabled');
  const aiDoubleClick = document.getElementById('ai-dblclick-chat');
  const chatBody = document.getElementById('ai-chat-body');
  const chatOptions = document.getElementById('chat-options');
  const personaPanel = document.getElementById('panel-persona');
  const memoryPanel = document.getElementById('panel-memory');
  const aiKey = document.getElementById('ai-key');
  const aiModel = document.getElementById('ai-model');
  const aiPersona = document.getElementById('ai-persona');
  const aiNickname = document.getElementById('ai-nickname');
  const noteOpen = document.getElementById('companion-note-open');
  const noteStatus = document.getElementById('companion-note-status');
  const aiMemoryScope = document.getElementById('ai-memory-scope');
  const loreEnabled = document.getElementById('ai-lore-enabled');
  const aiAutoMemory = document.getElementById('ai-auto-memory');
  const btnSaveAi = document.getElementById('btn-save-ai');

  let currentCfg = null;
  let lastCatalogMeta = null;
  let activeTag = 'ALL';
  let searchTimer = null;
  const initialConfig = window.arkPet.getConfig();

  // Live Spine preview PIXI app
  renderQuality.configurePixiClarity(PIXI);
  const previewApp = new PIXI.Application({
    autoStart: false,
    width: previewStage.clientWidth,
    height: previewStage.clientHeight,
    backgroundAlpha: 0,
    antialias: true,
    powerPreference: 'high-performance',
    resolution: renderQuality.computeRenderResolution(window.devicePixelRatio),
    autoDensity: true,
  });
  // Preview interactions use DOM buttons, not Pixi pointer hit testing.
  previewApp.renderer.events.setTargetElement(null);
  previewStage.appendChild(previewApp.view);

  let previewSpine = null;
  let previewBounds = null;
  let previewAnimMap = { idle: null, move: null, interact: null };
  let loadedPreviewId = null;

  // clientWidth rounds fractional CSS borders at 125%/150%. Measure the
  // content box and align both edges before doubling the backing pixels.
  let previewSize = previewApp.screen.clone();
  function resizePreview() {
    const dpr = window.devicePixelRatio;
    const width = renderQuality.snapToPhysicalPixel(previewSize.width, dpr);
    const height = renderQuality.snapToPhysicalPixel(previewSize.height, dpr);
    const renderer = previewApp.renderer;
    const resolution = renderQuality.computeRenderResolution(dpr);
    if (!width || !height) return;
    if (renderer.resolution === resolution && renderer.width === Math.round(width * resolution)
        && renderer.height === Math.round(height * resolution)) return;
    renderer.resolution = resolution;
    renderer.resize(width, height);
    applyPreviewStyle();
  }
  const previewObserver = new ResizeObserver(([entry]) => {
    previewSize = entry.contentRect;
    resizePreview();
  });
  previewObserver.observe(previewStage);
  const stopWatchingDpr = renderQuality.watchDisplayDpr(resizePreview);
  window.addEventListener('pagehide', () => {
    previewObserver.disconnect();
    stopWatchingDpr();
  }, { once: true });

  const sidebarFooter = saveStatus.closest('.sidebar-footer');
  let saveTimer = null;

  function flashSaved(msg = '已保存并实时同步') {
    saveStatus.textContent = msg;
    saveStatus.title = msg;
    if (sidebarFooter) sidebarFooter.classList.add('is-saved');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveStatus.textContent = '设置自动实时生效';
      saveStatus.title = '';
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

  function applyPreviewStyle() {
    if (!previewSpine || !currentCfg) return;
    const { width, height } = previewApp.screen;
    const bounds = previewBounds;
    const fit = Math.min((height - 16) / bounds.height, (width - 16) / bounds.width);
    const scaleFactor = Math.min(fit, Math.max(0.24, (currentCfg.scale || 0.75) * 0.42));
    const dir = currentCfg.flipX ? -1 : 1;
    previewSpine.scale.set(scaleFactor * dir, scaleFactor);
    previewSpine.alpha = Math.max(0.35, Math.min(1, Number(currentCfg.opacity) || 1));
    previewSpine.x = width / 2 - (bounds.x + bounds.width / 2) * scaleFactor * dir;
    previewSpine.y = height - 8 - (bounds.y + bounds.height) * scaleFactor;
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

  const picker = document.getElementById('skin-picker');
  const skinList = document.getElementById('skin-list');
  const skinPosition = document.getElementById('skin-position');
  let previewGroup = null;
  const acquirePreview = createModelCache(PIXI.Assets);
  let previewModel;
  let previewVersion = 0;
  let deploying = false;

  skinList.addEventListener('wheel', event => {
    if (event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 26
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? skinList.clientWidth : 1;
    skinList.scrollLeft += event.deltaY * scale;
  }, { passive: false });

  function revealSkin(chip) {
    chip?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }

  function renderSkins(group, id) {
    previewGroup = group;
    const skins = group?.skins || [];
    picker.hidden = skins.length < 2;
    const focused = skinList.contains(document.activeElement);
    skinList.replaceChildren();
    if (picker.hidden) return;
    skinPosition.textContent = (skins.findIndex(s => s.id === id) + 1) + ' / ' + skins.length;
    for (const skin of skins) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'skin-chip';
      chip.setAttribute('aria-pressed', String(skin.id === id));
      chip.title = skin.skinLabel + (skin.downloaded ? '' : '（点击下载并部署）');
      const label = document.createElement('span');
      label.textContent = skin.skinLabel;
      chip.append(label);
      if (!skin.downloaded) {
        const badge = document.createElement('small');
        badge.textContent = '云端';
        chip.append(badge);
      }
      chip.addEventListener('click', () => deploySkin(skin, chip));
      skinList.append(chip);
    }
    const selected = skinList.querySelector('[aria-pressed="true"]');
    revealSkin(selected);
    if (focused) selected?.focus({ preventScroll: true });
  }

  for (const [id, delta] of [['skin-prev', -1], ['skin-next', 1]]) {
    document.getElementById(id).addEventListener('click', () => {
      if (deploying || !previewGroup) return;
      const skin = skinSelection.adjacent(previewGroup.skins, loadedPreviewId, delta);
      const chip = skinList.children[previewGroup.skins.indexOf(skin)];
      revealSkin(chip);
      deploySkin(skin, chip);
    });
  }

  async function deploySkin(skin, button, create = false) {
    if (deploying || skin.unavailable) return;
    if (!create && skin.downloaded && skin.id === currentCfg.operatorId && skin.id === loadedPreviewId && previewSpine) return;
    deploying = true;
    const status = button.querySelector('small, .op-cloud-tag, .op-deployed-tag, .op-skin');
    const text = status?.textContent;
    button.setAttribute('aria-busy', 'true');
    if (!skin.downloaded && status) status.textContent = '处理中…';
    try {
      const target = currentCfg.activePetId;
      const controls = petSettings(currentCfg, window.arkPet);
      const saved = await skinSelection.deploy(skin, {
        downloadOperator: window.arkPet.downloadOperator,
        updateConfig: create ? controls.add : controls.replace,
      });
      if (!saved) return flashSaved('已取消下载');
      if (!create && saved.activePetId !== target) {
        // A download may have switched the shared library while the user
        // selected another pet. Refresh the current pet and its list too.
        if (skin.downloaded) await loadPreviewOperator(saved.operatorId);
        else await refreshFolder();
        return;
      }
      currentCfg = saved;
      await Promise.all([
        skin.downloaded ? loadPreviewOperator(skin.id) : refreshCatalogMeta({ strictPreview: true }),
        renderOperators(opSearch.value, true),
      ]);
      if (!previewSpine || loadedPreviewId !== skin.id) throw new Error('未能加载所选服装预览');
      flashSaved('已部署 ' + previewName.textContent + ' · ' + skin.skinLabel);
    } catch (err) {
      flashSaved('切换失败：' + err.message);
    } finally {
      if (status) status.textContent = text;
      button.removeAttribute('aria-busy');
      deploying = false;
    }
  }

  async function loadPreviewOperator(operatorId) {
    const version = ++previewVersion;
    const assets = await window.arkPet.getOperatorAssets(operatorId);
    if (version !== previewVersion) return;
    const group = await window.arkPet.getOperatorGroup(assets?.id || operatorId);
    if (version !== previewVersion) return;
    const id = assets?.id || operatorId;
    const skin = group?.skins.find(s => s.id === id);
    previewName.textContent = group?.name || '未部署干员';
    previewCode.textContent = group?.appellation || (group ? id : '请选择干员');
    previewSkin.textContent = skin?.skinLabel || '暂无素材';
    previewSkin.title = previewSkin.textContent;
    const rarity = getRarityMeta(group?.sortTags, group?.type);
    previewRarity.textContent = group ? rarity.stars : '';
    previewRarity.style.color = rarity.color;
    renderSkins(group, id);
    renderClick();
    if (assets && previewSpine && loadedPreviewId === id && previewModel.url === assets.skelUrl) return;

    const next = assets ? await acquirePreview(assets.skelUrl).catch(() => null) : null;
    if (version !== previewVersion) {
      next?.release();
      return;
    }
    let replacement = null;
    if (assets) {
      try {
        if (!next?.resource?.spineData) throw new Error('无法读取服装预览，请检查本地素材');
        renderQuality.applySpineTextureClarity(next.resource, PIXI);
        replacement = new PIXI.spine.Spine(next.resource.spineData);
      } catch (error) {
        next?.release();
        throw error;
      }
    }
    if (previewSpine) {
      previewApp.stage.removeChild(previewSpine);
      previewSpine.destroy({ children: true });
      previewSpine = null;
    }
    previewModel?.release();
    previewModel = next;
    loadedPreviewId = id;
    if (!replacement) {
      previewApp.stop();
      previewApp.render();
      return;
    }
    previewSpine = replacement;
    previewAnimMap = resolveAnimations(previewSpine);
    previewApp.stage.addChild(previewSpine);
    if (!document.querySelector('.shell').hidden) previewApp.start();
    // Measure one idle pose so animated attachments cannot make the preview jitter.
    playPreviewAnim('idle');
    previewSpine.update(0);
    previewBounds = previewSpine.getLocalBounds().clone();
    applyPreviewStyle();
    playPreviewAnim([...previewAnimBtns].find(btn => btn.classList.contains('active'))?.dataset.anim || 'idle');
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

  let softwareUpdates;
  function selectTab(tab) {
    if (tab === 'software') {
      syncStartup();
      softwareUpdates ??= bindUpdateUI(document.getElementById('update-panel'));
    }
    softwareUpdates?.(tab === 'software');
    if (tab !== 'behavior') {
      finishTrack();
      window.arkPet.setGuide('off');
    }
    navBtns.forEach(btn => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    panels.forEach(panel => panel.classList.toggle('active', panel.id === `tab-${tab}`));
    document.getElementById('main-content').scrollTop = 0;
  }

  navBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      selectTab(btn.dataset.tab);
      if (btn.dataset.tab !== 'assistant') return;
      const cfg = currentCfg || await initialConfig;
      if (btn.classList.contains('active')) chatGuide.show(cfg);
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

  btnToggleAssets.addEventListener('click', () => {
    const expanded = !assetDrawer.classList.toggle('hidden');
    btnToggleAssets.setAttribute('aria-expanded', String(expanded));
    btnToggleAssets.classList.toggle('active', expanded);
  });

  async function refreshCatalogMeta({ strictPreview = false, meta } = {}) {
    meta ??= await window.arkPet.getCatalogMeta();
    if (meta?.root !== lastCatalogMeta?.root) loadedPreviewId = null;
    lastCatalogMeta = meta;
    const hasIndex = Boolean(meta && meta.hasIndex);
    renderAssetLocation(meta);
    if (hasIndex) {
      opCountPill.textContent = `${meta.operatorCount} 位干员 · 本地 ${meta.downloadedCount}/${meta.totalCount} 个模型`;
      opCountPill.title = `索引共 ${meta.indexedCount} 条，含 ${meta.indexedCount - meta.totalCount} 条暂无素材的记录`;
    } else {
      opCountPill.title = '';
      opCountPill.textContent = '尚未加载素材目录';
    }
    btnDlStarter.disabled = !hasIndex || Boolean(meta?.isDownloading);
    btnDlAll.disabled = !hasIndex || Boolean(meta?.isDownloading);
    if (meta?.downloadProgress) renderDownloadProgress(meta.downloadProgress);
    try {
      await loadPreviewOperator(currentCfg.operatorId);
    } catch (err) {
      if (strictPreview) throw err;
      flashSaved(err.message);
    }
    return meta;
  }

  async function refreshFolder(meta) {
    loadedPreviewId = null;
    await refreshCatalogMeta({ meta });
    await renderOperators(opSearch.value);
  }

  async function handlePickFolder() {
    const res = await window.arkPet.pickAssetFolder();
    if (res?.canceled) return res;
    if (!res?.ok) {
      flashSaved(res?.error || '所选目录无效');
      return res;
    }
    await refreshFolder(res.meta);
    flashSaved('已切换本地素材目录');
    return res;
  }

  async function handleSyncIndex(triggerBtn) {
    const prevText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = '获取目录中…';
    }
    try {
      const res = await window.arkPet.syncCatalogIndex({
        mirror: cfgMirror.value,
        customBaseUrl: cfgCustomMirror.value.trim(),
      });
      if (res?.canceled) {
        flashSaved('已取消同步');
        return res;
      }
      if (!res?.ok) {
        flashSaved(`目录同步失败：${res?.error || '请尝试切换下载源'}`);
        return res;
      }
      await refreshFolder(res.meta);
      flashSaved(`目录同步完成（共 ${res.meta?.totalCount || 0} 个模型）`);
      return res;
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevText;
      }
    }
  }

  function batchMessage(result) {
    if (result.cancelled) return `已停止下载（已处理 ${result.completed}/${result.total}）`;
    const title = result.failed ? (result.succeeded ? '部分下载失败' : '下载失败') : '下载完成';
    const counts = `成功 ${result.succeeded}，跳过 ${result.skipped}，失败 ${result.failed}`;
    return `${title}（${counts}）${result.errorSummary ? '：' + result.errorSummary : ''}`;
  }

  async function handleBatchDownload(mode) {
    btnDlStarter.disabled = btnDlAll.disabled = true;
    const res = await window.arkPet.downloadBatch(mode);
    await refreshCatalogMeta({ meta: res?.meta });
    if (res?.canceled) return flashSaved('已取消下载');
    await renderOperators(opSearch.value);
    flashSaved(res?.result ? batchMessage(res.result) : `下载失败：${res?.error || '请检查网络或切换下载源'}`);
  }

  btnOnboardSync.addEventListener('click', () => handleSyncIndex(btnOnboardSync));
  btnOnboardFolder.addEventListener('click', handlePickFolder);
  btnPickFolder.addEventListener('click', handlePickFolder);
  btnSyncIndex.addEventListener('click', () => handleSyncIndex(btnSyncIndex));
  btnDlStarter.addEventListener('click', () => handleBatchDownload('starter'));
  btnDlAll.addEventListener('click', () => handleBatchDownload('all'));
  btnDlCancel.addEventListener('click', async () => {
    dlProgressText.textContent = '正在停止下载…';
    await window.arkPet.cancelDownload();
  });

  cfgMirror.addEventListener('change', async () => {
    const isCustom = cfgMirror.value === 'custom';
    cfgCustomMirror.classList.toggle('hidden', !isCustom);
    await window.arkPet.updateConfig({
      assetSource: {
        mirror: cfgMirror.value,
        customBaseUrl: cfgCustomMirror.value.trim(),
      },
    });
    flashSaved('已切换下载源');
  });

  cfgCustomMirror.addEventListener('change', async () => {
    await window.arkPet.updateConfig({
      assetSource: {
        mirror: cfgMirror.value,
        customBaseUrl: cfgCustomMirror.value.trim(),
      },
    });
    flashSaved('已保存自定义镜像地址');
  });

  let progressHideTimer;

  function transferSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(2) + ' MiB';
  }

  function renderDownloadProgress(p) {
    if (!p) return;
    clearTimeout(progressHideTimer);
    const downloading = p.phase === 'downloading';
    const single = p.mode === 'single';
    const fraction = downloading && single && p.totalBytes ? Math.min(1, p.receivedBytes / p.totalBytes) : 0;
    const pct = p.total ? Math.min(downloading ? 99 : 100, Math.round((p.completed + fraction) * 100 / p.total)) : 0;
    dlProgressWrap.classList.remove('hidden');
    dlProgressFill.style.width = `${pct}%`;
    btnDlCancel.classList.toggle('hidden', !downloading);
    btnDlStarter.disabled = btnDlAll.disabled = downloading || !lastCatalogMeta?.hasIndex;
    for (const button of [btnOnboardSync, btnOnboardFolder, btnRetryFolder, btnPickFolder, btnSyncIndex]) {
      button.disabled = downloading;
    }
    if (downloading) {
      const cur = p.currentName ? ` · ${p.currentName}` : '';
      const count = single ? `第 ${p.completed + 1} / ${p.total} 个文件` : `已处理 ${p.completed} / ${p.total} 个模型`;
      const details = [`${count} (${pct}%)${cur}`];
      if (p.fileName) {
        const action = p.retry ? '重试 ' : p.switched ? '已切换至 ' : '';
        const size = p.totalBytes ? ' / ' + transferSize(p.totalBytes) : '';
        details.push(p.fileName, action + p.host, p.receivedBytes ? transferSize(p.receivedBytes) + size : '等待数据…');
      }
      dlProgressText.textContent = details.join(' · ');
      return;
    }
    if (p.succeeded !== undefined) {
      dlProgressText.textContent = batchMessage(p);
    } else if (p.phase === 'cancelled') {
      dlProgressText.textContent = `已停止（已处理 ${p.completed} / ${p.total}）`;
    } else if (p.phase === 'failed') {
      dlProgressText.textContent = '下载失败：' + (p.errorSummary || '请检查网络或切换下载源');
    } else {
      dlProgressText.textContent = `下载完成：${p.completed} / ${p.total}`;
    }
    if (p.failed || p.phase === 'failed') return;
    progressHideTimer = setTimeout(() => dlProgressWrap.classList.add('hidden'), 2800);
  }

  window.arkPet.onDownloadProgress(renderDownloadProgress);

  let searchVersion = 0;
  const pageSize = 90;

  function skinSummary(group) {
    const count = group.skins.length;
    if (count === 1) return group.skins[0].skinLabel;
    if (group.downloadedCount && group.downloadedCount < count) {
      return '本地 ' + group.downloadedCount + '/' + count + ' 套';
    }
    return count + ' 套服装';
  }

  async function renderOperators(query = '', preserve = false) {
    const version = ++searchVersion;
    const items = await window.arkPet.searchGroups(query, activeTag, currentCfg?.operatorId);
    if (version !== searchVersion) return;
    const selectedIndex = items.findIndex(group => group.skins.some(s => s.id === currentCfg?.operatorId && s.downloaded));
    if (selectedIndex > 0) items.unshift(items.splice(selectedIndex, 1)[0]);
    const focused = preserve && opList.contains(document.activeElement);
    const initial = preserve ? Math.max(pageSize, opList.querySelectorAll('.op-card').length) : pageSize;
    opList.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = lastCatalogMeta?.hasIndex
        ? '没有找到匹配的干员或服装，试试清空筛选条件'
        : lastCatalogMeta?.pendingRoot ? '请重新读取原目录，或选择其他素材库'
        : '请先获取干员目录或选择本地素材文件夹';
      opList.append(empty);
      return;
    }

    // Keep the full result set reachable without mounting thousands of enemy cards.
    let cursor = 0;
    function appendPage(size) {
      const fragment = document.createDocumentFragment();
      const controls = petSettings(currentCfg, window.arkPet);
      for (const group of items.slice(cursor, cursor + size)) {
        const rarity = getRarityMeta(group.sortTags, group.type);
        const selected = group.skins.some(s => s.id === currentCfg?.operatorId && s.downloaded);
        const skin = skinSelection.choose(group, currentCfg?.operatorId);
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.id = group.id;
        card.className = selected ? 'op-card selected' : 'op-card';
        card.setAttribute('aria-pressed', String(selected));
        card.style.setProperty('--rarity-color', rarity.color);
        card.disabled = skin.unavailable;
        card.title = group.name + ' · ' + (group.type === 'Enemy' ? group.id : skin.skinLabel);
        if (group.aliases) {
          card.title += '\n相同模型：' + group.aliases.map(a => a.name + '（' + a.id + '）').join('、');
        }
        const row = document.createElement('div');
        row.className = 'op-name-row';
        const name = document.createElement('span');
        name.className = 'op-name';
        name.textContent = group.name;
        row.append(name);
        if (selected || !group.downloaded) {
          const tag = document.createElement('span');
          tag.className = selected ? 'op-deployed-tag' : 'op-cloud-tag';
          tag.textContent = skin.unavailable ? '暂无素材' : selected ? '已部署' : '云端';
          row.append(tag);
        }
        const sub = document.createElement('div');
        sub.className = 'op-sub';
        const description = document.createElement('span');
        description.className = 'op-skin';
        description.textContent = skinSummary(group) + (group.aliases ? ' · 已合并 ' + group.aliases.length + ' 项' : '');
        const stars = document.createElement('span');
        stars.className = 'op-stars';
        stars.style.color = rarity.color;
        stars.textContent = group.type === 'Enemy' ? '敌方' : rarity.stars;
        sub.append(description, stars);
        card.append(row, sub);
        card.addEventListener('click', () => deploySkin(skin, card));
        if (!controls.selected) {
          fragment.append(card);
          continue;
        }
        const wrap = document.createElement('div');
        wrap.className = 'op-deploy';
        const add = document.createElement('button');
        add.className = 'op-add';
        add.textContent = '+ 新建部署';
        add.disabled = skin.unavailable || !controls.canAdd;
        add.addEventListener('click', () => deploySkin(skin, add, true));
        wrap.append(card, add);
        fragment.append(wrap);
      }
      cursor += size;
      if (cursor < items.length) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'btn-ghost op-more';
        more.textContent = '加载更多（剩余 ' + (items.length - cursor) + '）';
        more.addEventListener('click', () => {
          const next = cursor;
          more.remove();
          appendPage(pageSize);
          opList.children[next].focus();
        });
        fragment.append(more);
      }
      opList.append(fragment);
    }
    appendPage(initial);
    opList.scrollTop = 0;
    if (focused) opList.querySelector('.selected')?.focus({ preventScroll: true });
  }

  opSearch.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderOperators(opSearch.value), 160);
  });

  const trackParts = walkTrackFill.querySelectorAll('[data-part]');
  let trackDrag = null;

  function syncTrackHandles(min, max) {
    const span = Number(cfgWalkMaxX.min);
    for (const part of trackParts) {
      const type = part.dataset.part;
      const value = type === 'right' ? max : min;
      const low = type === 'right' ? min + span : 0;
      const high = type === 'left' ? max - span : type === 'pan' ? 100 - (max - min) : 100;
      part.setAttribute('aria-valuemin', String(low));
      part.setAttribute('aria-valuemax', String(high));
      part.setAttribute('aria-valuenow', String(value));
      part.setAttribute('aria-valuetext', type === 'pan' ? min + '% 至 ' + max + '%' : value + '%');
    }
  }

  walkTrackFill.addEventListener('keydown', event => {
    const type = event.target.dataset.part;
    if (!type || trackDrag || event.altKey || event.ctrlKey || event.metaKey) return;
    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!direction && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const change = direction ? { stepPct: direction * (event.shiftKey ? 5 : 1) }
      : { ratio: event.key === 'Home' ? 0 : 1 };
    window.arkPet.updateGuide({ type, ...change }, true);
    flashSaved();
  });

  walkTrackFill.addEventListener('pointerdown', event => {
    const part = event.target.closest('[data-part]');
    if (!part || trackDrag || event.button !== 0 || !event.isPrimary) return;
    const width = walkHorizonLine.getBoundingClientRect().width;
    if (!width) return;
    event.preventDefault();
    part.focus({ preventScroll: true });
    part.setPointerCapture(event.pointerId);
    trackDrag = {
      part, id: event.pointerId, type: part.dataset.part, x: event.clientX,
      width, start: Number(part.getAttribute('aria-valuenow')), last: 0,
    };
    window.arkPet.setGuide('preview');
  });

  function moveTrack(event) {
    if (!trackDrag || event.pointerId !== trackDrag.id) return;
    // Use the original rail width and grip offset even after reaching a clamp.
    const delta = Math.round((event.clientX - trackDrag.x) * 100 / trackDrag.width);
    if (delta === trackDrag.last) return;
    trackDrag.last = delta;
    window.arkPet.updateGuide({ type: trackDrag.type, ratio: (trackDrag.start + delta) / 100 });
  }

  function finishTrack(event) {
    if (!trackDrag || (event && event.pointerId !== trackDrag.id)) return;
    if (event?.type === 'pointerup') moveTrack(event);
    const { part, id } = trackDrag;
    trackDrag = null;
    if (part.hasPointerCapture(id)) part.releasePointerCapture(id);
    window.arkPet.updateGuide(null, true);
    flashSaved();
  }

  window.addEventListener('pointermove', moveTrack, true);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    window.addEventListener(type, finishTrack, true);
  }
  window.addEventListener('blur', () => finishTrack());

  function renderWalkVisuals(walk, scale = 0.75) {
    const minPct = Math.round((walk?.minXRatio ?? 0) * 100);
    const maxPct = Math.round((walk?.maxXRatio ?? 1) * 100);
    const offsetPx = Math.round(walk?.groundOffsetPx ?? 0);
    const mult = Number(walk?.speedMultiplier ?? 1);
    const naturalPx = Math.round(84 * (Number(scale) || 0.75));
    const actualPx = Math.max(18, Math.round(naturalPx * mult));

    syncTrackHandles(minPct, maxPct);
    cfgWalkMinX.value = minPct;
    valWalkMinX.textContent = `${minPct}%`;
    cfgWalkMaxX.value = maxPct;
    valWalkMaxX.textContent = `${maxPct}%`;
    valWalkRange.textContent = `${minPct}% — ${maxPct}%`;
    walkTrackFill.style.left = `${minPct}%`;
    walkTrackFill.style.width = `${Math.max(0, maxPct - minPct)}%`;
    const level = Math.min(1, offsetPx / Math.max(1, Number(cfgWalkHeight.max)));
    walkHorizonLine.style.bottom = `calc((100% - 36px) * ${level})`;

    walkPresetBtns.forEach((b) => {
      const match = Number(b.dataset.min) === minPct && Number(b.dataset.max) === maxPct;
      b.classList.toggle('active', match);
      b.setAttribute('aria-pressed', String(match));
    });

    cfgWalkHeight.value = offsetPx;
    valWalkHeight.textContent = offsetPx === 0 ? '紧贴任务栏 (0 px)' : `任务栏 +${offsetPx} px`;

    cfgWalkSpeed.value = Math.round(mult * 100);
    const recLabel = Math.abs(mult - 1) < 0.03 ? ' 推荐' : '';
    valWalkSpeed.textContent = `${mult.toFixed(2).replace(/\.00$/, '.0')}×${recLabel} (${actualPx} px/s)`;

    cfgWalkEnabled.checked = walk?.enabled !== false;
    cfgWalkWorking.checked = walk?.walkWhileWorking !== false;
    cfgWalkSnap.checked = walk?.snapToGround !== false;
  }

  const audioPreview = createAudioPlayer(window.arkPet, () => currentCfg, flashSaved);
  const scope = document.getElementById('click-scope');
  const clickSfx = document.getElementById('click-sfx');
  const clickVoice = document.getElementById('click-voice');
  const sfxVolume = document.getElementById('click-sfx-volume');
  const voiceVolume = document.getElementById('click-voice-volume');
  const resetClick = document.getElementById('click-reset');
  const language = document.getElementById('voice-lang');
  let audioOperator = null;
  const alertRows = new Map();

  function saveAudio(audio) {
    audioPreview.cancelClick();
    audioPreview.cancelAlert();
    return window.arkPet.updateConfig({ audio }).then(() => flashSaved())
      .catch(err => flashSaved('保存失败：' + err.message));
  }

  function showClickVolume(input) {
    const percent = input.value + '%';
    input.closest('.slider-box').querySelector('output').value = percent;
    input.setAttribute('aria-valuetext', percent);
  }

  function renderClick() {
    const global = scope.value === 'defaults';
    const enemy = previewGroup?.type === 'Enemy';
    const controls = petSettings(currentCfg, window.arkPet);
    const override = controls.clickOverride(previewGroup?.baseId);
    document.querySelector('#click-title .scope').classList.toggle('shared', global);
    document.querySelector('#click-title .scope').textContent = global ? '全局共享' : petLabel(controls.selected);
    const value = { ...currentCfg.audio.defaults, ...(!global && override) };
    const available = previewGroup?.voiceLangs ?? (previewGroup && !enemy ? ['cn', 'jp'] : []);
    const selection = voiceSelection(available, value.voiceLang, global);
    scope.options[0].textContent = '当前桌宠 · ' + (previewGroup?.name || currentCfg.operatorId);
    document.getElementById('click-state').textContent = global ? '未单独设置的桌宠共用'
      : override ? '已单独设置' : '跟随默认';
    resetClick.classList.toggle('hidden', global || !override);
    clickSfx.checked = value.clickSfxEnabled;
    clickSfx.disabled = !global && !previewGroup;
    clickVoice.disabled = !global && !available.length;
    clickVoice.checked = value.clickVoiceEnabled && !clickVoice.disabled;
    sfxVolume.disabled = clickSfx.disabled;
    voiceVolume.disabled = clickVoice.disabled;
    for (const slider of [sfxVolume, voiceVolume]) {
      slider.value = Math.round(value[slider.name] * 100);
      showClickVolume(slider);
    }
    const key = selection.choices.join(',');
    if (language.dataset.choices !== key) {
      const options = selection.choices.map(code => new Option(code === 'random' ? '随机' : voiceLanguages[code], code));
      language.replaceChildren(...(options.length ? options : [new Option('无可用配音', '')]));
      language.dataset.choices = key;
    }
    language.disabled = selection.choices.length < 2;
    language.value = selection.value || '';
    document.getElementById('voice-hint').textContent = enemy ? '敌方单位仅可试听点击音效'
      : previewGroup || global ? selection.hint : '请先选择干员';
  }

  function clickValues() {
    return {
      clickSfxEnabled: clickSfx.checked, clickVoiceEnabled: clickVoice.checked,
      clickSfxVolume: sfxVolume.valueAsNumber / 100, clickVoiceVolume: voiceVolume.valueAsNumber / 100,
      voiceLang: language.value,
    };
  }

  scope.addEventListener('change', () => {
    audioPreview.cancelClick();
    renderClick();
  });
  function saveClick(patch) {
    if (scope.value === 'defaults') saveAudio({ defaults: patch });
    else if (previewGroup) {
      audioPreview.cancelClick();
      petSettings(currentCfg, window.arkPet).saveClick(previewGroup.baseId, patch)
        .then(() => flashSaved()).catch(report);
    }
  }


  clickSfx.addEventListener('change', () => saveClick({ clickSfxEnabled: clickSfx.checked }));
  clickVoice.addEventListener('change', () => saveClick({ clickVoiceEnabled: clickVoice.checked }));
  language.addEventListener('change', () => saveClick({ voiceLang: language.value }));
  for (const slider of [sfxVolume, voiceVolume]) {
    slider.addEventListener('input', () => showClickVolume(slider));
    slider.addEventListener('change', () => saveClick({ [slider.name]: slider.valueAsNumber / 100 }));
  }
  resetClick.addEventListener('click', () => saveClick(null));
  document.getElementById('click-preview').addEventListener('click', () => {
    const values = clickValues();
    if (previewGroup?.type === 'Enemy') values.clickVoiceEnabled = false;
    audioPreview.cancelAlert();
    audioPreview.click(values);
    if ((!values.clickSfxEnabled || !values.clickSfxVolume) && (!values.clickVoiceEnabled || !values.clickVoiceVolume)) {
      flashSaved('当前点击已静音');
    }
  });

  function addAlertRow(container, tool) {
    const row = document.getElementById('alert-template').content.firstElementChild.cloneNode(true);
    const select = row.querySelector('select');
    select.id = 'sound-' + (tool || 'default');
    row.querySelector('label').htmlFor = select.id;
    if (!tool) {
      select.options[0].remove();
      row.querySelector('label').textContent = '默认通知音';
      container.prepend(row);
    } else {
      container.append(row);
    }
    function setSound(sound, file) {
      const change = tool
        ? { perTool: { [tool]: { sound, customPath: file } } }
        : { defaultSound: sound, defaultCustomPath: file };
      saveAudio({ alerts: change });
    }
    select.addEventListener('change', () => setSound(select.value));
    row.querySelector('button').addEventListener('click', async () => {
      try {
        const file = await window.arkPet.pickAudioFile();
        if (file) setSound('custom', file);
      } catch (err) {
        flashSaved('无法选择音频：' + err.message);
      }
    });
    alertRows.set(tool, alerts => {
      select.value = tool ? alerts.perTool[tool].sound : alerts.defaultSound;
      const file = tool ? alerts.perTool[tool].customPath : alerts.defaultCustomPath;
      row.querySelector('.audio-file').classList.toggle('hidden', select.value !== 'custom');
      const name = row.querySelector('.audio-name');
      name.textContent = file.split(/[\\/]/).pop() || '未选择文件';
      name.title = file;
    });
  }

  addAlertRow(document.getElementById('alert-default'));
  document.querySelectorAll('.test-btn').forEach(btn => addAlertRow(btn.closest('.monitor-card'), btn.dataset.tool));
  document.getElementById('alert-preview').addEventListener('click', () => {
    audioPreview.cancelClick();
    audioPreview.alert(null, true);
    if (currentCfg.audio.alerts.defaultSound === 'none') flashSaved('默认通知音已静音');
  });

  function syncAudio(cfg) {
    for (const render of alertRows.values()) render(cfg.audio.alerts);
    if (audioOperator !== cfg.operatorId) {
      audioPreview.cancelClick();
      audioPreview.cancelAlert();
      audioOperator = cfg.operatorId;
      previewGroup = null;
      if (!deploying && previewVersion > 0) loadPreviewOperator(cfg.operatorId).catch(err => flashSaved(err.message));
    }
    renderClick();
  }

  const petList = document.getElementById('pet-list');
  const petName = document.getElementById('pet-name');
  const petAdd = document.getElementById('pet-add');
  const names = new Map();
  const petTitle = pet => pet.name || names.get(pet.operatorId) || pet.operatorId;
  const petLabel = pet => pet ? '当前桌宠 · ' + petTitle(pet) : '当前桌宠';
  const report = err => flashSaved(err.message);
  function editPet(patch) {
    return window.arkPet.updatePet(currentCfg.activePetId, patch).then(() => flashSaved()).catch(report);
  }

  const settingsSpeech = createSpeechPlayer(window.arkPet);
  window.addEventListener('beforeunload', () => settingsSpeech?.dispose?.());
  const ttsControls = {
    enabled: document.getElementById('tts-enabled'), apiBase: document.getElementById('tts-base'),
    apiKey: document.getElementById('tts-key'), model: document.getElementById('tts-model'),
    voice: document.getElementById('tts-voice'), autoRead: document.getElementById('tts-auto'),
    volume: document.getElementById('tts-volume'), timeoutSeconds: document.getElementById('tts-timeout'),
  };
  const ttsPetVoice = document.getElementById('tts-pet-voice');
  const ttsPetAuto = document.getElementById('tts-pet-auto');
  const ttsFeedback = document.getElementById('tts-feedback');
  const ttsTest = document.getElementById('tts-test');
  let ttsPetId, ttsProbeId = 0;

  function ttsValue(key, control) {
    if (control.type === 'checkbox') return control.checked;
    if (key === 'volume') return control.valueAsNumber / 100;
    if (key === 'timeoutSeconds') {
      const value = control.valueAsNumber;
      return Number.isFinite(value) ? Math.max(10, Math.min(3600, Math.round(value))) : 600;
    }
    return control.value.trim();
  }

  function syncTts(cfg) {
    for (const [key, control] of Object.entries(ttsControls)) {
      if (control.type === 'checkbox') control.checked = cfg.tts[key];
      else if (document.activeElement !== control) {
        control.value = key === 'volume' ? Math.round(cfg.tts.volume * 100) : cfg.tts[key];
      }
    }
    document.getElementById('tts-volume-value').textContent = Math.round(cfg.tts.volume * 100) + '%';
    const override = cfg.pets.find(pet => pet.id === cfg.activePetId)?.ttsOverride;
    if (ttsPetId !== cfg.activePetId || document.activeElement !== ttsPetVoice) {
      ttsPetVoice.value = override?.voice || '';
    }
    ttsPetVoice.placeholder = cfg.tts.voice ? '留空使用 ' + cfg.tts.voice : '留空使用默认声线';
    ttsPetAuto.value = override?.autoRead == null ? 'inherit' : String(override.autoRead);
    ttsPetId = cfg.activePetId;
    document.getElementById('tts-note').textContent = cfg.tts.enabled
      ? cfg.tts.model ? '已启用 · ' + cfg.tts.model : '请配置语音服务' : '未启用';
  }

  for (const [key, control] of Object.entries(ttsControls)) {
    control.addEventListener('change', async () => {
      const value = ttsValue(key, control);
      if (key === 'timeoutSeconds') control.value = value;
      try {
        const cfg = await window.arkPet.updateConfig({ tts: { [key]: value } });
        syncTts(cfg);
        flashSaved();
      } catch {
        syncTts(currentCfg);
        feedback(ttsFeedback, '语音设置保存失败，请重试。', 'error');
      }
    });
  }
  ttsControls.volume.addEventListener('input', () => {
    document.getElementById('tts-volume-value').textContent = ttsControls.volume.value + '%';
  });

  function saveTtsOverride(control, value) {
    control.addEventListener('change', async () => {
      const patch = control === ttsPetVoice ? { voice: value() } : { autoRead: value() };
      try {
        const cfg = await window.arkPet.updatePet(currentCfg.activePetId, { ttsOverride: patch });
        syncTts(cfg);
        flashSaved();
      } catch {
        syncTts(currentCfg);
        feedback(ttsFeedback, '桌宠朗读偏好保存失败，请重试。', 'error');
      }
    });
  }
  saveTtsOverride(ttsPetVoice, () => ttsPetVoice.value.trim());
  saveTtsOverride(ttsPetAuto, () => ttsPetAuto.value === 'inherit' ? null : ttsPetAuto.value === 'true');

  ttsTest.addEventListener('click', async () => {
    const draft = Object.fromEntries(Object.entries(ttsControls).map(([key, control]) => [key, ttsValue(key, control)]));
    if (!endpoint(draft.apiBase)) {
      feedback(ttsFeedback, '请填写有效的 HTTP 或 HTTPS 语音服务地址。', 'error');
      return;
    }
    if (!draft.model || !draft.voice) {
      feedback(ttsFeedback, '请填写语音模型和默认声线后再试听。', 'error');
      return;
    }
    const probeId = ++ttsProbeId;
    ttsTest.disabled = true;
    feedback(ttsFeedback, '正在合成并播放试听，首次加载可能需要等待…');
    try {
      const result = await window.arkPet.testTtsConnection(draft);
      if (probeId !== ttsProbeId) return;
      feedback(ttsFeedback, result.ok ? '试听完成。' : result.error || '语音试听失败，请检查服务配置。', result.ok ? 'success' : 'error');
    } catch {
      if (probeId === ttsProbeId) feedback(ttsFeedback, '语音试听失败，请检查服务配置。', 'error');
    } finally {
      if (probeId === ttsProbeId) ttsTest.disabled = false;
    }
  });
  document.getElementById('tts-stop').addEventListener('click', async () => {
    const probeId = ++ttsProbeId;
    ttsTest.disabled = true;
    try {
      await window.arkPet.stopSpeech();
      if (probeId === ttsProbeId) feedback(ttsFeedback, '已停止朗读。');
    } catch {
      if (probeId === ttsProbeId) feedback(ttsFeedback, '无法停止朗读，请重试。', 'error');
    } finally {
      if (probeId === ttsProbeId) ttsTest.disabled = false;
    }
  });

  petAdd.onclick = () => petSettings(currentCfg, window.arkPet).add({}).catch(report);
  petName.onchange = () => editPet({ name: petName.value.trim() });
  const flags = {
    'pet-alerts': ['monitors', 'receiveAlerts'],
    'pet-working': ['monitors', 'walkWhileWorking'],
    'pet-reminders': ['reminders', 'receiveReminders'],
  };
  for (const [id, [group, key]] of Object.entries(flags)) {
    document.getElementById(id).onchange = e => editPet({ [group]: { [key]: e.target.checked } });
  }

  function renderSquad() {
    const { pets, activePetId } = currentCfg;
    const { selected, canAdd, slotNumber, limit } = petSettings(currentCfg, window.arkPet);
    petAdd.disabled = !canAdd;
    for (const el of document.querySelectorAll('.squad, .slot-head, .pet-options')) el.classList.toggle('hidden', !selected);
    for (const badge of document.querySelectorAll('.pet-scope')) badge.textContent = petLabel(selected);
    if (!selected) return;
    document.getElementById('pet-count').textContent = `(${pets.length}/${limit})`;
    document.getElementById('pet-slot').textContent = 'SLOT ' + slotNumber(selected);
    if (document.activeElement !== petName || petName.dataset.id !== selected.id) petName.value = selected.name;
    petName.dataset.id = selected.id;
    for (const [id, [group, key]] of Object.entries(flags)) document.getElementById(id).checked = selected[group][key];
    const rows = pets.map(pet => {
      if (!names.has(pet.operatorId)) {
        names.set(pet.operatorId, pet.operatorId);
        window.arkPet.getOperatorGroup(pet.operatorId).then(group => {
          if (group?.name) {
            names.set(pet.operatorId, group.name);
            renderSquad();
            renderClick();
          }
        }).catch(report);
      }
      const row = document.createElement('div');
      row.className = 'squad-row' + (pet.id === activePetId ? ' selected' : '') + (pet.visible ? ' online' : '');
      function action(text, title, method, disabled = false) {
        const btn = document.createElement('button');
        btn.textContent = text;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.disabled = disabled;
        btn.onclick = () => window.arkPet[method](pet.id).catch(report);
        row.append(btn);
        return btn;
      }
      const number = document.createElement('span');
      number.className = 'squad-number';
      number.textContent = slotNumber(pet);
      const select = action(petTitle(pet), '编辑 ' + number.textContent + ' · ' + petTitle(pet), 'selectPet');
      select.prepend(number);
      select.setAttribute('aria-pressed', String(pet.id === activePetId));
      action('', pet.visible ? '隐藏' : '显示', 'togglePetVisible').className = 'eye';
      action('⧉', '复制此桌宠', 'duplicatePet', !canAdd);
      action('×', '移除此桌宠', 'removePet', pets.length === 1);
      return row;
    });
    petList.replaceChildren(...rows);
    const row = petList.querySelector('.selected');
    if (row.offsetTop < petList.scrollTop || row.offsetTop + row.offsetHeight > petList.scrollTop + petList.clientHeight)
      petList.scrollTop = row.offsetTop;
  }

  const syncRoutine = setupRoutineSettings();
  const syncFurniture = setupFurnitureSettings(petLabel, acquirePreview, open => {
    if (open) {
      finishTrack();
      window.arkPet.setGuide('off');
      previewApp.stop();
    } else if (previewSpine) previewApp.start();
  });
  async function showFurniture() {
    await initialConfig;
    if (document.getElementById('furniture-desk').hidden) selectTab('behavior');
    await syncFurniture.open(true);
  }
  window.arkPet.onShowFurniture?.(showFurniture);
  function syncForm(cfg) {
    const previous = currentCfg;
    currentCfg = cfg;
    syncRoutine(cfg);
    syncFurniture(cfg);
    renderSquad();
    syncTts(cfg);
    if (previous && (previous.activePetId !== cfg.activePetId || previous.pets?.length !== cfg.pets?.length)) {
      audioPreview.cancelClick();
      renderOperators(opSearch.value, true);
      if (deploying && previous.operatorId !== cfg.operatorId) loadPreviewOperator(cfg.operatorId).catch(report);
    }
    syncAudio(cfg);
    const scalePct = Math.round((cfg.scale || 0.75) * 100);
    cfgScale.value = scalePct;
    valScale.textContent = `${scalePct}%`;

    const opPct = Math.round((cfg.opacity || 1) * 100);
    cfgOpacity.value = opPct;
    valOpacity.textContent = `${opPct}%`;

    cfgFlipX.checked = Boolean(cfg.flipX);
    if (document.activeElement !== cfgIdleSpecial || previous?.activePetId !== cfg.activePetId) {
      cfgIdleSpecial.value = cfg.idleSpecialSeconds ?? 30;
    }
    cfgLockPos.checked = Boolean(cfg.lockPosition);
    cfgOpenSettings.checked = cfg.openSettingsOnStart !== false;
    cfgHideFullscreen.checked = cfg.hideOnFullscreen === true;
    cfgMaximized.checked = cfg.includeMaximized === true;
    showMaximizedOption();
    petShortcut.checked = savedEnabled = cfg.petShortcutEnabled;
    savedKey = cfg.petShortcut;
    if (!recording) shortcutKey.textContent = savedKey;
    renderWalkVisuals(cfg.walk || {}, cfg.scale || 0.75);

    for (const [el, key] of monitorSwitches) el.checked = cfg.monitors?.[key] !== false;

    cfgSound.checked = cfg.soundEnabled !== false;
    cfgDnd.checked = cfg.dndWhenFocused !== false;
    cfgApprovalSpeech.checked = cfg.approvalSpeech !== false;
    const volPct = Math.round((cfg.soundVolume ?? 0.65) * 100);
    cfgVolume.value = volPct;
    valVolume.textContent = `${volPct}%`;

    cfgPomoMin.value = cfg.reminders?.pomodoroMinutes || 25;
    cfgWaterEnabled.checked = Boolean(cfg.reminders?.waterEnabled);
    waterInterval.classList.toggle('hidden', !cfgWaterEnabled.checked);
    cfgWaterMin.value = cfg.reminders?.waterMinutes || 45;

    syncPreferences(cfg.ai);

    const mirror = cfg.assetSource?.mirror || 'jsdelivr';
    cfgMirror.value = mirror;
    cfgCustomMirror.value = cfg.assetSource?.customBaseUrl || '';
    cfgCustomMirror.classList.toggle('hidden', mirror !== 'custom');

    applyPreviewStyle();
  }

  cfgScale.addEventListener('input', async () => {
    valScale.textContent = `${cfgScale.value}%`;
    currentCfg = await window.arkPet.updateConfig({ scale: Number(cfgScale.value) / 100 });
    renderWalkVisuals(currentCfg.walk || {}, currentCfg.scale);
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

  const guideButton = document.getElementById('btn-walk-guide');
  let guideMode = 'off';
  window.arkPet.onGuideState(({ mode, geometry, walk }) => {
    const editing = mode === 'edit';
    if (guideMode !== mode) {
      guideButton.setAttribute('aria-pressed', String(editing));
      guideButton.textContent = editing ? '完成桌面调整' : '在桌面调整范围';
      guideMode = mode;
    }
    cfgWalkHeight.max = geometry.maxGroundOffsetPx;
    renderWalkVisuals(walk, currentCfg?.scale);
  });

  guideButton.addEventListener('click', () => {
    window.arkPet.setGuide(guideMode === 'edit' ? 'off' : 'edit');
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (trackDrag || guideMode !== 'off')) {
      finishTrack();
      window.arkPet.setGuide('off');
    }
  });

  walkPresetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      window.arkPet.updateGuide({
        type: 'preset',
        minXRatio: Number(btn.dataset.min) / 100,
        maxXRatio: Number(btn.dataset.max) / 100,
      }, true);
      flashSaved('巡逻区间已设为 ' + btn.textContent);
    });
  });

  btnWalkSnap.addEventListener('click', async () => {
    await window.arkPet.snapToWalkTrack();
    flashSaved('已归位到水平线与巡逻区间');
  });

  for (const [slider, type] of [[cfgWalkMinX, 'left'], [cfgWalkMaxX, 'right'], [cfgWalkHeight, 'height']]) {
    slider.addEventListener('input', () => {
      const value = Number(slider.value);
      window.arkPet.updateGuide(type === 'height' ? { type, groundOffsetPx: value } : { type, ratio: value / 100 });
    });
    slider.addEventListener('change', () => {
      window.arkPet.updateGuide(null, true);
      flashSaved();
    });
  }

  btnGroundTaskbar.addEventListener('click', () => {
    window.arkPet.updateGuide({ type: 'height', groundOffsetPx: 0 }, true);
    flashSaved('已贴紧任务栏水平线');
  });

  btnGroundCurrent.addEventListener('click', async () => {
    const next = await window.arkPet.useCurrentHeightAsGround();
    if (next) {
      currentCfg = next;
      renderWalkVisuals(currentCfg.walk, currentCfg.scale);
      flashSaved(`已将当前高度设为水平线 (+${currentCfg.walk.groundOffsetPx} px)`);
    }
  });

  cfgWalkSpeed.addEventListener('input', async () => {
    const speedMultiplier = Number(cfgWalkSpeed.value) / 100;
    currentCfg = await window.arkPet.updateConfig({ walk: { speedMultiplier } });
    renderWalkVisuals(currentCfg.walk, currentCfg.scale);
    flashSaved();
  });

  btnSpeedReset.addEventListener('click', async () => {
    currentCfg = await window.arkPet.updateConfig({ walk: { speedMultiplier: 1.0 } });
    renderWalkVisuals(currentCfg.walk, currentCfg.scale);
    flashSaved('已恢复推荐自然步速 (1.0×)');
  });

  cfgWalkEnabled.addEventListener('change', async () => {
    currentCfg = await window.arkPet.updateConfig({
      randomWalk: cfgWalkEnabled.checked,
      walk: { enabled: cfgWalkEnabled.checked },
    });
    flashSaved();
  });

  cfgWalkWorking.addEventListener('change', async () => {
    currentCfg = await window.arkPet.updateConfig({ walk: { walkWhileWorking: cfgWalkWorking.checked } });
    flashSaved();
  });

  cfgWalkSnap.addEventListener('change', async () => {
    currentCfg = await window.arkPet.updateConfig({ walk: { snapToGround: cfgWalkSnap.checked } });
    flashSaved();
  });

  cfgIdleSpecial.addEventListener('change', async () => {
    const seconds = cfgIdleSpecial.valueAsNumber;
    if (!Number.isInteger(seconds) || !cfgIdleSpecial.validity.valid) {
      cfgIdleSpecial.value = currentCfg.idleSpecialSeconds ?? 30;
      flashSaved('请输入 1 到 3600 之间的整数秒数');
      return;
    }
    try {
      await window.arkPet.updatePet(currentCfg.activePetId, { idleSpecialSeconds: seconds });
      flashSaved();
    } catch (err) {
      cfgIdleSpecial.value = currentCfg.idleSpecialSeconds ?? 30;
      report(err);
    }
  });

  cfgLockPos.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ lockPosition: cfgLockPos.checked });
    flashSaved();
  });

  cfgOpenSettings.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ openSettingsOnStart: cfgOpenSettings.checked });
    flashSaved();
  });
  async function saveShortcut(enabled, key) {
    recording = false;
    petShortcut.disabled = shortcutKey.disabled = true;
    try {
      const cfg = await window.arkPet.updateConfig({ petShortcutEnabled: enabled, petShortcut: key });
      savedEnabled = cfg.petShortcutEnabled;
      savedKey = cfg.petShortcut;
      shortcutStatus.textContent = enabled ? '已启用，再按一次恢复原先显示的干员。' : '已保存按键，打开开关后生效。';
    } catch (error) {
      shortcutStatus.textContent = error.message.includes('热键不可用')
        ? '按键已被占用或系统不支持，请换一组。原设置已保留。' : '保存失败，请重试。';
    } finally {
      petShortcut.checked = savedEnabled;
      shortcutKey.textContent = savedKey;
      petShortcut.disabled = shortcutKey.disabled = false;
    }
  }
  petShortcut.addEventListener('change', () => saveShortcut(petShortcut.checked, savedKey));
  shortcutKey.addEventListener('click', () => {
    shortcutKey.focus();
    if (!recording) shortcutHint = shortcutStatus.textContent;
    recording = true;
    shortcutKey.textContent = '请按键…';
    shortcutStatus.textContent = '按组合键或 F1–F24，Esc 取消。';
  });
  shortcutKey.addEventListener('blur', () => {
    if (!recording) return;
    recording = false;
    shortcutKey.textContent = savedKey;
    shortcutStatus.textContent = shortcutHint;
  });
  shortcutKey.addEventListener('keydown', event => {
    if (!recording || event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') return shortcutKey.blur();
    if (event.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    const key = event.code.replace(/^(Key|Digit|Arrow)/, '');
    const mods = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
    if (!/^F(?:[1-9]|1[0-9]|2[0-4])$/.test(key) && (!event.ctrlKey && !event.altKey && !event.metaKey ||
        !/^(?:[A-Z0-9]|Space|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Left|Right|Up|Down)$/.test(key))) {
      shortcutStatus.textContent = '请用 Ctrl、Alt 或系统键搭配字母、数字或方向键，也可单独使用功能键。';
      return;
    }
    saveShortcut(savedEnabled, [...mods, key].join('+'));
  });
  cfgMaximized.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ includeMaximized: cfgMaximized.checked });
  });
  cfgHideFullscreen.addEventListener('change', async () => {
    showMaximizedOption();
    await window.arkPet.updateConfig({ hideOnFullscreen: cfgHideFullscreen.checked });
    flashSaved();
  });

  const startupRow = document.getElementById('login-startup-row');
  const startupInput = document.getElementById('cfg-login-startup');
  const startupStatus = document.getElementById('login-startup-status');
  const startupHint = startupStatus.textContent;
  let startupBusy = false;
  async function syncStartup(requested) {
    if (startupBusy || !window.arkPet.getLoginStartup) return;
    startupBusy = true;
    startupInput.disabled = true;
    try {
      const enabled = requested === undefined ? await window.arkPet.getLoginStartup()
        : await window.arkPet.setLoginStartup(requested);
      if (enabled === null) return;
      startupRow.classList.remove('hidden');
      startupInput.checked = enabled;
      startupStatus.textContent = startupHint;
      if (requested !== undefined) {
        if (requested === enabled) flashSaved();
        else startupStatus.textContent = '设置未生效，请检查系统登录项权限';
      }
    } catch {
      if (requested !== undefined) {
        startupInput.checked = !requested;
        startupStatus.textContent = '无法更改启动项，请检查系统权限';
      }
    } finally {
      startupInput.disabled = false;
      startupBusy = false;
    }
  }
  startupInput.addEventListener('change', () => syncStartup(startupInput.checked));
  window.addEventListener('focus', () => syncStartup());
  syncStartup();

  monitorSwitches.forEach(([el, key]) => {
    el.addEventListener('change', async () => {
      await window.arkPet.updateConfig({ monitors: { [key]: el.checked } });
      flashSaved();
    });
  });

  document.querySelectorAll('.test-btn').forEach((btn) => {
    const tool = btn.dataset.tool;
    const preview = document.createElement('button');
    preview.type = 'button';
    preview.className = 'btn-ghost';
    preview.textContent = '测试审批';
    preview.addEventListener('click', () => {
      audioPreview.cancelAlert();
      audioPreview.cancelClick();
      window.arkPet.testAlert(tool, true);
      flashSaved('已发送审批测试提醒');
    });
    btn.before(preview);
    if (['codex', 'claude', 'mimo'].includes(tool)) {
      const row = document.createElement('div');
      row.className = 'audio-row hook-settings';
      const action = document.createElement('button');
      action.className = 'btn-ghost btn-sm';
      action.type = 'button';
      const note = document.createElement('span');
      note.setAttribute('role', 'status');
      row.append(action, note);
      btn.closest('.monitor-card').append(row);
      let installed = false;
      async function refresh(enable) {
        action.disabled = true;
        const result = await window.arkPet.approvalHook(tool, enable).catch(() => null);
        if (result && !result.error) installed = result.enabled;
        action.textContent = installed ? '移除审批 Hook' : '安装审批 Hook';
        note.textContent = !result ? '无法读取 Hook 状态' : result.error || (!installed
          ? (tool === 'mimo' ? '可选，仅记录本机审批标记。' : '可选，需 Node.js。只发送本地提醒，不代替你审批。')
          : tool === 'codex' ? '已写入配置。请在 Codex 设置的 Hooks 或 /hooks 中审核并信任。'
            : tool === 'mimo' ? '已安装。请重新启动 MiMo Code。' : '已写入配置。请重新启动 Claude Code 会话。');
        action.disabled = false;
      }
      action.addEventListener('click', () => refresh(!installed));
      refresh();
    }
    btn.addEventListener('click', () => {
      audioPreview.cancelAlert();
      audioPreview.cancelClick();
      window.arkPet.testAlert(btn.dataset.tool);
      flashSaved('已发送桌面测试提醒');
    });
  });

  cfgSound.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ soundEnabled: cfgSound.checked });
    flashSaved();
  });

  cfgApprovalSpeech.addEventListener('change', async () => {
    await window.arkPet.updateConfig({ approvalSpeech: cfgApprovalSpeech.checked });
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

  const dialog = document.getElementById('ai-dialog');
  const aiForm = document.getElementById('ai-form');
  const openModel = document.getElementById('ai-open');
  const reveal = document.getElementById('ai-reveal');
  const presets = aiForm.querySelectorAll('.preset-btn');
  const summary = document.getElementById('ai-summary');
  const detail = document.getElementById('ai-detail');
  const dirty = document.getElementById('ai-dirty');
  const testSaved = document.getElementById('ai-test-saved');
  const testDraft = document.getElementById('ai-test-draft');
  const savedFeedback = document.getElementById('ai-saved-feedback');
  const draftFeedback = document.getElementById('ai-feedback');
  let savedConnection = {};
  let keyOrigin = '';
  let pendingMemory = false;

  function credentials({ apiBase = '', apiKey = '', model = '' }) {
    return { apiBase: apiBase.trim(), apiKey: apiKey.trim(), model: model.trim() };
  }

  function readDraft() {
    return credentials({ apiBase: aiBase.value, apiKey: aiKey.value, model: aiModel.value });
  }

  function sameConnection(a, b) {
    return a.apiBase === b.apiBase && a.apiKey === b.apiKey && a.model === b.model;
  }

  function endpoint(base) {
    if (!URL.canParse(base)) return null;
    const url = new URL(base);
    return ['https:', 'http:'].includes(url.protocol) ? url : null;
  }

  function providerName(base) {
    const url = endpoint(base);
    if (!url) return '自定义接口';
    return ({
      'api.deepseek.com': 'DeepSeek',
      'generativelanguage.googleapis.com': 'Gemini',
      'dashscope.aliyuncs.com': '通义千问',
      'api.openai.com': 'OpenAI',
      '127.0.0.1:11434': '本地 Ollama',
      'localhost:11434': '本地 Ollama',
    })[url.host] || url.host;
  }

  function feedback(el, text = '', state = '') {
    el.textContent = text;
    el.dataset.state = state;
  }

  function syncConnection(ai) {
    const next = credentials(ai);
    if (sameConnection(next, savedConnection)) return;
    savedConnection = next;
    openModel.disabled = false;
    testSaved.disabled = false;
    const { apiBase, apiKey, model } = next;
    const ready = Boolean(apiBase && apiKey);
    summary.classList.toggle('configured', ready);
    summary.textContent = ready ? [providerName(apiBase), model].filter(Boolean).join(' · ') : '尚未配置对话模型';
    detail.textContent = ready ? 'API Key 已配置' : '点击配置后即可与桌面干员聊天';
    testSaved.hidden = !ready;
    openModel.textContent = ready ? '修改模型配置' : '配置模型';
    openModel.className = ready ? 'btn-ghost' : 'btn-primary';
    feedback(savedFeedback);
  }

  const advanced = document.getElementById('advanced');
  const preferences = {
    'ai-style': 'replyStyle', 'ai-budget': 'loreBudget', 'ai-limit': 'maxReplyTokens',
    'ai-temp': 'temperature', 'ai-stream': 'streaming', 'ai-world': 'worldbookEnabled',
    'ai-local-timeout': 'localTimeoutSeconds',
  };
  const sensors = ['time', 'pomodoro', 'interaction', 'toolActivity'];
  document.getElementById('advanced-open').onclick = () => advanced.showModal();
  document.getElementById('advanced-close').onclick = () => advanced.close();
  advanced.onclick = event => { if (event.target === advanced) advanced.close(); };
  function syncPreferences(ai) {
    for (const [id, key] of Object.entries(preferences)) {
      const el = document.getElementById(id);
      if (el.type === 'checkbox') el.checked = ai[key] !== false;
      else if (document.activeElement !== el) el.value = ai[key] ?? '';
    }
    for (const key of sensors) document.getElementById('ctx-' + key).checked = !!ai.context?.[key];
    aiChatEnabled.checked = ai.chatEnabled !== false;
    aiDoubleClick.checked = ai.doubleClickChat !== false;
    aiShortcutEnabled.checked = ai.shortcutEnabled !== false;
    chatBody.classList.toggle('hidden', !aiChatEnabled.checked);
    chatOptions.classList.toggle('hidden', !aiChatEnabled.checked);
    if (!aiChatEnabled.checked) {
      personaPanel.open = memoryPanel.open = false;
      pendingMemory = pendingLore = false;
    }
    aiPersona.value = ai.persona || 'arknights';
    if (document.activeElement !== aiNickname) aiNickname.value = ai.userNickname || '博士';
    const length = noteLength(ai.companionNote || '');
    noteOpen.textContent = length ? '编辑设定' : '添加设定';
    noteStatus.textContent = length ? '已设置 · ' + length.toLocaleString('zh-CN') + ' 字' : '未设置';
    aiMemoryScope.value = ai.memoryScope || 'hybrid';
    loreEnabled.checked = ai.loreEnabled !== false;
    aiAutoMemory.checked = ai.autoMemory !== false;
    const style = { concise: '简洁', natural: '自然', detailed: '详尽' }[ai.replyStyle];
    const scope = { hybrid: '共享博士资料', 'per-operator': '干员独立', global: '全局共享' }[ai.memoryScope];
    document.getElementById('persona-note').textContent =
      [ai.persona === 'concise' ? '专业助手' : '干员口吻', style].join(' · ');
    document.getElementById('memory-note').textContent =
      [scope, aiAutoMemory.checked ? '自动提炼' : '手动整理'].join(' · ');
    syncConnection(ai);
  }

  // Partial patches keep live preferences independent of the modal draft.
  function savePreference(control, key, value) {
    control.addEventListener('change', async () => {
      try {
        const saved = await window.arkPet.updateConfig({ ai: { [key]: value() } });
        syncPreferences(saved.ai);
        flashSaved();
      } catch {
        syncPreferences(currentCfg.ai);
        flashSaved('设置保存失败，请重试');
      }
    });
  }
  for (const [id, key] of Object.entries(preferences)) {
    const el = document.getElementById(id);
    savePreference(el, key, () => {
      if (el.type === 'checkbox') return el.checked;
      if (el.type !== 'number') return el.value;
      if (key === 'localTimeoutSeconds') {
        el.value = el.value === '' ? 600 : Math.min(+el.max, Math.max(+el.min, Math.round(el.valueAsNumber)));
        return el.valueAsNumber;
      }
      const value = el.value === '' ? (key === 'temperature' ? 0.7 : null)
        : Math.min(+el.max, Math.max(+el.min, el.valueAsNumber));
      el.value = value ?? '';
      return value;
    });
  }
  for (const key of sensors) {
    const el = document.getElementById('ctx-' + key);
    savePreference(el, 'context', () => ({ [key]: el.checked }));
  }
  savePreference(aiChatEnabled, 'chatEnabled', () => aiChatEnabled.checked);
  savePreference(aiDoubleClick, 'doubleClickChat', () => aiDoubleClick.checked);
  savePreference(aiShortcutEnabled, 'shortcutEnabled', () => aiShortcutEnabled.checked);
  savePreference(aiPersona, 'persona', () => aiPersona.value);
  savePreference(aiNickname, 'userNickname', () => aiNickname.value.trim() || '博士');
  noteOpen.addEventListener('click', async () => {
    try {
      await window.arkPet.openCompanionNote(currentCfg.activePetId);
    } catch {
      flashSaved('无法打开对话设定，请确认当前桌宠后重试');
    }
  });
  savePreference(aiMemoryScope, 'memoryScope', () => aiMemoryScope.value);
  savePreference(aiAutoMemory, 'autoMemory', () => aiAutoMemory.checked);

  savePreference(loreEnabled, 'loreEnabled', () => loreEnabled.checked);

  const loreDialog = document.getElementById('lore-dialog');
  const loreOpen = document.getElementById('lore-open');
  const loreSync = document.getElementById('lore-sync');
  const loreSave = document.getElementById('lore-save');
  const loreNote = document.getElementById('lore-note');
  const loreError = document.getElementById('lore-error');
  const loreFeedback = document.getElementById('lore-feedback');
  let currentLore;

  function renderRecord() {
    document.getElementById('lore-title').textContent = currentLore.name + ' · 干员档案';
    document.getElementById('lore-basic').textContent = currentLore.basicInfo || '暂无基础信息';
    document.getElementById('lore-resume').textContent = currentLore.resume || '暂无履历';
    document.getElementById('lore-clinical').textContent = currentLore.clinicalAnalysis || '暂无临床记录';
    const stories = document.getElementById('lore-story');
    stories.replaceChildren();
    for (const chapter of [...currentLore.stories, ...currentLore.promotionRecords]) {
      const heading = document.createElement('h3');
      heading.textContent = chapter.title;
      const body = document.createElement('p');
      body.textContent = chapter.text;
      stories.append(heading, body);
    }
    const lines = document.getElementById('lore-lines');
    lines.replaceChildren();
    for (const { title, category, text } of currentLore.voiceLines) {
      const quote = document.createElement('blockquote');
      const label = document.createElement('strong');
      label.textContent = category + ' · ' + title;
      quote.append(label, '\n', text);
      lines.append(quote);
    }
    if (!lines.childElementCount) lines.textContent = '暂无台词';
  }

  let pendingLore = false;
  function showLore() {
    if (advanced.open) advanced.close();
    selectTab('assistant');
    if (!aiChatEnabled.checked) return;
    personaPanel.open = true;
    if (!currentLore) { pendingLore = true; return; }
    pendingLore = false;
    loreOpen.scrollIntoView({ block: 'center' });
    if (!loreDialog.open) loreOpen.click();
  }
  window.arkPet.onShowLore(async () => {
    if (!await syncFurniture.close()) return;
    await chatGuide.close();
    showLore();
  });
  let loreUpdatedAt;
  function updateLore({ schemaVersion, synced, syncing, operatorCount, currentOperator, updatedAt }) {
    const refreshed = updatedAt && loreUpdatedAt !== undefined && updatedAt !== loreUpdatedAt;
    loreUpdatedAt = updatedAt;
    if (refreshed && currentCfg && !deploying) loadPreviewOperator(currentCfg.operatorId).catch(report);
    if (loreDialog.open && currentLore.charId !== currentOperator.charId) loreDialog.close();
    currentLore = currentOperator;
    const summary = document.getElementById('lore-summary');
    summary.classList.toggle('configured', synced);
    summary.textContent = syncing ? '正在同步档案…' : synced ? '已同步 ' + operatorCount + (schemaVersion === 1 ? ' 份精简档案' : ' 份完整档案') : '尚未同步官方干员档案';
    const detail = schemaVersion === 1 ? '更新可获取完整故事与最多 15 条台词' : currentLore.hasLore ? '已载入档案与 ' + currentLore.voiceLines.length + ' 条原版台词'
      : !currentLore.charId ? '该单位仅使用世界观' : synced ? '暂无对应档案' : '可先添加专属设定';
    document.getElementById('lore-detail').textContent = currentLore.name + ' · ' + detail;
    loreSync.textContent = syncing ? '同步中…' : synced ? '更新档案' : '同步档案库';
    loreSync.disabled = syncing;
    loreOpen.disabled = !currentLore.charId;
    if (syncing || synced) loreError.textContent = '';
    if (loreDialog.open) renderRecord();
    if (pendingLore) showLore();
  }

  window.arkPet.onLoreUpdated(updateLore);
  window.arkPet.getLoreStatus().then(updateLore).catch(() => {
    loreError.textContent = '无法读取档案，请重试同步。';
    loreSync.disabled = false;
  });
  loreSync.addEventListener('click', async () => {
    loreSync.disabled = true;
    loreError.textContent = '';
    try {
      const result = await window.arkPet.syncLore();
      if (!result.ok) loreError.textContent = result.error;
    } catch {
      loreError.textContent = '档案同步失败，请稍后重试。';
    } finally {
      loreSync.disabled = false;
    }
  });
  loreOpen.addEventListener('click', () => {
    renderRecord();
    loreNote.value = currentLore.customNote;
    loreFeedback.textContent = '';
    loreDialog.showModal();
    loreDialog.querySelector('.lore-record').scrollTop = 0;
    loreOpen.setAttribute('aria-expanded', 'true');
  });
  document.getElementById('lore-close').addEventListener('click', () => loreDialog.close());
  loreDialog.addEventListener('click', event => {
    if (event.target === loreDialog) loreDialog.close();
  });
  loreDialog.addEventListener('close', () => {
    loreOpen.setAttribute('aria-expanded', 'false');
    if (pendingMemory) {
      pendingMemory = false;
      showMemory();
    } else {
      loreOpen.focus({ preventScroll: true });
    }
  });
  loreSave.addEventListener('click', async () => {
    const id = currentLore.charId;
    loreSave.disabled = true;
    try {
      await window.arkPet.setLoreNote(id, loreNote.value);
      if (currentLore.charId === id) loreDialog.close();
      flashSaved();
    } catch {
      loreFeedback.textContent = '补充保存失败，请检查当前干员或磁盘空间。';
    } finally {
      loreSave.disabled = false;
    }
  });

  function updateDraft() {
    const draft = readDraft();
    const base = draft.apiBase.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    for (const btn of presets) {
      const active = btn.dataset.base === base && btn.dataset.model === draft.model;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    dirty.textContent = sameConnection(draft, savedConnection) ? ''
      : !draft.apiKey && savedConnection.apiKey ? '保存后将清除已存密钥' : '有未保存的修改';
    feedback(draftFeedback);
  }

  function setKeyVisible(visible) {
    aiKey.type = visible ? 'text' : 'password';
    reveal.setAttribute('aria-pressed', String(visible));
    reveal.setAttribute('aria-label', visible ? '隐藏 API Key' : '显示 API Key');
  }

  reveal.addEventListener('click', () => setKeyVisible(aiKey.type === 'password'));
  aiKey.addEventListener('input', () => { keyOrigin = endpoint(aiBase.value)?.origin; });
  aiForm.addEventListener('input', updateDraft);
  presets.forEach(btn => btn.addEventListener('click', () => {
    aiBase.value = btn.dataset.base;
    aiModel.value = btn.dataset.model;
    const switched = aiKey.value && keyOrigin !== endpoint(aiBase.value).origin;
    if (switched) {
      aiKey.value = '';
      setKeyVisible(false);
    }
    updateDraft();
    if (switched) feedback(draftFeedback, '已切换服务商，请填写对应的 API Key。');
  }));

  openModel.addEventListener('click', () => {
    aiBase.value = savedConnection.apiBase;
    aiModel.value = savedConnection.model;
    aiKey.value = savedConnection.apiKey;
    keyOrigin = endpoint(aiBase.value)?.origin;
    setKeyVisible(false);
    updateDraft();
    openModel.setAttribute('aria-expanded', 'true');
    dialog.showModal();
    aiBase.focus();
  });
  for (const id of ['ai-close', 'ai-cancel']) {
    document.getElementById(id).addEventListener('click', () => dialog.close());
  }
  dialog.addEventListener('cancel', event => {
    if (aiForm.inert) event.preventDefault();
  });
  dialog.addEventListener('click', event => {
    if (!aiForm.inert && event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    aiKey.value = '';
    setKeyVisible(false);
    openModel.setAttribute('aria-expanded', 'false');
    if (pendingMemory) {
      pendingMemory = false;
      showMemory();
    } else {
      openModel.focus();
    }
  });

  function validDraft(draft, testing) {
    let error;
    const url = endpoint(draft.apiBase);
    if (!url && (testing || draft.apiBase || draft.apiKey)) {
      error = [aiBase, '请输入有效的 HTTP 或 HTTPS 接口地址。'];
    } else if (!draft.model && draft.apiKey && url?.hostname !== 'api.deepseek.com') {
      error = [aiModel, '请填写模型名称。'];
    } else if (testing && !draft.apiKey) {
      error = [aiKey, '请填写 API Key。'];
    } else if (draft.apiKey && keyOrigin && keyOrigin !== url?.origin) {
      error = [aiKey, '接口来源已更改，请重新输入对应的 API Key。'];
    }
    if (!error) return true;
    feedback(draftFeedback, error[1], 'error');
    error[0].focus();
    return false;
  }

  function bindProbe(button, output, useDraft) {
    let revision = 0;
    const invalidate = () => {
      revision++;
      button.disabled = false;
    };
    if (useDraft) {
      dialog.addEventListener('close', invalidate);
      aiForm.addEventListener('input', invalidate);
      presets.forEach(btn => btn.addEventListener('click', invalidate));
    }
    button.addEventListener('click', async () => {
      const connection = useDraft ? readDraft() : savedConnection;
      if (useDraft && !validDraft(connection, true)) return;
      const id = ++revision;
      button.disabled = true;
      feedback(output, '正在测试连接…');
      const result = await window.arkPet.testAiConnection(connection)
        .catch(() => ({ ok: false, error: '测试失败，请重试。' }));
      if (id !== revision) return;
      button.disabled = false;
      if (!useDraft && connection !== savedConnection) return;
      if (result.ok) feedback(output, '连接成功 · ' + result.latencyMs + ' ms', 'success');
      else feedback(output, result.error, 'error');
    });
  }
  bindProbe(testSaved, savedFeedback, false);
  bindProbe(testDraft, draftFeedback, true);

  aiForm.addEventListener('submit', async event => {
    event.preventDefault();
    const draft = readDraft();
    if (btnSaveAi.disabled || !validDraft(draft, false)) return;
    btnSaveAi.disabled = true;
    aiForm.inert = true;
    try {
      const saved = await window.arkPet.updateConfig({ ai: { ...draft, enabled: Boolean(draft.apiKey) } });
      syncConnection(saved.ai);
      dialog.close();
      flashSaved('模型配置已保存');
    } catch {
      feedback(draftFeedback, '模型配置保存失败，请重试。', 'error');
    } finally {
      aiForm.inert = false;
      btnSaveAi.disabled = false;
    }
  });

  const memoryInput = document.getElementById('memory-input');
  const memoryList = document.getElementById('memory-list');
  const memorySummary = document.getElementById('memory-summary');
  const memoryDigest = document.getElementById('memory-digest');
  const memoryToast = document.getElementById('memory-toast');
  let activeThread = null;
  let toastTimer;
  let confirmation;

  function notifyMemory(text) {
    clearTimeout(toastTimer);
    memoryToast.textContent = text;
    toastTimer = setTimeout(() => { memoryToast.textContent = ''; }, 3600);
  }

  function memoryError(err) {
    notifyMemory(String(err.message || err).replace(/^Error invoking remote method .*?: Error: /, ''));
  }

  function cancelConfirmation() {
    if (!confirmation) return;
    const { button, label, timer } = confirmation;
    clearTimeout(timer);
    button.classList.remove('confirming');
    button.textContent = label;
    confirmation = null;
  }

  let doctor = false, snapshotMemory;
  const doctorTab = document.getElementById('doctor-tab');
  const operatorTab = document.getElementById('operator-tab');
  for (const tab of [doctorTab, operatorTab]) tab.onclick = () => {
    if (!snapshotMemory) return;
    doctor = tab === doctorTab;
    renderMemory(snapshotMemory);
  };
  function renderMemory(snapshot) {
    snapshotMemory = snapshot;
    const { operatorName, stats, rollingSummary, memoryScope, conversationId } = snapshot;
    const hybrid = memoryScope === 'hybrid';
    document.getElementById('fact-tabs').hidden = !hybrid;
    doctor = doctor && hybrid;
    doctorTab.setAttribute('aria-pressed', String(doctor));
    operatorTab.setAttribute('aria-pressed', String(!doctor));
    operatorTab.textContent = operatorName + '的记忆';
    const facts = doctor ? snapshot.doctorFacts : snapshot.facts;
    const threadKey = [snapshot.threadKey, conversationId, doctor].join(':');
    if (activeThread !== threadKey) {
      cancelConfirmation();
      memoryInput.value = '';
      memoryToast.textContent = '';
      activeThread = threadKey;
    }
    document.getElementById('memory-thread').textContent = doctor ? '博士通用资料' : snapshot.threadKey === 'global' ? '全局共享' : operatorName;
    document.getElementById('memory-count').textContent = doctor ? '跨干员共享' : `当前会话 ${stats.messageCount} 条`;
    document.getElementById('fact-count').textContent = `长期记忆 ${facts.length} / 100 条`;
    for (const id of ['memory-reset', 'memory-clear', 'memory-digest']) document.getElementById(id).hidden = doctor;
    memorySummary.hidden = doctor;
    memorySummary.previousElementSibling.hidden = doctor;
    memorySummary.textContent = rollingSummary || '聊满一定轮数后，会自动沉淀近期对话摘要';
    memorySummary.classList.toggle('muted', !rollingSummary);

    const template = document.getElementById('memory-item');
    const rows = facts.map((fact) => {
      const row = template.content.firstElementChild.cloneNode(true);
      const source = row.querySelector('.memory-source');
      source.textContent = fact.source === 'manual' ? '手动' : '自动';
      source.classList.toggle('auto', fact.source !== 'manual');
      row.querySelector('.memory-text').textContent = fact.text;
      const button = row.querySelector('button');
      button.dataset.factId = fact.id;
      button.setAttribute('aria-label', '删除记忆：' + fact.text);
      button.addEventListener('click', () => window.arkPet.deleteMemoryFact(fact.id, doctor).catch(memoryError));
      return row;
    });
    if (memoryList.children.length !== rows.length ||
        rows.some((row, index) => !row.isEqualNode(memoryList.children[index]))) {
      memoryList.replaceChildren(...rows);
    }
  }

  document.getElementById('memory-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = memoryInput.value.trim();
    if (!text) return notifyMemory('请输入记忆内容。');
    try {
      await window.arkPet.addMemoryFact(text, 'note', doctor);
      memoryInput.value = '';
      memoryInput.focus();
      memoryList.scrollTop = memoryList.scrollHeight;
      notifyMemory('已保存手动记忆。');
    } catch (err) {
      memoryError(err);
    }
  });

  memoryDigest.addEventListener('click', async () => {
    const key = activeThread;
    memoryDigest.disabled = true;
    memoryDigest.textContent = '正在整理…';
    try {
      const result = await window.arkPet.consolidateMemoryNow();
      if (key === activeThread) notifyMemory(result.message);
    } catch (err) {
      memoryError(err);
    } finally {
      memoryDigest.disabled = false;
      memoryDigest.textContent = '立即整理记忆';
    }
  });

  function bindClear(id, keepFacts) {
    const button = document.getElementById(id);
    button.addEventListener('click', async () => {
      const confirmed = confirmation?.button === button;
      cancelConfirmation();
      if (!confirmed) {
        confirmation = { button, label: button.textContent, timer: setTimeout(cancelConfirmation, 4000) };
        button.textContent = keepFacts ? '确认清空对话？' : '确认重置当前？';
        button.classList.add('confirming');
        return;
      }
      try {
        await window.arkPet.clearMemory({ keepFacts });
        notifyMemory(keepFacts ? '聊天已清空，摘要与记忆已保留。' : '已重置当前会话与长期记忆，其他会话已保留。');
      } catch (err) {
        memoryError(err);
      }
    });
  }

  bindClear('memory-clear', true);
  bindClear('memory-reset', false);
  const memoryOpenFile = document.getElementById('memory-open-file');
  if (memoryOpenFile) {
    memoryOpenFile.addEventListener('click', () => {
      window.arkPet.openMemoryFile().catch(memoryError);
    });
  }
  window.addEventListener('blur', cancelConfirmation);
  function showMemory() {
    if (advanced.open) advanced.close();
    if (loreDialog.open || dialog.open) {
      // Preserve the modal draft if the pet requests a memory jump mid-edit.
      pendingMemory = true;
      return;
    }
    selectTab('assistant');
    if (!aiChatEnabled.checked) {
      aiChatEnabled.focus();
      return;
    }
    memoryPanel.open = true;
    document.getElementById('memory-title').focus({ preventScroll: true });
    memoryPanel.scrollIntoView({ block: 'start' });
  }

  window.arkPet.onShowMemory(async () => {
    if (!await syncFurniture.close()) return;
    await chatGuide.close();
    showMemory();
  });
  window.arkPet.onMemoryUpdated(renderMemory);
  window.arkPet.getMemory().then((snapshot) => {
    if (!activeThread) renderMemory(snapshot);
  }).catch(memoryError);

  const chatHelp = document.getElementById('chat-help');
  const chatGuide = window.createChatGuide({
    dialog: document.getElementById('chat-guide'), trigger: chatHelp,
    reducedMotion: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    markSeen: () => window.arkPet.updateConfig({ chatGuideSeen: true })
      .catch(() => flashSaved('无法保存指南阅读状态')),
  });
  chatHelp.addEventListener('click', async () => chatGuide.show(currentCfg || await initialConfig, true));

  async function showAiSetup() {
    if (!await syncFurniture.close()) return;
    await chatGuide.close();
    if (advanced.open) advanced.close();
    if (loreDialog.open) loreDialog.close();
    selectTab('assistant');
    if (currentCfg && currentCfg.ai?.chatEnabled === false) {
      const updated = await window.arkPet.updateConfig({ ai: { chatEnabled: true } });
      syncForm(updated);
    }
    if (!dialog.open && !openModel.disabled) {
      openModel.click();
    }
  }

  document.getElementById('chat-guide-config').addEventListener('click', showAiSetup);
  document.getElementById('chat-guide-disable').addEventListener('click', async () => {
    await chatGuide.close();
    syncForm(await window.arkPet.updateConfig({ ai: { chatEnabled: false } }));
    flashSaved('已关闭 AI 对话入口');
  });

  setupDailySettings(syncFurniture.close);
  window.arkPet.onShowAiSetup(showAiSetup);
  window.arkPet.onConfigChanged(syncForm);
  window.arkPet.onPomodoroTick((st) => updatePomoUI(st));

  (async () => {
    const cfg = await initialConfig;
    if (cfg.shortcutUnavailable) {
      shortcutStatus.textContent = '开关已开启，但本次启动未能注册热键。请换一组按键，或关闭后再开启。';
    }
    syncForm(cfg);
    document.querySelector('.shell').inert = false;
    if (location.hash === '#furniture') await showFurniture();
    else if (cfg.furnitureDefaults && window.arkPet.furniture) syncFurniture.refresh();
    if (location.hash === '#memory') showMemory();
    if (location.hash === '#lore') showLore();
    await refreshCatalogMeta();
    await renderOperators('');
    updatePomoUI(await window.arkPet.getPomodoroState());
    if (location.hash === '#ai-setup') {
      await showAiSetup();
    }
  })();
})();
