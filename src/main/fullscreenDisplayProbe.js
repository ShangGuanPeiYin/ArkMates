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
    if (current) current.terminate().catch(() => {});
    rejectPending(reason);
  }

  function start() {
    const current = new WorkerClass(workerPath);
    worker = current;
    current.unref?.();
    current.on('message', (message) => {
      if (worker !== current) return;
      const request = pending.get(message?.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error));
      else request.resolve(Array.isArray(message.displays) ? message.displays : []);
    });
    current.on('error', (error) => {
      if (worker !== current) return;
      terminate(error instanceof Error ? error : new Error('Full-screen display worker failed'));
    });
    current.on('exit', (code) => {
      if (worker !== current) return;
      terminate(new Error('Full-screen display worker exited' + (code ? ` (${code})` : '')));
    });
    return current;
  }

  function query(displayIds) {
    return new Promise((resolve, reject) => {
      if (stopped) {
        reject(new Error('Full-screen display probe stopped'));
        return;
      }
      const id = ++nextId;
      const timer = setTimeout(() => {
        if (pending.has(id)) terminate(new Error('Full-screen display query timed out'));
      }, timeoutMs);
      timer.unref?.();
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

  return { query, stop };
}

module.exports = { createFullscreenDisplayProbe };
