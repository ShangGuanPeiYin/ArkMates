const { isFullscreen } = require('./updateQuiet');

// Auto-hide polling is independent of the update prompt and the macOS Dock
// geometry watcher. Each covered display has its own exit deadline.
function createFullscreenWatch(onChange, probe = isFullscreen, interval = 800) {
  let cycle, timer;
  const hidden = new Map(); // display id (or "all") -> remaining grace time

  function publish() {
    const ids = [...hidden.keys()].filter(id => id !== 'all');
    onChange(hidden.has('all'), ids);
  }

  function stop() {
    cycle = null;
    clearTimeout(timer);
  }

  function enable(enabled, config = {}) {
    stop();
    if (!enabled) {
      if (hidden.size) {
        hidden.clear();
        publish();
      }
      return;
    }
    const { includeMaximized, maximizedMode, hideScope } = config;
    const current = cycle = { includeMaximized, maximizedMode, hideScope };
    const delay = config.restoreDelayMs ?? 800;
    async function check(elapsed) {
      let result;
      try { result = await probe(current); }
      catch { result = false; } // A missing helper should not strand pets.
      if (cycle !== current) return;
      const hits = new Set(Array.isArray(result) ? result : []);
      if (result === true || (hits.size && hideScope !== 'display')) {
        hits.clear();
        hits.add('all');
      }
      let changed = false;
      let wait = interval;
      for (const [id, remaining] of hidden) {
        if (hits.has(id)) continue;
        // A configuration change takes effect immediately. For normal polls
        // count from the first confirmed miss, rechecking before restoration.
        const left = elapsed === 0 ? 0 : remaining === null ? delay : remaining - elapsed;
        if (left <= 0) {
          hidden.delete(id);
          changed = true;
        } else {
          hidden.set(id, left);
          wait = Math.min(wait, left);
        }
      }
      for (const id of hits) {
        if (!hidden.has(id)) changed = true;
        hidden.set(id, null);
      }
      if (changed) publish();
      if (cycle === current) timer = setTimeout(() => check(wait), wait).unref();
    }
    return check(0);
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
