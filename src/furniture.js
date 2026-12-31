// Shared by the settings preview, the main-process seat allocator and the pet view.
// A catalog row contains only metadata. Image URLs always come from the local library.
const Furniture = (() => {
  const defaults = Object.freeze({
    enabled: false, mode: 'follow', sit: 'random', sleep: 'random', fixedSit: true, fixedSleep: true,
    scale: 1, opacity: 1, mirror: true,
  });

  function fixedEnabled(pref, phase) {
    if (phase !== 'sit' && phase !== 'sleep') return false;
    const flag = phase === 'sit' ? pref?.fixedSit : pref?.fixedSleep;
    return typeof flag === 'boolean' ? flag : pref?.[phase] !== 'none';
  }

  function preferences(config, petId = config.activePetId) {
    const pet = config.pets?.find(p => p.id === petId);
    const local = pet?.furniture ?? (petId === config.activePetId ? config.furniture : null);
    const saved = { ...config.furnitureDefaults, ...local };
    return { ...defaults, ...saved, fixedSit: fixedEnabled(saved, 'sit'), fixedSleep: fixedEnabled(saved, 'sleep') };
  }

  // Grid size is useful for an initial estimate only. Users calibrate against their
  // own image, including any transparent margins and the character's actual pose.
  function profile(row) {
    const chair = row.kind === 'chair';
    const bed = row.kind === 'bed';
    const wide = row.cols >= 8;
    return {
      width: chair ? Math.min(186, 96 + 14 * row.cols) : Math.min(380, 90 + row.cols * 30),
      seat: chair ? 0.56 : 0.52, bed: 0.46, pillow: 0.22,
      seats: !bed && !chair && wide ? 2 : 1,
      sit: true, sleep: bed || (!chair && wide), verified: false,
    };
  }

  function item(raw, room) {
    const tune = room?.tuning?.find(t => t.id === raw.id);
    return { ...profile(raw), ...raw, ...tune };
  }

  function dimensions(row, scale = 1) {
    const ratio = row.ratio > 0 ? row.ratio : 1;
    const width = Math.min(row.width * scale, 260 * ratio);
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(width / ratio)) };
  }

  function slots(row) {
    return row.seats === 2 ? [0.28, 0.72] : [row.center ?? 0.5];
  }

  return { defaults, fixedEnabled, preferences, profile, item, dimensions, slots };
})();
if (typeof module !== 'undefined') module.exports = Furniture;
