const { petConfig } = require('./powerPolicy');
const { createPetSurface } = require('./petSurface');
const { WalkController, computeTrackBounds } = require('./walkController');
const { createWalkGuide } = require('./walkGuide');
const { FurnitureCoordinator } = require('./furnitureCoordinator');
const PET_WIN_W = 360;
const PET_WIN_H = 420;

const MAX_PETS = require('../petLimit');

class PetInstance {
  constructor(id, deps) {
    const instance = this;
    const { screen, configStore, context, settings, updatePet } = deps;
    const getConfig = () => configStore.getAll(id);
    const isActive = () => configStore.data.activePetId === id;
    const surface = deps.surface || createPetSurface(deps);
    let latestWalkState;
    let layer, petMouse, walkController, walkGuide, petBody;
    let resting = false;
    function updateTaskbarOverlap() {
      if (process.platform !== 'win32' || !layer) return;
      const area = getPetBandWorkArea();
      layer.setTaskbarOverlap(Boolean(resting && petBody && petBandY + petBody[3] > area.y + area.height));
    }
    const visible = getConfig().pets.find(p => p.id === id).visible;
    let petBandWorkArea = null;
    let petActorScreenX = 0;
    let petBandY = 0;
    let petDisplayId = null;
    let dragPosition = null;

    // A macOS full-screen app gets its own Space and hides the Dock/menu bar,
    // but Display.workArea keeps excluding their reserved strips. Only use the
    // whole display on displays whose current Space is full-screen.
    const areaOf = display => ((deps.platform ?? process.platform) === 'darwin' && deps.fullscreen?.(display.id))
      ? display.bounds : display.workArea;

    function getPetBandWorkArea() {
      return petBandWorkArea || areaOf(screen.getPrimaryDisplay());
    }

    function syncPetBandWindow(workArea, bandY) {
      if (!workArea) return;
      const nextY = Math.round(bandY);
      const nextArea = {
        x: Math.round(workArea.x),
        y: Math.round(workArea.y),
        width: Math.round(workArea.width),
        height: Math.round(workArea.height),
      };
      const changed =
        !petBandWorkArea ||
        petBandWorkArea.x !== nextArea.x ||
        petBandWorkArea.width !== nextArea.width ||
        petBandWorkArea.height !== nextArea.height ||
        petBandY !== nextY;
      petBandWorkArea = nextArea;
      petBandY = nextY;
      if (changed && !layer.isDestroyed()) {
        updateTaskbarOverlap();
        layer.setBounds({
          x: nextArea.x,
          y: nextY,
          width: nextArea.width,
          height: PET_WIN_H,
        });
      }
    }

    function buildActorPosPayload({ x, vx = 0, minX, maxX, glideMinX, glideMaxX, moving = false, immediate = false } = {}) {
      const workArea = getPetBandWorkArea();
      const cfg = configStore.data.pets.find(p => p.id === id);
      const track = (Number.isFinite(minX) && Number.isFinite(maxX))
        ? { minWinX: minX, maxWinX: maxX }
        : computeTrackBounds(workArea, cfg?.walk, PET_WIN_W, PET_WIN_H);
      const screenX = Number.isFinite(x) ? x : petActorScreenX;
      return {
        actorX: screenX - workArea.x,
        vx: Number.isFinite(vx) ? vx : 0,
        minActorX: track.minWinX - workArea.x,
        maxActorX: track.maxWinX - workArea.x,
        glideMinActorX: (Number.isFinite(glideMinX) ? glideMinX : Math.min(track.minWinX, screenX)) - workArea.x,
        glideMaxActorX: (Number.isFinite(glideMaxX) ? glideMaxX : Math.max(track.maxWinX, screenX)) - workArea.x,
        moving: Boolean(moving),
        immediate: Boolean(immediate),
      };
    }

    function sendPetActorPos(payload) {
      if (!layer.isDestroyed()) {
        layer.send('pet:actor-pos', buildActorPosPayload(payload));
      }
    }

    function placement(display, cfg, savedX, savedY) {
      const winW = PET_WIN_W;
      const winH = PET_WIN_H;
      const track = computeTrackBounds(display, cfg.walk, winW, winH);
      const defaultX = Math.round(Math.min(track.maxWinX, Math.max(track.minWinX, display.x + display.width - winW - 40)));
      const defaultY = track.groundWinY;

      const patrol = cfg.walk.enabled && !cfg.lockPosition;
      const minX = patrol ? track.minWinX : display.x - winW / 2;
      const maxX = patrol ? track.maxWinX : display.x + display.width - winW / 2;
      const x = Math.round(Math.min(maxX, Math.max(minX, savedX ?? defaultX)));
      const anchorY = Math.round(winH * 0.8);
      const y = cfg.walk.snapToGround && !cfg.lockPosition ? defaultY
        : Math.round(Math.max(display.y - anchorY,
          Math.min(display.y + display.height - anchorY, savedY ?? defaultY)));
      return { x, y };
    }

    function createPetWindow() {
      const cfg = getConfig();
      const display = (typeof cfg.windowX === 'number' && typeof cfg.windowY === 'number')
        ? screen.getDisplayNearestPoint({
            x: Math.round(cfg.windowX + PET_WIN_W / 2),
            y: Math.round(cfg.windowY + PET_WIN_H * 0.8),
          })
        : screen.getPrimaryDisplay();
      petDisplayId = display.id;
      const workArea = areaOf(display);
      // The first probe can precede window creation. Avoid opening even a
      // transient renderer on a display that is already covered.
      if (deps.displayHidden?.(display.id)) surface.setSuspended(true);
      const { x, y } = placement(workArea, cfg, cfg.windowX, cfg.windowY);

      petBandWorkArea = {
        x: Math.round(workArea.x),
        y: Math.round(workArea.y),
        width: Math.round(workArea.width),
        height: Math.round(workArea.height),
      };
      petActorScreenX = x;
      petBandY = Math.round(y);

      layer = surface.attach(id, {
        width: petBandWorkArea.width,
        height: PET_WIN_H,
        x: petBandWorkArea.x,
        y: petBandY,
      }, visible);
      petMouse = layer.mouse;
      layer.on('ready', () => {
        sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
        // Motion can resume before the new page loads. Unchanged states are deduplicated.
        if (latestWalkState) layer.send('walk:state', latestWalkState);
      });

      const resetInput = () => {
        petBody = null;
        resting = false;
        updateTaskbarOverlap();
        walkGuide?.stop();
        cancelDrag();
        // Timers owned by the former page will no longer release these.
        walkController?.setPauseReason('behavior', false);
        walkController?.setPauseReason('interact', false);
        walkController?.setPauseReason('alert', false);
        walkController?.setPauseReason('special', false);
        walkController?.setPauseReason('rest', false);
      };
      layer.on('render-process-gone', resetInput);
      layer.on('did-start-loading', resetInput);
      layer.on('closed', () => {
        walkGuide?.stop();
        petMouse = null;
      });
    }
    function getChatAnchor() {
      const workArea = getPetBandWorkArea();
      const center = petActorScreenX + PET_WIN_W / 2;
      const bottom = petBandY + PET_WIN_H - 24;
      const height = Math.round(260 * getConfig().scale);
      const petRect = petBody ? {
        left: workArea.x + petBody[0], top: petBandY + petBody[1],
        right: workArea.x + petBody[2], bottom: petBandY + petBody[3],
      } : { left: center - height / 2, top: bottom - height, right: center + height / 2, bottom };
      return { workArea, petRect };
    }

    function hit(regions, handles, body, sample) {
      petBody = Array.isArray(body) && body.length === 4 && body.every(Number.isFinite) ? body : null;
      updateTaskbarOverlap();
      petMouse.update(regions, handles, sample);
    }
    function move(dx, dy) {
      if (layer.isDestroyed() || surface.suspended) return;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      // Accumulate unclamped deltas so small movements can cross a monitor seam.
      dragPosition ??= { x: petActorScreenX, y: petBandY };
      dragPosition.x += dx;
      dragPosition.y += dy;
      // Use a point on the visible body, keeping it free to reach either side of a seam.
      const anchorX = PET_WIN_W / 2;
      const anchorY = Math.round(PET_WIN_H * 0.8);
      const display = screen.getDisplayNearestPoint({
        x: Math.round(dragPosition.x + anchorX),
        y: Math.round(dragPosition.y + anchorY),
      });
      const crossed = petDisplayId !== display.id;
      const area = areaOf(display);
      if (area.x !== petBandWorkArea.x || area.y !== petBandWorkArea.y) {
        deps.beforeCrossing?.(id);
      }
      petDisplayId = display.id;
      petActorScreenX = Math.max(area.x - anchorX, Math.min(area.x + area.width - anchorX, dragPosition.x));
      const minY = area.y - anchorY;
      const maxY = area.y + area.height - anchorY;
      syncPetBandWindow(area, Math.max(minY, Math.min(maxY, dragPosition.y)));
      sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
      if (crossed) {
        deps.furniture?.displayChanged(instance);
        deps.afterCrossing?.();
        if (surface.suspended) return;
      }
      deps.furniture?.dragHint(instance);
    }
    function cancelDrag() {
      if (!walkController?.pauseReasons.has('drag')) return;
      deps.furniture?.clearHint(instance);
      petMouse?.setDragging(false);
      if (dragPosition) walkController.releaseFromDrag(true);
      else walkController.setPauseReason('drag', false);
      dragPosition = null;
    }

    function save() {
      deps.furniture?.clearHint(instance);
      petMouse.setDragging(false);
      dragPosition = null;
      if (isActive()) context.record('landed', getConfig().ai.context);
      // A drag can move the band onto a monitor with a different height limit.
      if (isActive() && settings()) walkGuide.publish();
      if (walkController) {
        walkController.releaseFromDrag(true);
        return;
      }
    }
    function pause(reason, active) {
      if (reason === 'rest') {
        resting = Boolean(active);
        updateTaskbarOverlap();
      }
      if (reason === 'interact' && active) {
        if (isActive()) context.record('touch', getConfig().ai.context);
      }
      if (reason === 'drag') {
        if (active) {
          walkGuide?.stop();
          deps.furniture?.release(instance);
        } else deps.furniture?.clearHint(instance);
        petMouse.setDragging(Boolean(active));
        dragPosition = null;
      }
      if (walkController && reason) {
        walkController.setPauseReason(String(reason), Boolean(active));
      }
    }
    const cfg = getConfig();
    createPetWindow();
    walkController = new WalkController({
      winW: PET_WIN_W,
      winH: PET_WIN_H,
      walkCfg: cfg.walk,
      scale: cfg.scale,
      lockPosition: cfg.lockPosition,
      onConversationEnd: () => deps.furniture?.resume(instance),
      getWorkArea: () => getPetBandWorkArea(),
      getWindowPos: () => {
        if (layer.isDestroyed()) return null;
        return { x: petActorScreenX, y: petBandY };
      },
      setWindowBounds: (x, y) => {
        // Horizontal motion is GPU-composited inside the full-width transparent band;
        // only invoke OS setBounds when vertical ground Y actually changes.
        petActorScreenX = x;
        if (Math.round(y) !== petBandY) {
          syncPetBandWindow(getPetBandWorkArea(), y);
        }
      },
      onPositionUpdate: (pos) => {
        petActorScreenX = pos.x;
        if (Math.round(pos.y) !== petBandY) {
          syncPetBandWindow(getPetBandWorkArea(), pos.y);
        }
        sendPetActorPos(pos);
      },
      onLanded: (info) => {
        if (info.impactSpeed >= 180 && isActive()) context.record('landed', getConfig().ai.context);
        layer.send('pet:landed', info);
      },
      onVisualState: (state) => {
        latestWalkState = state;
        layer.send('walk:state', state);
      },
      onPositionPersist: (windowX, windowY) => {
        configStore.updatePet(id, { windowX, windowY });
      },
    });
    walkController.start();
    walkGuide = createWalkGuide({
      controller: walkController,
      mouse: petMouse,
      getArea: getPetBandWorkArea,
      getWalk: () => getConfig().walk,
      persist: walk => updatePet(id, { walk }),
      send: state => {
        layer.send('walk:guide-state', state);
        const win = isActive() && settings();
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('walk:guide-state', state);
        }
      },
    });

    const handleDisplayChange = () => {
      if (layer.isDestroyed()) return;
      walkGuide.stop();
      const display = screen.getDisplayNearestPoint({
        x: Math.round(petActorScreenX + PET_WIN_W / 2),
        y: Math.round(petBandY + PET_WIN_H * 0.8),
      });
      petDisplayId = display.id;
      const nextWorkArea = areaOf(display);
      if (walkController.pauseReasons.has('drag')) {
        // A monitor notification is not a drop. Keep the current drag
        // position in the new work area instead of snapping to the track.
        const anchorX = PET_WIN_W / 2;
        const anchorY = Math.round(PET_WIN_H * 0.8);
        const minX = nextWorkArea.x - anchorX;
        const minY = nextWorkArea.y - anchorY;
        petActorScreenX = Math.max(minX, Math.min(minX + nextWorkArea.width, petActorScreenX));
        const y = Math.max(minY, Math.min(minY + nextWorkArea.height, petBandY));
        if (dragPosition) dragPosition = { x: petActorScreenX, y };
        syncPetBandWindow(nextWorkArea, y);
        sendPetActorPos({ immediate: true });
        return;
      }
      const cfg = getConfig();
      // A detached display invalidates both absolute endpoints of a menu trip.
      const moved = nextWorkArea.x !== petBandWorkArea.x || nextWorkArea.width !== petBandWorkArea.width;
      const anchor = moved ? walkController.trip?.home ?? petActorScreenX : petActorScreenX;
      if (moved) walkController.cancelTripForDisplayChange();
      const { x, y } = placement(nextWorkArea, cfg, anchor, petBandY);
      petActorScreenX = x;
      syncPetBandWindow(nextWorkArea, y);
      if (cfg.lockPosition || !cfg.walk.enabled) {
        walkController.start();
        sendPetActorPos({ x, immediate: true });
      } else {
        walkController.snapToTrack(false);
      }
      walkGuide.publish();
    };

    layer.once('closed', () => walkController.stop());
    layer.on('hide', () => {
      walkController.setPauseReason('hidden', true);
      cancelDrag();
    });
    layer.on('show', () => walkController.setPauseReason('hidden', false));
    Object.assign(this, { id, hit, move, save, pause, getChatAnchor, handleDisplayChange,
      walkController, walkGuide, petMouse, surface, layer,
      position: () => buildActorPosPayload({ immediate: true }),
      coordinates: () => ({ x: petActorScreenX, y: petBandY, area: getPetBandWorkArea() }),
      getDisplayId: () => petDisplayId,
      setVisible: value => layer.setVisible(value),
      destroy() {
        walkController.stop();
        layer.destroy();
      },
    });
    if (!visible || surface.suspended) walkController.setPauseReason('hidden', true);
  }

  get petWindow() { return this.layer.win; }

  send(channel, ...args) {
    this.layer.send(channel, ...args);
  }
}

class PetManager {
  constructor(deps) {
    this.store = deps.configStore;
    this.instances = new Map();
    this.furniture = new FurnitureCoordinator(this, deps.furnitureItems);
    this.screen = deps.screen;
    this.suspended = false;
    this.shortcutHidden = false;
    this.fullscreenHidden = false;
    this.hiddenDisplays = new Set();
    this.fullscreenDisplays = new Set();
    // Windows logout/shutdown can skip app's before-quit event.
    const onSessionEnd = () => this.savePositions();
    this.surface = (deps.grouped ?? deps.screen?.getAllDisplays?.().length === 1)
      ? createPetSurface({ ...deps, onSessionEnd }) : null;
    this.create = deps.create || (id => new PetInstance(id, {
      ...deps, surface: this.surface, suspended: this.shortcutHidden || this.fullscreenHidden,
      onSessionEnd, updatePet: this.updatePet.bind(this),
      furniture: this.furniture,
      fullscreen: displayId => this.fullscreenDisplays.has(displayId),
      displayHidden: displayId => this.hiddenDisplays.has(displayId),
      beforeCrossing: key => this.splitGroup(this.instances.get(key)),
      afterCrossing: () => this.refreshSuspension(),
    }));
    this.activeTools = [];
    this.approvalTools = [];
    this.changed = deps.changed || (() => {});
  }

  get active() { return this.instances.get(this.store.data.activePetId); }
  getByWebContents(wc, id) {
    if (!wc || this.suspended) return undefined;
    if (id !== undefined) {
      const i = this.instances.get(id);
      return i?.petWindow && !i.petWindow.isDestroyed() && i.petWindow.webContents === wc ? i : undefined;
    }
    return [...this.instances.values()].find(i => i.petWindow && !i.petWindow.isDestroyed() && i.petWindow.webContents === wc);
  }

  initFromConfig() {
    for (const { id } of this.store.data.pets) {
      if (this.instances.has(id)) continue;
      const instance = this.create(id);
      this.instances.set(id, instance);
      this.furniture.attach(instance);
      (instance.layer || instance.petWindow.webContents).on(instance.layer ? 'ready' : 'did-finish-load', () => {
        if (this.instances.has(id)) this.sendStatus(this.pet(id), { state: 'idle' });
      });
    }
    if (this.hiddenDisplays.size) this.refreshSuspension();
  }

  setSuspended(hidden, reason = 'fullscreen') {
    if (reason === 'shortcut') this.shortcutHidden = hidden;
    else this.fullscreenHidden = hidden;
    this.refreshSuspension();
  }

  setAutoHide(all, displays) {
    this.fullscreenHidden = all;
    this.hiddenDisplays = new Set(displays);
    this.refreshSuspension();
  }

  refreshSuspension() {
    const all = this.shortcutHidden || this.fullscreenHidden;
    // A group shares one display. Crossing a monitor seam splits the group
    // before the moving pet's new display ID takes effect.
    const targets = new Map();
    for (const pet of this.instances.values()) {
      if (pet.surface) targets.set(pet.surface, all || this.hiddenDisplays.has(pet.getDisplayId()));
    }
    if (this.surface && !targets.has(this.surface)) targets.set(this.surface, all);
    this.suspended = all || (targets.size > 0 && [...targets.values()].every(Boolean));
    if ([...targets].some(([surface, hidden]) => hidden && !surface.suspended)) this.savePositions();
    for (const [surface, hidden] of targets) surface.setSuspended(hidden);
  }

  setFullscreenDisplays(displayIds) {
    const next = new Set(Array.isArray(displayIds) ? displayIds : []);
    const previous = this.fullscreenDisplays;
    if (previous.size === next.size && [...previous].every(id => next.has(id))) return;
    this.fullscreenDisplays = next;
    for (const instance of this.instances.values()) {
      const id = instance.getDisplayId?.();
      if (previous.has(id) === next.has(id)) continue;
      instance.handleDisplayChange();
      this.furniture?.displayChanged(instance);
    }
  }

  savePositions() {
    let changed = false;
    const pets = this.store.data.pets.map(pet => {
      const instance = this.instances.get(pet.id);
      if (!instance || instance.petWindow?.isDestroyed()) return pet;
      const { x, y } = instance.coordinates();
      const windowX = Math.round(instance.walkController?.trip?.home ?? x), windowY = Math.round(y);
      if (windowX === pet.windowX && windowY === pet.windowY) return pet;
      changed = true;
      return { ...pet, windowX, windowY };
    });
    if (!changed) return;
    try {
      this.store.update({ pets });
    } catch (error) {
      console.warn('保存桌宠位置失败', error.message);
    }
  }

  commit(patch, id) {
    if (!id && patch.activePetId && patch.activePetId !== this.store.data.activePetId) this.active.walkGuide.stop();
    const prev = this.store.getAll();
    const next = id ? this.store.updatePet(id, patch) : this.store.update(patch);
    for (const [key, instance] of this.instances) {
      if (next.pets.some(p => p.id === key)) continue;
      this.instances.delete(key);
      instance.destroy();
    }
    this.initFromConfig();
    this.sync(prev, next);
    this.changed(prev, next, {});
    return next;
  }

  notifyReminder(channel, payload) {
    for (const pet of this.store.data.pets) {
      if (pet.visible && pet.reminders.receiveReminders) this.instances.get(pet.id)?.send(channel, payload);
    }
  }

  monitorStatus(event) {
    this.activeTools = Array.isArray(event.activeTools) ? event.activeTools : [];
    this.approvalTools = event.approvalTools || [];
    // A suspended display retains its pets' visibility preference but has
    // no renderer to play audio. Let another subscribed pet speak.
    const speaker = this.store.data.pets.find(pet => pet.visible && pet.monitors.receiveAlerts &&
      this.instances.get(pet.id)?.petWindow);
    for (const pet of this.store.data.pets) this.sendStatus(pet, event, pet === speaker);
  }

  sendStatus(pet, event, speaker = false) {
    const instance = this.instances.get(pet.id);
    if (!instance) return;
    const activeTools = pet.visible && pet.monitors.walkWhileWorking ? this.activeTools : [];
    instance.walkController.setWorking(activeTools.length > 0);
    const state = pet.visible && pet.monitors.receiveAlerts ? event.state : 'idle';
    const approvalTools = pet.visible && (pet.monitors.receiveAlerts || pet.monitors.walkWhileWorking)
      ? this.approvalTools : [];
    instance.send('monitor:status', { ...event, activeTools, approvalTools, speaker, state });
  }

  sync(prev, next, refreshAssets = false) {
    this.furniture.sync(prev, next);
    for (const pet of next.pets) {
      const i = this.instances.get(pet.id);
      const old = prev.pets.find(p => p.id === pet.id);
      if (old?.visible !== pet.visible) i.setVisible(pet.visible);
      if (['walk','scale','randomWalk','lockPosition'].some(k => JSON.stringify(old?.[k]) !== JSON.stringify(pet[k]))) {
        i.walkController.updateConfig(pet);
      }
      if (old?.visible !== pet.visible || old?.monitors.walkWhileWorking !== pet.monitors.walkWhileWorking ||
          old?.monitors.receiveAlerts !== pet.monitors.receiveAlerts) {
        this.sendStatus(pet, { state: 'idle' });
      }
      if (!pet.visible || !pet.reminders.receiveReminders) i.send('reminder:pomodoro-state', { active: false });
      i.send('config:changed', petConfig(this.store, pet.id), refreshAssets || old?.operatorId !== pet.operatorId);
    }
  }

  addPet(initialPatch = {}) {
    const { pets } = this.store.data;
    if (pets.length >= MAX_PETS) throw new Error(`最多可部署 ${MAX_PETS} 只桌宠`);
    this.active.walkGuide.stop();
    const id = 'pet_' + Date.now() + '_' + require('node:crypto').randomUUID();
    const { y, area } = this.active.coordinates();
    const track = computeTrackBounds(area, initialPatch.walk, PET_WIN_W, PET_WIN_H);
    const occupied = [...this.instances.values()].map(i => i.coordinates().x);
    const candidates = [track.minWinX, track.maxWinX];
    for (let pos = track.minWinX; pos < track.maxWinX; pos += 20) candidates.push(pos);
    const distance = pos => Math.min(...occupied.map(other => Math.abs(other - pos)));
    const windowX = candidates.reduce((best, pos) => distance(pos) > distance(best) ? pos : best);
    const pet = { windowX, windowY: y, ...initialPatch, id };
    return this.commit({ pets: [...this.store.data.pets, pet], activePetId: id });
  }

  pet(id) {
    const pet = this.store.data.pets.find(p => p.id === id);
    if (!pet) throw new Error('桌宠不存在');
    return pet;
  }

  duplicatePet(id) {
    const { windowX, windowY, ...pet } = this.pet(id);
    return this.addPet({ ...pet, visible: true });
  }

  removePet(id) {
    this.pet(id);
    if (this.store.data.pets.length === 1) throw new Error('至少保留一只桌宠');
    this.instances.get(id).walkGuide.stop();
    const pets = this.store.data.pets.filter(p => p.id !== id);
    return this.commit({ pets, activePetId: id === this.active.id ? pets[0].id : this.active.id });
  }

  updatePet(id, patch) {
    this.pet(id);
    if (patch.visible === false) this.instances.get(id).walkGuide.stop();
    return this.commit(patch, id);
  }
  setActivePet(id) { this.pet(id); return this.commit({ activePetId: id }); }
  togglePetVisible(id) { return this.updatePet(id, { visible: !this.pet(id).visible }); }
  showAll() {
    this.setSuspended(false, 'shortcut');
    return this.commit({ pets: this.store.data.pets.map(p => ({ ...p, visible: true })) });
  }
  splitGroup(keep) {
    // Keep the native capture on the actor being dragged. Leave existing
    // independent windows alone, even when more than one monitor is added.
    if (!keep) return;
    const peers = [...this.instances.values()].filter(i => i !== keep && i.surface === keep.surface);
    if (!peers.length) return;
    this.surface = null;
    this.savePositions();
    const chat = peers.find(i => i.walkController.pauseReasons.has('chat'));
    for (const peer of peers) {
      this.instances.delete(peer.id);
      peer.destroy();
    }
    this.initFromConfig();
    if (chat) this.instances.get(chat.id)?.walkController.setPauseReason('chat', true);
  }

  handleDisplayChange() {
    if (this.screen?.getAllDisplays?.().length > 1) {
      // Existing groups can keep their live DOM, timers and audio until
      // they actually span displays. Start new pets in independent windows.
      this.surface = null;
      const groups = new Map();
      for (const instance of this.instances.values()) {
        const win = instance.surface;
        if (!groups.has(win)) groups.set(win, []);
        groups.get(win).push(instance);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const monitors = new Set(group.map(instance => {
          const { x, y } = instance.coordinates();
          const area = this.screen.getDisplayNearestPoint({
            x: Math.round(x + PET_WIN_W / 2),
            y: Math.round(y + PET_WIN_H * 0.8),
          }).workArea;
          return area.x + ':' + area.y;
        }));
        if (monitors.size > 1) {
          this.splitGroup(group.find(i => i.walkController.pauseReasons.has('drag')) ||
            group.find(i => i === this.active) || group[0]);
        }
      }
    }
    for (const i of this.instances.values()) i.handleDisplayChange();
    this.refreshSuspension();
    this.furniture.displayChanged();
  }
  destroyAll() {
    for (const i of this.instances.values()) i.destroy();
    this.instances.clear();
  }
}

module.exports = { PetInstance, PetManager, MAX_PETS };
