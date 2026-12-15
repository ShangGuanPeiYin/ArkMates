const { parentPort } = require('node:worker_threads');
const { fullscreenDisplayIds } = require('./updateQuiet');

// The native display-Spaces query stays off Electron's main thread. A stalled
// WindowServer response can then be timed out and the worker replaced.
parentPort.on('message', (message) => {
  if (!message || typeof message.id !== 'number') return;
  try {
    parentPort.postMessage({ id: message.id, displays: fullscreenDisplayIds(message.displayIds) });
  } catch (error) {
    parentPort.postMessage({ id: message.id, error: error?.message || String(error) });
  }
});
