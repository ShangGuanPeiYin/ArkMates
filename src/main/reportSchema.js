'use strict';

// Build a new object at both trust boundaries. Never stringify the original error.
function report(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { version, platform, arch, event, reason } = input;
  if (typeof version !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) return null;
  if (!['win32', 'linux', 'darwin'].includes(platform) ||
      !['x64', 'arm64'].includes(arch)) return null;
  const reasons = {
    renderer: ['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit'],
    gpu: ['crashed', 'oom', 'launch-failed', 'integrity-failure', 'abnormal-exit'],
    pet: ['webgl-lost', 'model-load'],
    main: ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'Error']
  };
  if (typeof event !== 'string' || !Object.hasOwn(reasons, event) ||
      !reasons[event].includes(reason)) return null;
  return { version, platform, arch, event, reason };
}

module.exports = { report };
