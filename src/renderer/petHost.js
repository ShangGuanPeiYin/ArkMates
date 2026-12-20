(function () {
  const bridge = window.petSurface;
  if (new URLSearchParams(location.search).get('engine')==='native' && !window.nativePet) {
    window.__petLoadError='原生绘制通道未加载，请使用原版入口或检查安装。';
    document.body.textContent=window.__petLoadError;
    throw Error(window.__petLoadError);
  }
  const acquire = window.nativePet ? null : createModelCache(PIXI.Assets);
  const actors = new Map();
  const template = document.getElementById('pet-template');

  // Sample once per window. Direct interaction (release/chat/guide) still
  // publishes immediately instead of waiting for this timer.
  const samples = new Map();
  let interval;
  function subscribe(id, sample) {
    samples.set(id, sample);
    interval ??= setInterval(() => {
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
    }, 32);
    return () => {
      samples.delete(id);
      if (!samples.size) {
        clearInterval(interval);
        interval = null;
      }
    };
  }

  function mount(id) {
    const root = template.content.firstElementChild.cloneNode(true);
    root.dataset.pet = id;
    document.body.append(root);
    const listeners = new Map();
    const on = channel => listener => listeners.set(channel, listener);
    const send = action => (...args) => bridge.command(id, action, ...args);
    const api = {
      nativeLayer: window.nativePet ? createNativePetLayer : null,
      onDeviceWake: window.nativePet ? nativeDeviceWake.subscribe : null,
      getOperatorAssets: window.arkPet.getOperatorAssets,
      focusTool: window.arkPet.focusTool,
      resolveClickAudio: options => bridge.clickAudio(id, options),
      resolveAlertAudio: options => bridge.alertAudio(id, options),
      onAudioWake: on('audio:wake'), onActorPos: on('pet:actor-pos'),
      onPetLanded: on('pet:landed'), onConfigChanged: on('config:changed'),
      onWalkState: on('walk:state'), onGuideState: on('walk:guide-state'),
      onMonitorStatus: on('monitor:status'), onReminder: on('reminder:trigger'),
      onPomodoroTick: on('reminder:pomodoro-state'), onPetReact: on('pet:react'),
      sampleRegions: read => subscribe(id, read),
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
      row.actor.dispose();
      row.root.remove();
    }
    const solo = layout.filter(row => row.visible).length <= 1;
    for (const { id, top, visible } of layout) {
      if (!actors.has(id)) actors.set(id, mount(id));
      const row = actors.get(id);
      row.root.style.top = top + 'px';
      row.root.hidden = !visible;
      row.actor.setSolo(solo);
    }
  });
})();
