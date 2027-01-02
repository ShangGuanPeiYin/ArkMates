// Sample once per window. Direct interaction (release/chat/guide) still
// publishes immediately instead of waiting for this timer.
function createPetSampler(bridge) {
  const samples = new Map();
  let interval = null;
  let period = 32;

  function publish() {
    const rows = [];
    for (const [key, read] of samples) {
      const next = read();
      if (next) rows.push([key, ...next]);
    }
    if (rows.length === 1) {
      const [key, ...args] = rows[0];
      bridge.command(key, 'hit', ...args);
    } else if (rows.length) {
      bridge.regions(rows);
    }
  }

  function setHitInterval(ms = 32) {
    if (ms === period) return;
    period = ms;
    if (interval !== null) {
      clearInterval(interval);
      interval = setInterval(publish, period);
    }
  }

  function subscribe(id, sample) {
    samples.set(id, sample);
    interval ??= setInterval(publish, period);
    return () => {
      samples.delete(id);
      if (!samples.size) {
        clearInterval(interval);
        interval = null;
      }
    };
  }

  return { subscribe, setHitInterval };
}

if (typeof module !== 'undefined') module.exports = { createPetSampler };
else (function () {
  const bridge = window.petSurface;
  const acquire = createModelCache(PIXI.Assets);
  const actors = new Map();
  const template = document.getElementById('pet-template');
  const room = FurnitureView.createLayers(
    document.getElementById('furniture-back'), document.getElementById('furniture-front'));

  const { subscribe, setHitInterval } = createPetSampler(bridge);

  function mount(id) {
    const root = template.content.firstElementChild.cloneNode(true);
    root.dataset.pet = id;
    document.body.append(root);
    const listeners = new Map();
    const on = channel => listener => listeners.set(channel, listener);
    const send = action => (...args) => bridge.command(id, action, ...args);
    listeners.set('furniture:layout', rows => room.layout(id, rows));
    listeners.set('furniture:hint', point => room.hint(id, point));
    const api = {
      requestFurniture: payload => bridge.furniture(id, payload),
      showFurniture: (plan, x, y) => room.follow(id, plan, x, y),
      onFurnitureReload: on('furniture:reload'),
      onFurnitureRetry: on('furniture:retry'),
      furnitureActions: send('furniture-actions'), furnitureResult: send('furniture-result'),
      getOperatorAssets: window.arkPet.getOperatorAssets,
      focusTool: window.arkPet.focusTool,
      resolveClickAudio: options => bridge.clickAudio(id, options),
      resolveAlertAudio: options => bridge.alertAudio(id, options),
      onBehavior: on('pet:behavior'), manualWalk: send('manual-walk'),
      onRoutineResume: on('routine:resume'),
      onAudioWake: on('audio:wake'), onActorPos: on('pet:actor-pos'),
      onPetLanded: on('pet:landed'), onConfigChanged: on('config:changed'),
      onWalkState: on('walk:state'), onGuideState: on('walk:guide-state'),
      onMonitorStatus: on('monitor:status'), onReminder: on('reminder:trigger'),
      onPomodoroTick: on('reminder:pomodoro-state'), onPetReact: on('pet:react'),
      onFocusTodos: on('focus:todos'),
      setHitInterval, sampleRegions: read => subscribe(id, read),
      setHitRegions: send('hit'), moveWindowBy: send('move'), saveWindowPos: send('save'),
      setWalkPause: send('pause'), showContextMenu: send('menu'), toggleChat: send('chat'),
      openSettings: send('settings'), setGuide: send('guide-stop'),
      updateGuide: send('guide-update'), guideDragging: send('guide-dragging'),
    };
    const actor = createPetActor(root, id, api, acquire);
    return { root, actor, listeners };
  }

  bridge.onEvent((id, channel, ...args) => actors.get(id)?.listeners.get(channel)?.(...args));
  bridge.onLayout(layout => {
    for (const [id, row] of actors) {
      if (layout.some(p => p.id === id)) continue;
      actors.delete(id);
      room.clear(id);
      row.actor.dispose();
      row.root.remove();
    }
    const solo = layout.filter(row => row.visible).length <= 1;
    for (const { id, top, visible } of layout) {
      if (!actors.has(id)) actors.set(id, mount(id));
      const row = actors.get(id);
      if (row.root.style.top !== top + 'px') {
        row.root.style.top = top + 'px';
        row.actor.onBandMoved();
      }
      if (row.root.hidden !== !visible) {
        row.root.hidden = !visible;
        row.actor.syncVisibility(visible);
      }
      if (!visible) room.clear(id);
      row.actor.setSolo(solo);
    }
  });
})();
