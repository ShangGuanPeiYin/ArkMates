// Used by both the settings page and the main process. A preset always
// replaces the previous mode's values, even after a partial config merge.
const PerformanceConfig = (() => {
  const options = {
    fps: [0, 15, 24, 30, 45, 60, 90, 120],
    scale: [1, 1.5, 2],
    gpu: ['default', 'low-power', 'high-performance'],
    anisotropy: [0, 2, 4],
    mouseMs: [20, 32, 50],
    hitMs: [32, 50, 100],
    monitorMs: [0, 1500, 2000, 2500, 3000],
  };
  const legacy = {
    fps: 0, scale: 2, gpu: 'high-performance', anisotropy: 4,
    mouseMs: 20, hitMs: 32, monitorMs: 0, adaptive: false, boost: false, onBattery: false,
  };
  const presets = {
    quality: { ...legacy, fps: 60 },
    balanced: {
      fps: 30, scale: 1.5, gpu: 'default', anisotropy: 2,
      mouseMs: 32, hitMs: 50, monitorMs: 1500, adaptive: true, boost: true, onBattery: true,
    },
    eco: {
      fps: 24, scale: 1, gpu: 'low-power', anisotropy: 0,
      mouseMs: 50, hitMs: 100, monitorMs: 2500, adaptive: true, boost: false, onBattery: true,
    },
    custom: legacy,
  };

  function normalizePerformance(input) {
    const mode = typeof input?.mode === 'string' && Object.hasOwn(presets, input.mode) ? input.mode : 'balanced';
    const result = { mode, ...presets[mode] };
    if (mode === 'custom') {
      for (const [key, allowed] of Object.entries(options)) {
        if (allowed.includes(input[key])) result[key] = input[key];
      }
      for (const key of ['adaptive', 'boost', 'onBattery']) {
        if (typeof input[key] === 'boolean') result[key] = input[key];
      }
    }
    return result;
  }

  return { normalizePerformance, options };
})();

if (typeof module !== 'undefined') module.exports = PerformanceConfig;
