// Require the actual scripts to acknowledge startup. did-finish-load can fire
// even if a script failed, or before the first WebGL frame was submitted.
function waitForBootRenderers(manager, settings, timeoutMs = 20000, modelTimeoutMs = 90000) {
  const windows = new Map();
  if (!manager.suspended) {
    for (const pet of manager.instances.values()) {
      if (!pet.layer.visible || pet.surface?.suspended) continue;
      const win = pet.petWindow;
      if (!win || win.isDestroyed()) return Promise.reject(new Error('桌宠窗口创建失败'));
      if (!windows.has(win)) windows.set(win, new Map());
      windows.get(win).set(pet.id, pet.layer);
    }
  }
  if (settings && !settings.isDestroyed()) windows.set(settings, new Map([[undefined, null]]));
  // Fullscreen and deliberately hidden pets never draw a frame.
  if (!windows.size) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const remove = [];
    function finish(error) {
      for (const off of remove) off();
      if (error) reject(error);
      else resolve();
    }
    function fail(message) { finish(new Error(message)); }
    function listen(target, name, handler) {
      target.on(name, handler);
      remove.push(() => target.off(name, handler));
    }

    for (const [win, pending] of windows) {
      const contents = win.webContents;
      const fromPage = event => event.senderFrame && event.senderFrame === contents.mainFrame;
      let timer = setTimeout(() => fail('窗口初始化超时'), timeoutMs);
      remove.push(() => clearTimeout(timer));
      function ready(id) {
        if (!pending.delete(id) || pending.size) return;
        clearTimeout(timer);
        windows.delete(win);
        if (!windows.size) finish();
      }
      // Shared surfaces may contain several pets. One actor's success does
      // not attest to its siblings, which may still be loading.
      for (const [id, layer] of pending) {
        if (!layer) continue;
        listen(layer, 'hide', () => {
          if (!layer.visible || manager.suspended || manager.instances.get(id)?.surface?.suspended) ready(id);
        });
        // PetManager detaches a removed pet before destroying its layer.
        // A native window failure instead closes still-registered layers.
        listen(layer, 'closed', () => {
          if (manager.instances.get(id)?.layer !== layer) ready(id);
        });
      }
      let extended = false;
      listen(contents.ipc, 'runtime:loading', (event, id) => {
        if (!fromPage(event) || extended || !pending.get(id)) return;
        // Allow slow or removable drives extra time, once per window.
        extended = true;
        clearTimeout(timer);
        timer = setTimeout(() => fail('桌宠窗口首次绘制超时'), modelTimeoutMs);
      });
      listen(contents.ipc, 'runtime:ready', (event, id) => {
        if (fromPage(event)) ready(id);
      });
      listen(contents, 'did-fail-load', (_event, code, description, _url, main) => {
        if (main && code !== -3) fail('窗口加载失败：' + description);
      });
      listen(contents, 'preload-error', () => fail('窗口预加载失败'));
      listen(contents, 'render-process-gone', () => {
        if (pending.size && (win === settings || !manager.suspended)) fail('窗口进程中断');
      });
      listen(win, 'closed', () => {
        if (win === settings || manager.suspended) {
          for (const id of pending.keys()) ready(id);
        } else if (pending.size) fail('桌宠窗口初始化中断');
      });
    }
  });
}

module.exports = { waitForBootRenderers };
