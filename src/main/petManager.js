const path = require('path');
const { WalkController, computeTrackBounds } = require('./walkController');
const { createWalkGuide } = require('./walkGuide');
const { createPetMouse } = require('./petMouse');
const { createPetBandWindow, showPetWindow } = require('./petWindow');
const PET_WIN_W = 360;
const PET_WIN_H = 420;

const MAX_PETS = 8;

class PetInstance {
  constructor(id, deps) {
    const { BrowserWindow, screen, configStore, context, settings, updatePet } = deps;
    const getConfig = () => configStore.getAll(id);
    const isActive = () => configStore.data.activePetId === id;
    let petWindow, petMouse, walkController, walkGuide, petBody;
    let visible = getConfig().pets.find(p => p.id === id).visible;
    let petBandWorkArea = null;
    let petActorScreenX = 0;
    let petBandY = 0;
    let dragPosition = null;

    function getPetBandWorkArea() {
      return petBandWorkArea || screen.getPrimaryDisplay().workArea;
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
      if (changed && petWindow && !petWindow.isDestroyed()) {
        petWindow.setBounds({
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
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send('pet:actor-pos', buildActorPosPayload(payload));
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
          }).workArea
        : screen.getPrimaryDisplay().workArea;
      const { x, y } = placement(display, cfg, cfg.windowX, cfg.windowY);

      petBandWorkArea = {
        x: Math.round(display.x),
        y: Math.round(display.y),
        width: Math.round(display.width),
        height: Math.round(display.height),
      };
      petActorScreenX = x;
      petBandY = Math.round(y);

      petWindow = createPetBandWindow(BrowserWindow, {
        width: petBandWorkArea.width,
        height: PET_WIN_H,
        x: petBandWorkArea.x,
        y: petBandY,
      }, () => visible);
      petMouse = createPetMouse(petWindow, screen);
      petWindow.webContents.once('did-finish-load', () => {
        sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
      });
      petWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'), { query: { petId: id } });

      petWindow.webContents.on('render-process-gone', () => walkGuide?.stop());
      petWindow.webContents.on('did-start-loading', () => walkGuide?.stop());
      petWindow.on('closed', () => {
        walkGuide?.stop();
        petMouse = null;
        petWindow = null;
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

    function hit(regions, handles, body) {
      petBody = Array.isArray(body) && body.length === 4 && body.every(Number.isFinite) ? body : null;
      petMouse.update(regions, handles);
    }
    function move(dx, dy) {
      if (!petWindow || petWindow.isDestroyed()) return;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      // Accumulate unclamped deltas so small movements can cross a monitor seam.
      dragPosition ??= { x: petActorScreenX, y: petBandY };
      dragPosition.x += dx;
      dragPosition.y += dy;
      // Use a point on the visible body, keeping it free to reach either side of a seam.
      const anchorX = PET_WIN_W / 2;
      const anchorY = Math.round(PET_WIN_H * 0.8);
      const area = screen.getDisplayNearestPoint({
        x: Math.round(dragPosition.x + anchorX),
        y: Math.round(dragPosition.y + anchorY),
      }).workArea;
      petActorScreenX = Math.max(area.x - anchorX, Math.min(area.x + area.width - anchorX, dragPosition.x));
      const minY = area.y - anchorY;
      const maxY = area.y + area.height - anchorY;
      syncPetBandWindow(area, Math.max(minY, Math.min(maxY, dragPosition.y)));
      sendPetActorPos({ x: petActorScreenX, vx: 0, immediate: true });
    }
    function save() {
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
      if (reason === 'interact' && active) {
        if (isActive()) context.record('touch', getConfig().ai.context);
      }
      if (reason === 'drag') {
        if (active) walkGuide?.stop();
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
      getWorkArea: () => getPetBandWorkArea(),
      getWindowPos: () => {
        if (!petWindow || petWindow.isDestroyed()) return null;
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
        if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('pet:landed', info);
      },
      onVisualState: (state) => {
        if (petWindow && !petWindow.isDestroyed()) {
          petWindow.webContents.send('walk:state', state);
        }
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
        for (const win of [petWindow, (isActive() && settings())]) {
          if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send('walk:guide-state', state);
          }
        }
      },
    });

    const handleDisplayChange = () => {
      if (!petWindow || petWindow.isDestroyed()) return;
      walkGuide.stop();
      const nextWorkArea = screen.getDisplayNearestPoint({
        x: Math.round(petActorScreenX + PET_WIN_W / 2),
        y: Math.round(petBandY + PET_WIN_H * 0.8),
      }).workArea;
      const cfg = getConfig();
      const { x, y } = placement(nextWorkArea, cfg, petActorScreenX, petBandY);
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

    petWindow.once('closed', () => walkController.stop());
    Object.assign(this, { id, hit, move, save, pause, getChatAnchor, handleDisplayChange,
      walkController, walkGuide, petMouse, petWindow,
      position: () => buildActorPosPayload({ immediate: true }),
      coordinates: () => ({ x: petActorScreenX, y: petBandY, area: getPetBandWorkArea() }),
      setVisible(value) {
        visible = value;
        walkController.setPauseReason('hidden', !visible);
        if (visible) showPetWindow(petWindow);
        else petWindow.hide();
      },
      destroy() {
        walkController.stop();
        if (petWindow && !petWindow.isDestroyed()) petWindow.destroy();
      },
    });
    if (!visible) this.setVisible(false);
  }

  send(channel, ...args) {
    if (!this.petWindow.isDestroyed()) this.petWindow.webContents.send(channel, ...args);
  }
}

class PetManager {
  constructor(deps) {
    this.store = deps.configStore;
    this.instances = new Map();
    this.create = deps.create || (id => new PetInstance(id, { ...deps, updatePet: this.updatePet.bind(this) }));
    this.activeTools = [];
    this.changed = deps.changed || (() => {});
  }

  get active() { return this.instances.get(this.store.data.activePetId); }
  getByWebContents(wc) {
    if (!wc) return undefined;
    return [...this.instances.values()].find(i => !i.petWindow.isDestroyed() && i.petWindow.webContents === wc);
  }

  initFromConfig() {
    for (const { id } of this.store.data.pets) {
      if (this.instances.has(id)) continue;
      const instance = this.create(id);
      this.instances.set(id, instance);
      // Windows logout/shutdown can skip app's before-quit event.
      instance.petWindow.on('query-session-end', () => this.savePositions());
      instance.petWindow.webContents.once('did-finish-load', () => {
        if (this.instances.has(id)) this.sendStatus(this.pet(id), { state: 'idle' });
      });
    }
  }

  savePositions() {
    let changed = false;
    const pets = this.store.data.pets.map(pet => {
      const instance = this.instances.get(pet.id);
      if (!instance || instance.petWindow.isDestroyed()) return pet;
      const { x, y } = instance.coordinates();
      const windowX = Math.round(x), windowY = Math.round(y);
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
    for (const pet of this.store.data.pets) this.sendStatus(pet, event);
  }

  sendStatus(pet, event) {
    const instance = this.instances.get(pet.id);
    if (!instance) return;
    const activeTools = pet.visible && pet.monitors.walkWhileWorking ? this.activeTools : [];
    instance.walkController.setWorking(activeTools.length > 0);
    const state = pet.visible && pet.monitors.receiveAlerts ? event.state : 'idle';
    instance.send('monitor:status', { ...event, activeTools, state });
  }

  sync(prev, next) {
    for (const pet of next.pets) {
      const i = this.instances.get(pet.id);
      const old = prev.pets.find(p => p.id === pet.id);
      if (old?.visible !== pet.visible) i.setVisible(pet.visible);
      if (['walk','scale','randomWalk','lockPosition'].some(k => JSON.stringify(old?.[k]) !== JSON.stringify(pet[k]))) {
        i.walkController.updateConfig(pet);
      }
      if (old?.visible !== pet.visible || old?.monitors.walkWhileWorking !== pet.monitors.walkWhileWorking) {
        this.sendStatus(pet, { state: 'idle' });
      }
      if (!pet.visible || !pet.reminders.receiveReminders) i.send('reminder:pomodoro-state', { active: false });
      i.send('config:changed', this.store.getAll(pet.id), old?.operatorId !== pet.operatorId);
    }
  }

  addPet(initialPatch = {}) {
    const { pets } = this.store.data;
    if (pets.length >= MAX_PETS) throw new Error('最多可部署 8 只桌宠');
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
  showAll() { return this.commit({ pets: this.store.data.pets.map(p => ({ ...p, visible: true })) }); }
  handleDisplayChange() { for (const i of this.instances.values()) i.handleDisplayChange(); }
  destroyAll() {
    for (const i of this.instances.values()) i.destroy();
    this.instances.clear();
  }
}

module.exports = { PetInstance, PetManager, MAX_PETS };
