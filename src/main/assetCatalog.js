const fs = require('fs');
const path = require('path');

class AssetCatalog {
  /**
   * Read-only index over ArkPets models_data.json and Spine asset directories.
   * @param {string} arkPetsRoot
   */
  constructor(arkPetsRoot) {
    this.arkPetsRoot = path.resolve(arkPetsRoot || 'E:\\Software4\\ArkPets');
    this.storageDirectory = {
      Operator: 'models',
      Enemy: 'models_enemies',
      DynIllust: 'models_illust',
    };
    this.items = [];
    this.byId = new Map();
    this.load();
  }

  setRoot(arkPetsRoot) {
    this.arkPetsRoot = path.resolve(arkPetsRoot);
    this.load();
  }

  load() {
    this.items = [];
    this.byId.clear();

    const metaPath = path.join(this.arkPetsRoot, 'models_data.json');
    if (!fs.existsSync(metaPath)) {
      return;
    }

    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (raw.storageDirectory && typeof raw.storageDirectory === 'object') {
      this.storageDirectory = { ...this.storageDirectory, ...raw.storageDirectory };
    }

    const data = raw.data || {};
    for (const [id, entry] of Object.entries(data)) {
      const type = entry.type || 'Operator';
      if (type !== 'Operator' && type !== 'Enemy') {
        continue;
      }
      const subDir = this.storageDirectory[type] || 'models';
      const modelDir = path.join(this.arkPetsRoot, subDir, id);
      const assetList = entry.assetList || {};
      const pickFirst = (v) => (Array.isArray(v) ? v[0] : v);
      const atlasFile = pickFirst(assetList['.atlas']);
      const atlasStem = typeof atlasFile === 'string' ? atlasFile.replace(/\.atlas$/i, '') : '';
      const skelCandidates = Array.isArray(assetList['.skel']) ? assetList['.skel'] : [assetList['.skel']];
      const skelFile =
        skelCandidates.find((f) => typeof f === 'string' && f === `${atlasStem}.skel`) ||
        skelCandidates.find((f) => typeof f === 'string');
      const pngCandidates = Array.isArray(assetList['.png']) ? assetList['.png'] : [assetList['.png']];
      const pngFile = pngCandidates.find((f) => typeof f === 'string');

      if (!atlasFile || !skelFile || !pngFile) continue;

      const skelPath = path.join(modelDir, skelFile);
      const atlasPath = path.join(modelDir, atlasFile);
      const pngPath = path.join(modelDir, pngFile);

      if (!fs.existsSync(skelPath) || !fs.existsSync(atlasPath) || !fs.existsSync(pngPath)) {
        continue;
      }

      const item = {
        id,
        assetId: entry.assetId || id,
        type,
        name: entry.name || id,
        appellation: entry.appellation || '',
        skinGroupName: entry.skinGroupName || '默认服装',
        sortTags: Array.isArray(entry.sortTags) ? entry.sortTags : [],
        modelDir,
        skelFile,
        atlasFile,
        pngFile,
        skelPath,
        atlasPath,
        pngPath,
      };
      this.items.push(item);
      this.byId.set(id, item);
    }
  }

  search(query = '', limit = 120, tagFilter = 'ALL') {
    const q = String(query || '').trim().toLowerCase();
    const matched = this.items.filter((item) => {
      if (tagFilter && tagFilter !== 'ALL') {
        const hasTag = item.sortTags.includes(tagFilter) || item.type === tagFilter;
        if (!hasTag) return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.appellation.toLowerCase().includes(q) ||
        item.skinGroupName.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });

    return matched.slice(0, limit).map((item) => ({
      id: item.id,
      type: item.type,
      name: item.name,
      appellation: item.appellation,
      skinGroupName: item.skinGroupName,
      sortTags: item.sortTags,
    }));
  }

  getOperatorAssets(id) {
    const item = this.byId.get(id) || this.byId.get('002_amiya') || this.items[0];
    if (!item) return null;
    return {
      id: item.id,
      name: item.name,
      appellation: item.appellation,
      skinGroupName: item.skinGroupName,
      modelDir: item.modelDir,
      skelPath: item.skelPath,
      atlasPath: item.atlasPath,
      pngPath: item.pngPath,
      skelFile: item.skelFile,
      atlasFile: item.atlasFile,
      pngFile: item.pngFile,
    };
  }
}

module.exports = { AssetCatalog };
