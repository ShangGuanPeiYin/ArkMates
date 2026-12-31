// Shared by the settings preview, the main-process seat allocator and the pet view.
// A catalog row contains only metadata. Image URLs always come from the local library.
const Furniture = (() => {
  const defaults = Object.freeze({
    enabled: false, mode: 'follow', sit: 'random', sleep: 'random', scale: 1, opacity: 1, mirror: true,
  });

  function preferences(config, petId = config.activePetId) {
    const pet = config.pets?.find(p => p.id === petId);
    const local = pet?.furniture ?? (petId === config.activePetId ? config.furniture : null);
    return { ...defaults, ...config.furnitureDefaults, ...local };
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
      sit: true, sleep: bed || (!chair && wide),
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
    return row.seats === 2 ? [0.28, 0.72] : [0.5];
  }

  return { defaults, preferences, profile, item, dimensions, slots };
})();
if (typeof module !== 'undefined') module.exports = Furniture;
