const { petConfig } = require('./powerPolicy');
const { MAX_PETS } = require('./petManager');

// Use the window AND the actor id when routing a command. Never fall back to
// the active pet for a stale id, including during removal or navigation.
function registerSurfaceIpc(ipc, manager, actions) {
  const sender = (event, id) => typeof id === 'string' && manager.getByWebContents(event.sender, id);
  ipc.handle('surface:boot', (event, id) => {
    const pet = sender(event, id);
    if (!pet) return null;
    manager.furniture.publish(pet);
    return { config: petConfig(manager.store, id), position: pet.position() };
  });
  ipc.handle('furniture:request', (event, id, payload) => {
    const pet = sender(event, id);
    if (!pet || event.senderFrame !== event.sender.mainFrame) return null;
    return manager.furniture.request(pet, payload);
  });
  ipc.on('surface:regions', (event, rows) => {
    if (!Array.isArray(rows) || rows.length > MAX_PETS) return;
    let point;
    const sample = () => point ??= manager.screen.getCursorScreenPoint();
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const [id, regions, handles, body] = row;
      const pet = sender(event, id);
      if (pet && pet.layer.visible) pet.hit(regions, handles, body, sample);
    }
  });
  ipc.on('surface:command', (event, id, action, ...args) => {
    const pet = sender(event, id);
    if (!pet) return;
    // An old page event can still be queued when a slot is hidden. Only
    // let alert rendering and pause releases through until it is shown.
    if (!pet.layer.visible && !(action === 'pause' && (args[0] === 'alert' || args[1] === false))) return;
    switch (action) {
      case 'furniture-actions':
        if (event.senderFrame === event.sender.mainFrame) manager.furniture.setActions(pet, args[0]);
        break;
      case 'furniture-result':
        if (event.senderFrame === event.sender.mainFrame) manager.furniture.finishPreview(pet, args[0], args[1]);
        break;
      case 'hit': return pet.hit(args[0], args[1], args[2]);
      case 'move': return pet.move(...args);
      case 'save': return pet.save();
      case 'pause': return pet.pause(...args);
      case 'chat': return actions.chat(id);
      case 'menu': return actions.menu(pet, args[0]);
      case 'manual-walk': return pet.walkController.requestManualWalk(args[0] === true);
      case 'settings': return actions.settings(id);
      case 'guide-stop': if (pet === manager.active) pet.walkGuide.stop(); break;
      case 'guide-update': if (pet === manager.active) pet.walkGuide.update(args[0], args[1] === true, true); break;
      case 'guide-dragging': if (pet === manager.active) pet.walkGuide.dragging(args[0] === true); break;
    }
  });
}

function behaviorMenu(available, dispatch) {
  const enabled = new Set(Array.isArray(available) ? available : []);
  const labels = { idle: '待机', move: '行走', sit: '坐下', sleep: '睡觉',
    interact: '互动', special: '专属动作' };
  return [
    ...Object.entries(labels).map(([kind, label]) => ({
      label, enabled: enabled.has(kind), click: () => dispatch(kind),
    })),
    { type: 'separator' },
    { label: '恢复自动作息', click: () => dispatch('auto') },
  ];
}

module.exports = { registerSurfaceIpc, behaviorMenu };
