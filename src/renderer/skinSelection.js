// Shared by the settings page and its Node tests. Only individual model IDs are persisted.
const skinSelection = {
  choose(group, currentId) {
    const { skins, matchedSkinId } = group;
    return skins.find(s => s.id === matchedSkinId)
      || skins.find(s => s.id === currentId)
      || skins.find(s => s.downloaded && s.isDefault)
      || skins.find(s => s.downloaded)
      || skins.find(s => s.isDefault)
      || skins[0];
  },

  adjacent(skins, currentId, delta) {
    const index = skins.findIndex(s => s.id === currentId);
    return skins[(index + delta + skins.length) % skins.length];
  },

  async deploy(skin, api) {
    if (skin.unavailable) throw new Error('该单位暂无可用素材');
    if (!skin.downloaded) {
      const result = await api.downloadOperator(skin.id);
      if (result?.canceled) return null;
      if (!result?.ok) throw new Error(result?.error || '下载失败，请切换下载源重试');
    }
    return api.updateConfig({ operatorId: skin.id });
  },
};

if (typeof module !== 'undefined') module.exports = skinSelection;
