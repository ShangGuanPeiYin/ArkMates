const { isFullscreen } = require('./updateQuiet');

// The X11 probe is asynchronous. Serialize checks and discard results from
// a previous enable cycle. A short grace period avoids reloading during Alt+Tab.
function createFullscreenWatch(onChange, probe = isFullscreen, interval = 800) {
  let cycle, timer;
  let hidden = false;

  function apply(value) {
    if (value === hidden) return;
    onChange(value);
    hidden = value;
  }

  function stop() {
    cycle = null;
    clearTimeout(timer);
  }

  function enable(enabled) {
    stop();
    if (!enabled) return apply(false);
    const current = cycle = {};
    let misses = 0;
    async function check() {
      let full = false;
      try { full = await probe(); } catch { /* A missing desktop helper should not strand pets. */ }
      if (cycle !== current) return;
      misses = full ? 0 : misses + 1;
      if (full || misses >= 2) apply(full);
      if (cycle === current) timer = setTimeout(check, interval).unref();
    }
    return check();
  }

  return { enable, stop };
}

// Per-display full-screen state. Entering is applied immediately; leaving waits
// for two consecutive probes so a Space transition does not make the pets jump.
function createFullscreenDisplayWatch(onChange, probe, interval = 800) {
  let cycle, timer;
  let current = new Set();
  const misses = new Map();

  function snapshot() {
    return [...current].sort((a, b) => a - b);
  }

  function replace(value) {
    const next = new Set(value);
    if (next.size === current.size && [...next].every(id => current.has(id))) return;
    current = next;
    onChange(snapshot());
  }

  function stop() {
    cycle = null;
    clearTimeout(timer);
  }

  function enable(enabled) {
    stop();
    if (!enabled) {
      misses.clear();
      replace([]);
      return;
    }
    const my = cycle = {};
    async function check() {
      let state;
      try {
        state = await probe();
      } catch {
        // A failed probe is not a confirmed empty state. Keep the last known
        // layout and retry; a timed-out worker may recover on the next poll.
        if (cycle !== my) return;
        misses.clear();
        timer = setTimeout(check, interval).unref();
        return;
      }
      if (cycle !== my) return;
      const next = new Set(state.displays);
      const unknown = new Set(state.unknown);
      let changed = false;
      for (const id of next) {
        misses.delete(id);
        if (!current.has(id)) {
          current.add(id);
          changed = true;
        }
      }
      for (const id of [...current]) {
        if (next.has(id)) continue;
        if (unknown.has(id)) {
          misses.delete(id);
          continue;
        }
        const miss = (misses.get(id) || 0) + 1;
        if (miss >= 2) {
          current.delete(id);
          misses.delete(id);
          changed = true;
        } else {
          misses.set(id, miss);
        }
      }
      if (changed) onChange(snapshot());
      if (cycle === my) timer = setTimeout(check, interval).unref();
    }
    return check();
  }

  return { enable, stop };
}

module.exports = { createFullscreenWatch, createFullscreenDisplayWatch };
