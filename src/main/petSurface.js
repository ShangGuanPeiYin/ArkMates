const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createPetBandWindow, showPetWindow } = require('./petWindow');
const { createPetMouse } = require('./petMouse');
const { createInputRepair } = require('./petInputWin');
const { watchTaskbar } = require('./taskbarOrder');

// Extend only the native drawing surface. The logical 420px patrol band
// keeps its original origin, guide, drag coordinates and foot line.
function surfaceBounds(rect, screen) {
  const display = screen.getDisplayNearestPoint?.({
    x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height * .8),
  })?.bounds;
  const extra = display ? Math.max(0, Math.min(96, display.y + display.height - rect.y - rect.height)) : 0;
  return { ...rect, height: rect.height + extra };
}

// One transparent surface can contain several independently positioned bands.
// Members retain their original local coordinates, including hit and guide rects.
function createPetSurface({ BrowserWindow, screen, suspended = false, onSessionEnd }) {
  const members = new Map();
  let checkOrder;
  let win, bounds, repairInput, ready = false, ignoring = true;
  // A fresh sample function is created for each timer tick or IPC batch.
  // Never reuse a window snapshot for an immediate drag or guide event.
  const samples = new WeakMap();
  function snapshot(sample) {
    let state = samples.get(sample);
    if (!state) {
      state = { visible: win.isVisible() };
      samples.set(sample, state);
    }
    return state;
  }
  const anyVisible = () => [...members.values()].some(m => m.visible);
  // Keep the budget across remounts: did-finish-load can precede a GPU crash.
  let failure, retry;
  const attempts = [];
  function clearRecovery() {
    clearTimeout(retry);
    retry = failure = null;
  }
  function scheduleRecovery() {
    if (!failure || retry || suspended || !anyVisible()) return;
    const current = win;
    retry = setTimeout(() => {
      retry = null;
      if (current !== win || current?.isDestroyed() || suspended || !anyVisible()) return;
      const now = Date.now();
      while (attempts.length && now - attempts[0] >= 60000) attempts.shift();
      if (attempts.length >= 2) return;
      attempts.push(now);
      // Reuse the fullscreen lifecycle so member positions and visibility survive.
      setSuspended(true);
      setSuspended(false);
    }, failure === 'webgl' ? 10000 : 1000);
  }
  function updateInput() {
    const next = ![...members.values()].some(m => m.visible && m.hit);
    if (next !== ignoring && win && !win.isDestroyed()) {
      win.setIgnoreMouseEvents(next);
      ignoring = next;
    }
  }
  function publish() {
    if (ready && !win.isDestroyed()) {
      win.webContents.send('surface:layout', [...members.values()].map(m => ({
        id: m.id, top: m.bounds.y - bounds.y, visible: m.visible,
      })));
    }
  }
  function layout() {
    if (!members.size || suspended) return;
    if (!win) return scheduleRecovery();
    if (win.isDestroyed()) return;
    const active = [...members.values()].filter(m => m.visible);
    if (!active.length) {
      win.hide();
    } else {
      // Keep the native origin stationary while one of several actors is
      // dragged or falling. Otherwise other actors jump for one compositor
      // frame each time the window moves ahead of the new DOM offsets.
      const next = { ...active[0].bounds };
      if (members.size > 1 || active[0].fixedFurniture) {
        // On hotplug the old primary may become a secondary display.
        // Match the band by its visible anchor, even for negative origins.
        const display = screen.getDisplayNearestPoint({
          x: Math.round(next.x + next.width / 2),
          y: Math.round(next.y + next.height * 0.8),
        }).bounds;
        next.y = display.y;
        next.height = display.height;
      } else {
        next.height = surfaceBounds(next, screen).height;
        // A different window can own the fixed prop. A high drag can put
        // its snap point below this actor's usual transparent band.
        if (Number.isFinite(active[0].hintY)) {
          next.height = Math.max(next.height, Math.ceil(active[0].hintY - next.y + 14));
        }
      }
      if (Object.keys(next).some(k => bounds[k] !== next[k])) {
        bounds = next;
        win.setBounds(bounds);
      }
    }
    publish();
    updateInput();
    if (active.length) {
      showPetWindow(win);
      scheduleRecovery();
    }
  }

  function mount() {
    if (suspended || !members.size) return;
    clearRecovery();
    try {
      openWindow();
    } catch (error) {
      const old = win;
      win = repairInput = null;
      ready = false;
      for (const m of members.values()) m.win = null;
      if (old && !old.isDestroyed()) old.destroy();
      loadingFailed(error);
    }
  }

  function loadingFailed(error) {
    console.warn('桌宠加载失败', error?.message);
    failure = 'renderer';
    scheduleRecovery();
  }

  function openWindow() {
    const first = members.values().next().value;
    bounds = surfaceBounds(first.bounds, screen);
    ready = false;
    ignoring = true;
    const current = win = createPetBandWindow(BrowserWindow, bounds, anyVisible);
    checkOrder = watchTaskbar(current, () => current === win &&
      [...members.values()].some(m => m.visible && m.overTaskbar));
    for (const m of members.values()) m.win = win;
    repairInput = createInputRepair(win);
    if (onSessionEnd) win.on('query-session-end', onSessionEnd);
    win.webContents.on('did-finish-load', () => {
      if (win !== current) return;
      ready = true;
      publish();
      for (const m of members.values()) m.emit('ready');
    });
    current.webContents.on('ipc-message', (_event, channel, lost) => {
      if (current !== win || channel !== 'surface:context-lost' || failure === 'renderer') return;
      if (lost === true) {
        failure = 'webgl';
        scheduleRecovery();
      } else if (lost === false) clearRecovery();
    });
    for (const event of ['did-start-loading', 'render-process-gone']) {
      win.webContents.on(event, (_event, details) => {
        if (win !== current) return;
        clearRecovery();
        ready = false;
        for (const m of members.values()) m.emit(event);
        if (event === 'render-process-gone' && details?.reason !== 'clean-exit') {
          failure = 'renderer';
          scheduleRecovery();
        }
      });
    }
    win.once('closed', () => {
      if (win !== current) return;
      clearRecovery();
      for (const m of members.values()) m.emit('closed');
      members.clear();
    });
    if (members.size > 1 || first.fixedFurniture) layout();
    win.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'), { query: { petId: first.id } })
      ?.catch(error => {
        if (current === win && !current.isDestroyed() && !ready) loadingFailed(error);
      });
  }

  // Keep the logical bands and their coordinates, but release Chromium and
  // all renderer-owned textures, audio and models for the whole surface.
  function setSuspended(value) {
    if (suspended === value) return;
    suspended = value;
    if (suspended) {
      clearRecovery();
      const old = win;
      win = repairInput = null;
      ready = false;
      for (const m of members.values()) {
        m.win = null;
        m.hit = false;
        m.emit('hide');
        m.emit('did-start-loading');
      }
      if (old && !old.isDestroyed()) old.destroy();
    } else {
      mount();
      if (win) for (const m of members.values()) if (m.visible) m.emit('show');
    }
  }

  function attach(id, rect, visible) {
    const member = Object.assign(new EventEmitter(), {
      id, bounds: rect, visible, hit: false,
      isDestroyed: () => members.get(id) !== member || !!win?.isDestroyed(),
      isVisible: sample => !suspended && member.visible && !!win && !win.isDestroyed() &&
        (!sample ? win.isVisible() : snapshot(sample).visible),
      getContentBounds: sample => {
        if (!win || win.isDestroyed()) return { ...member.bounds };
        const rect = sample ? (snapshot(sample).rect ??= win.getContentBounds()) : win.getContentBounds();
        const offset = member.bounds.y - bounds.y;
        return { ...rect, y: rect.y + offset, height: Math.min(member.bounds.height + 96, rect.height - offset) };
      },
      setIgnoreMouseEvents(ignore) {
        member.hit = !ignore;
        updateInput();
      },
      setBounds(next) { member.bounds = next; layout(); },
      setFurnitureHint(y) {
        if (member.hintY !== y) {
          member.hintY = y;
          if (!member.isDestroyed()) layout();
        }
        return bounds?.y ?? member.bounds.y;
      },
      // Fixed props stay on the screen, independently of their owner's band.
      // Keep hit-testing in band coordinates and don't add any prop hit areas.
      setFixedFurniture(value) {
        if (!!member.fixedFurniture === value) return;
        member.fixedFurniture = value;
        layout();
      },
      setTaskbarOverlap(value) {
        if (member.overTaskbar === value) return;
        member.overTaskbar = value;
        if (value) checkOrder?.();
      },
      setVisible(value) {
        member.visible = value;
        if (value && member.overTaskbar) checkOrder?.();
        if (!value) member.hit = false;
        member.emit(value && !suspended ? 'show' : 'hide');
        layout();
      },
      send(channel, ...args) {
        if (!member.isDestroyed() && ready) win.webContents.send('surface:event', id, channel, ...args);
      },
      destroy() {
        if (!members.delete(id)) return;
        member.emit('closed');
        if (members.size) layout();
        else {
          clearRecovery();
          if (win && !win.isDestroyed()) win.destroy();
        }
      },
      win,
    });
    member.webContents = {
      on: member.on.bind(member),
      getZoomFactor: sample => {
        if (!win || win.isDestroyed()) return 1;
        return sample ? (snapshot(sample).zoom ??= win.webContents.getZoomFactor()) : win.webContents.getZoomFactor();
      },
    };
    members.set(id, member);
    member.mouse = createPetMouse(member, screen, sample => {
      if (sample) {
        const state = snapshot(sample);
        if (state.repaired) return;
        state.repaired = true;
      }
      repairInput?.();
    });
    if (!visible || suspended) member.emit('hide');
    if (!win || win.isDestroyed()) mount();
    else {
      layout();
      if (ready) queueMicrotask(() => { if (!member.isDestroyed()) member.emit('ready'); });
    }
    return member;
  }
  return { attach, setSuspended, get suspended() { return suspended; } };
}

module.exports = { createPetSurface, surfaceBounds };
