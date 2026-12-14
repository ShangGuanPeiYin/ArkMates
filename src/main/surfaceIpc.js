const { MAX_PETS } = require('./petManager');

// Use the window AND the actor id when routing a command. Never fall back to
// the active pet for a stale id, including during removal or navigation.
function registerSurfaceIpc(ipc, manager, actions) {
  const sender = (event, id) => typeof id === 'string' && manager.getByWebContents(event.sender, id);
  ipc.handle('surface:boot', (event, id) => {
    const pet = sender(event, id);
    if (!pet) return null;
    return { config: manager.store.getAll(id), position: pet.position() };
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
      case 'hit': return pet.hit(args[0], args[1], args[2]);
      case 'move': return pet.move(...args);
      case 'save': return pet.save();
      case 'pause': return pet.pause(...args);
      case 'chat': return actions.chat(id);
      case 'menu': return actions.menu(pet);
      case 'settings': return actions.settings(id);
      case 'guide-stop': if (pet === manager.active) pet.walkGuide.stop(); break;
      case 'guide-update': if (pet === manager.active) pet.walkGuide.update(args[0], args[1] === true, true); break;
      case 'guide-dragging': if (pet === manager.active) pet.walkGuide.dragging(args[0] === true); break;
    }
  });
}

module.exports = { registerSurfaceIpc };
