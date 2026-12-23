function resolveAnimations(spine) {
  const animations = spine.skeleton?.data?.animations || [];
  const names = animations.map(a => a.name);
  function findMatch(pool, candidates) {
    for (const exact of [true, false]) {
      for (const key of candidates) {
        const match = pool.find(name => exact
          ? name.toLowerCase() === key
          : name.toLowerCase().includes(key));
        if (match) return match;
      }
    }
    return null;
  }

  // A zero-length clip can set a pose but cannot animate a walking cycle.
  const safe = animations.filter(a =>
    !/(begin|start|end|stop|attack|die|death|skill|interact)/i.test(a.name));
  const playable = safe.filter(a => a.duration == null || a.duration > 0).map(a => a.name);
  const idleKeys = ['relax', 'idle', 'default', 'stand'];
  const idle = findMatch(safe.map(a => a.name), idleKeys);
  const move = findMatch(playable, ['move', 'walk', 'run', 'move_loop'])
    || findMatch(playable, idleKeys) || idle;

  return {
    special: names.find(name => name.toLowerCase() === 'special') || null,
    idle,
    move,
    interact: findMatch(names, ['interact', 'special', 'attack', 'skill']) || names[0] || null,
  };
}

// Menu capabilities exclude automatic fallback poses.
resolveAnimations.available = function (model) {
  const clips = model?.skeleton?.data?.animations || [];
  const selected = resolveAnimations(model || {});
  const has = (pattern, name) => clips.some(a =>
    (name === undefined || name === a.name) && pattern.test(a.name) && a.duration > 0);
  return [
    has(/idle|relax|stand|default/i, selected.idle) && 'idle',
    has(/move|walk|run/i, selected.move) && 'move',
    has(/^sit$/i) && 'sit',
    has(/^sleep$/i) && 'sleep',
    has(/^interact$/i) && 'interact',
    has(/^special$/i) && 'special',
  ].filter(Boolean);
};

if (typeof module !== 'undefined') module.exports = resolveAnimations;
