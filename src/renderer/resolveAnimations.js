function resolveAnimations(spine) {
  const names = (spine.skeleton?.data?.animations || []).map((a) => a.name);
  const findMatch = (candidates) => {
    for (const c of candidates) {
      const exact = names.find((n) => n.toLowerCase() === c.toLowerCase());
      if (exact) return exact;
    }
    for (const c of candidates) {
      const partial = names.find((n) => n.toLowerCase().includes(c.toLowerCase()));
      if (partial) return partial;
    }
    return names[0] || null;
  };
  return {
    special: names.find(name => name.toLowerCase() === 'special') || null,
    idle: findMatch(['Relax', 'Idle', 'Default', 'Stand']),
    move: findMatch(['Move', 'Walk', 'Run', 'Move_Loop']),
    interact: findMatch(['Interact', 'Special', 'Attack', 'Skill']),
  };
}

if (typeof module !== 'undefined') module.exports = resolveAnimations;
