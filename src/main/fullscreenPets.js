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

module.exports = { createFullscreenWatch };
