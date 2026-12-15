const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createPetBandWindow, showPetWindow } = require('./petWindow');
const { createPetMouse } = require('./petMouse');
const { createInputRepair } = require('./petInputWin');

// One transparent surface can contain several independently positioned bands.
// Members retain their original local coordinates, including hit and guide rects.
function createPetSurface({ BrowserWindow, screen }) {
  const members = new Map();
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
  function updateInput() {
    const next = ![...members.values()].some(m => m.visible && m.hit);
    if (next !== ignoring && !win.isDestroyed()) {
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
    if (!members.size || win.isDestroyed()) return;
    const active = [...members.values()].filter(m => m.visible);
    if (!active.length) {
      win.hide();
    } else {
      // Keep the native origin stationary while one of several actors is
      // dragged or falling. Otherwise other actors jump for one compositor
      // frame each time the window moves ahead of the new DOM offsets.
      const next = { ...active[0].bounds };
      if (members.size > 1) {
        // On hotplug the old primary may become a secondary display.
        // Match the band by its visible anchor, even for negative origins.
        const display = screen.getDisplayNearestPoint({
          x: Math.round(next.x + next.width / 2),
          y: Math.round(next.y + next.height * 0.8),
        }).bounds;
        next.y = display.y;
        next.height = display.height;
      }
      if (Object.keys(next).some(k => bounds[k] !== next[k])) {
        bounds = next;
        win.setBounds(bounds);
      }
    }
    publish();
    updateInput();
    if (active.length) showPetWindow(win);
  }

  function attach(id, rect, visible) {
    const first = !win || win.isDestroyed();
    if (first) {
      bounds = rect;
      ready = false;
      ignoring = true;
      win = createPetBandWindow(BrowserWindow, rect, anyVisible);
      repairInput = createInputRepair(win);
      win.webContents.on('did-finish-load', () => {
        ready = true;
        publish();
        for (const m of members.values()) m.emit('ready');
      });
      for (const event of ['did-start-loading', 'render-process-gone']) {
        win.webContents.on(event, () => {
          ready = false;
          for (const m of members.values()) m.emit(event);
        });
      }
      const current = win;
      win.once('closed', () => {
        if (win !== current) return;
        for (const m of members.values()) m.emit('closed');
        members.clear();
      });
    }
    const member = Object.assign(new EventEmitter(), {
      id, bounds: rect, visible, hit: false,
      isDestroyed: () => !members.has(id) || win.isDestroyed(),
      isVisible: sample => member.visible && (!sample ? win.isVisible() : snapshot(sample).visible),
      getContentBounds: sample => {
        const rect = sample ? (snapshot(sample).rect ??= win.getContentBounds()) : win.getContentBounds();
        return { ...rect, y: rect.y + member.bounds.y - bounds.y, height: member.bounds.height };
      },
      setIgnoreMouseEvents(ignore) {
        member.hit = !ignore;
        updateInput();
      },
      setBounds(next) { member.bounds = next; layout(); },
      setVisible(value) {
        member.visible = value;
        if (!value) member.hit = false;
        member.emit(value ? 'show' : 'hide');
        layout();
      },
      send(channel, ...args) {
        if (!member.isDestroyed() && ready) win.webContents.send('surface:event', id, channel, ...args);
      },
      destroy() {
        if (!members.delete(id)) return;
        member.emit('closed');
        if (members.size) layout();
        else if (!win.isDestroyed()) win.destroy();
      },
      win,
    });
    member.webContents = {
      on: member.on.bind(member),
      getZoomFactor: sample => sample ? (snapshot(sample).zoom ??= win.webContents.getZoomFactor())
        : win.webContents.getZoomFactor(),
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
    if (!visible) member.emit('hide');
    if (first) win.loadFile(path.join(__dirname, '..', 'renderer', 'pet.html'), { query: { petId: id } });
    else {
      layout();
      if (ready) queueMicrotask(() => { if (!member.isDestroyed()) member.emit('ready'); });
    }
    return member;
  }
  return { attach };
}

module.exports = { createPetSurface };
