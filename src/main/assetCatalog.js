const fs = require('fs');
const path = require('path');

function toFileArray(val) {
  if (Array.isArray(val)) return val.filter((v) => typeof v === 'string' && v.trim());
  if (typeof val === 'string' && val.trim()) return [val.trim()];
  return [];
}

class AssetCatalog {
  /**
   * Read-only index over ArkPets / Ark-Models models_data.json and local Spine files.
   * Supports both fully local folders and on-demand cloud-cached directories.
   * @param {string} arkPetsRoot
   */
  constructor(arkPetsRoot = '') {
    this.arkPetsRoot = arkPetsRoot ? path.resolve(arkPetsRoot) : '';
    this.storageDirectory = {
      Operator: 'models',
      Enemy: 'models_enemies',
      DynIllust: 'models_illust',
    };
    this.hasIndex = false;
    this.versionDesc = '';
    this.items = [];
    this.byId = new Map();
    this.load();
  }

  setRoot(arkPetsRoot) {
    this.arkPetsRoot = arkPetsRoot ? path.resolve(arkPetsRoot) : '';
    this.load();
  }

  _checkEntryDownloaded(modelDir, allFiles) {
    return allFiles.every((file) => fs.existsSync(path.join(modelDir, file)));
  }

  _listExistingDirs(subDir) {
    try {
      const full = path.join(this.arkPetsRoot, subDir);
      return new Set(fs.readdirSync(full));
    } catch {
      return new Set();
    }
  }

  load() {
    this.items = [];
    this.byId.clear();
    this.hasIndex = false;
    this.versionDesc = '';

    if (!this.arkPetsRoot) {
      return;
    }

    const metaPath = path.join(this.arkPetsRoot, 'models_data.json');
    if (!fs.existsSync(metaPath)) {
      return;
    }

    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      return;
    }

    if (raw.storageDirectory && typeof raw.storageDirectory === 'object') {
      this.storageDirectory = { ...this.storageDirectory, ...raw.storageDirectory };
    }
    this.versionDesc = typeof raw.gameDataVersionDescription === 'string'
      ? raw.gameDataVersionDescription.replace(/\s+/g, ' ').trim()
      : '';
    this.hasIndex = true;

    const dirCache = new Map();
    const getDirSet = (subDir) => {
      if (!dirCache.has(subDir)) {
        dirCache.set(subDir, this._listExistingDirs(subDir));
      }
      return dirCache.get(subDir);
    };

    const data = raw.data || {};
    for (const [id, entry] of Object.entries(data)) {
      const type = entry.type || 'Operator';
      if (type !== 'Operator' && type !== 'Enemy') {
        continue;
      }
      const subDir = this.storageDirectory[type] || (type === 'Enemy' ? 'models_enemies' : 'models');
      const modelDir = path.join(this.arkPetsRoot, subDir, id);
      const assetList = entry.assetList || {};

      const atlasFiles = toFileArray(assetList['.atlas']);
      const skelFiles = toFileArray(assetList['.skel']);
      const pngFiles = toFileArray(assetList['.png']);

      const atlasFile = atlasFiles[0];
      const atlasStem = atlasFile ? atlasFile.replace(/\.atlas$/i, '') : '';
      const skelFile = skelFiles.find((f) => f === `${atlasStem}.skel`) || skelFiles[0];
      const pngFile = pngFiles[0];

      if (!atlasFile || !skelFile || !pngFile) continue;

      const allFiles = Array.from(new Set([...atlasFiles, ...skelFiles, ...pngFiles]));
      const skelPath = path.join(modelDir, skelFile);
      const atlasPath = path.join(modelDir, atlasFile);
      const pngPath = path.join(modelDir, pngFile);
      const downloaded = getDirSet(subDir).has(id) && this._checkEntryDownloaded(modelDir, allFiles);

      const item = {
        id,
        assetId: entry.assetId || id,
        type,
        subDir,
        name: entry.name || id,
        appellation: entry.appellation || '',
        skinGroupName: entry.skinGroupName || '默认服装',
        sortTags: Array.isArray(entry.sortTags) ? entry.sortTags : [],
        modelDir,
        skelFile,
        atlasFile,
        pngFile,
        allFiles,
        skelPath,
        atlasPath,
        pngPath,
        downloaded,
      };
      this.items.push(item);
      this.byId.set(id, item);
    }
  }

  refreshEntryStatus(id) {
    const item = this.byId.get(id);
    if (!item) return false;
    item.downloaded = this._checkEntryDownloaded(item.modelDir, item.allFiles);
    return item.downloaded;
  }

  getCatalogMeta() {
    let downloadedCount = 0;
    for (const item of this.items) {
      if (item.downloaded) downloadedCount++;
    }
    return {
      root: this.arkPetsRoot,
      hasIndex: this.hasIndex,
      totalCount: this.items.length,
      downloadedCount,
      versionDesc: this.versionDesc,
    };
  }

  getEntry(id) {
    return this.byId.get(id) || null;
  }

  getAllEntries() {
    return this.items.slice();
  }

  search(query = '', limit = 120, tagFilter = 'ALL') {
    const q = String(query || '').trim().toLowerCase();
    const matched = this.items.filter((item) => {
      if (tagFilter === 'Downloaded') {
        if (!item.downloaded) return false;
      } else if (tagFilter && tagFilter !== 'ALL') {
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

    // Put locally ready operators first when browsing without a search query
    if (!q) {
      matched.sort((a, b) => Number(b.downloaded) - Number(a.downloaded));
    }

    return matched.slice(0, limit).map((item) => ({
      id: item.id,
      type: item.type,
      name: item.name,
      appellation: item.appellation,
      skinGroupName: item.skinGroupName,
      sortTags: item.sortTags,
      downloaded: item.downloaded,
    }));
  }

  getOperatorAssets(id) {
    const pick = (candidate) => (candidate && candidate.downloaded ? candidate : null);
    const exact = this.byId.get(id);
    const item =
      pick(exact) ||
      pick(this.byId.get('002_amiya')) ||
      this.items.find((x) => x.downloaded) ||
      null;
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
      downloaded: item.downloaded,
    };
  }
}

/**
 * URL-encodes special characters (#, ?, spaces) on texture page lines inside a Spine .atlas file
 * so PIXI/pixi-spine does not truncate skin filenames like "char_4064_mlynar_epoque#28.png" at "#".
 */
function rewriteAtlasTextureUrls(atlasText) {
  return String(atlasText || '').replace(
    /^([^\r\n:]+\.(?:png|webp|jpe?g))(\r?)$/gim,
    (_m, fileName, cr) => {
      const encoded = fileName
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      return `${encoded}${cr}`;
    },
  );
}

module.exports = { AssetCatalog, rewriteAtlasTextureUrls };
