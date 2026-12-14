// A newly opened settings window can load newer files than the resident main
// process. The preload alone cannot tell us which IPC handlers are registered.
function petSettings(cfg, api) {
  const selected = Array.isArray(cfg.pets) && cfg.pets.find(p => p.id === cfg.activePetId);
  const limit = typeof module !== 'undefined' ? require('../petLimit') : MAX_PETS;
  const canAdd = Boolean(selected && cfg.pets.length < limit);
  return {
    limit,
    selected,
    canAdd,
    slotNumber(pet) {
      return String(cfg.pets.indexOf(pet) + 1).padStart(2, '0');
    },
    async add(patch) {
      if (!selected) throw new Error('无法添加桌宠');
      if (!canAdd) throw new Error(`最多可部署 ${limit} 只桌宠`);
      return api.addPet(patch);
    },
    replace(patch) {
      return selected ? api.updatePet(selected.id, patch) : api.updateConfig(patch);
    },
    clickOverride(baseId) {
      if (!selected) return cfg.audio.perOperator[baseId];
      return selected.audio.followGlobal ? null : selected.audio;
    },
    saveClick(baseId, patch) {
      if (selected) return api.updatePet(selected.id, { audio: patch ?? { followGlobal: true } });
      return api.updateConfig({ audio: { perOperator: { [baseId]: patch } } });
    },
  };
}

if (typeof module !== 'undefined') module.exports = petSettings;
