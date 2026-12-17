const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER_TIMEOUT_MS = 1500;

// Owns one background worker. Queries never run native WindowServer calls on
// the main event loop, and a worker that stops responding is terminated.
function createFullscreenDisplayProbe({
  workerPath = path.join(__dirname, 'fullscreenDisplayWorker.js'),
  timeoutMs = WORKER_TIMEOUT_MS,
  WorkerClass = Worker,
} = {}) {
  let worker = null;
  let retiring = null;
  let active = false;
  let nextId = 0;
  let stopped = false;
  const pending = new Map();

  function rejectPending(error) {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    pending.clear();
  }

  function terminate(reason) {
    const current = worker;
    worker = null;
    active = false;
    if (current) {
      // A native call may outlive terminate(). Never stack replacement threads.
      retiring = current;
      current.terminate().then(() => {
        if (retiring === current) retiring = null;
      }, () => { /* Wait for exit before allowing another worker. */ });
    }
    rejectPending(reason);
  }

  function start() {
    const current = new WorkerClass(workerPath);
    worker = current;
    current.on('message', (message) => {
      if (worker !== current) return;
      const request = pending.get(message?.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error));
      else if (!Array.isArray(message.displays) || !Array.isArray(message.unknown)) {
        request.reject(new Error('Invalid full-screen display snapshot'));
      } else {
        active = message.active === true;
        request.resolve({ displays: message.displays, unknown: message.unknown });
      }
    });
    current.on('error', (error) => {
      if (worker !== current) return;
      terminate(error instanceof Error ? error : new Error('Full-screen display worker failed'));
    });
    current.on('exit', (code) => {
      if (retiring === current) retiring = null;
      if (worker !== current) return;
      worker = null;
      active = false;
      rejectPending(new Error('Full-screen display worker exited' + (code ? ` (${code})` : '')));
    });
    current.unref?.();
    return current;
  }

  function query(displayIds) {
    return new Promise((resolve, reject) => {
      if (stopped) {
        reject(new Error('Full-screen display probe stopped'));
        return;
      }
      if (retiring) {
        reject(new Error('Previous full-screen display worker is still exiting'));
        return;
      }
      const id = ++nextId;
      const timer = setTimeout(() => {
        if (pending.has(id)) terminate(new Error('Full-screen display query timed out'));
      }, timeoutMs);
      // Keep the deadline alive while query() is awaiting a reply. The worker
      // itself is unref'ed, and both stop() and replies clear this timer.
      pending.set(id, { resolve, reject, timer });
      try {
        (worker || start()).postMessage({ id, displayIds });
      } catch (error) {
        const request = pending.get(id);
        if (request) {
          pending.delete(id);
          clearTimeout(request.timer);
        }
        reject(error);
      }
    });
  }

  function stop() {
    stopped = true;
    terminate(new Error('Full-screen display probe stopped'));
  }

  return { query, stop, activeSpace: () => active };
}

module.exports = { createFullscreenDisplayProbe };
