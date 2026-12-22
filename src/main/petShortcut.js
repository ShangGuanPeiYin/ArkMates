const DEFAULT_KEY = 'Ctrl+Alt+H';

function validKey(key) {
  if (typeof key !== 'string' || key.length > 48) return false;
  const parts = key.split('+');
  const base = parts.pop();
  const functionKey = /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(base);
  if (!functionKey && !/^(?:[A-Z0-9]|Space|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Left|Right|Up|Down)$/.test(base)) return false;
  const mods = ['Ctrl', 'Alt', 'Shift', 'Super'].filter(mod => parts.includes(mod));
  return mods.join('+') === parts.join('+') && mods.length === parts.length &&
    (functionKey || mods.some(mod => mod !== 'Shift')) && key !== 'Alt+Shift+Space';
}

function createPetShortcut(shortcuts, manager) {
  let current;
  function toggle() {
    manager.setSuspended(!manager.shortcutHidden, 'shortcut');
  }
  // Reserve the replacement before releasing the existing binding. A failed
  // registration or disk write must leave the old key usable.
  return function configure(enabled, key, save = () => {}) {
    if (typeof enabled !== 'boolean' || !validKey(key)) return false;
    const next = enabled ? key : undefined;
    const reserve = next && next !== current;
    if (reserve) {
      try {
        if (shortcuts.isRegistered(next) || !shortcuts.register(next, toggle)) return false;
      } catch {
        return false;
      }
    }
    try {
      save();
    } catch (error) {
      if (reserve) shortcuts.unregister(next);
      throw error;
    }
    if (current && current !== next) shortcuts.unregister(current);
    current = next;
    if (!enabled && manager.shortcutHidden) manager.setSuspended(false, 'shortcut');
    return true;
  };
}

module.exports = { DEFAULT_KEY, validKey, createPetShortcut };
