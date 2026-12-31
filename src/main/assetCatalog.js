const fs = require('fs');
const path = require('path');

const { createHash } = require('node:crypto');
const { localAssetPath, modelFiles, resolveModelDir, validatedSize } = require('./assetValidation');

// Only read whole files for size collisions. Keep roles and page order distinct.
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function label(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function fingerprint(item) {
  try {
    return item.allFiles.map(file => digest(fs.readFileSync(localAssetPath(item.modelDir, file)))).join(':');
  } catch {
    return item; // Never collapse a model that could not be compared.
  }
}

// A full library contains thousands of skins. Keep one validated directory
// and the filenames, and join paths only for models actually being read.
class ModelEntry {
  get skelPath() { return localAssetPath(this.modelDir, this.skelFile); }
  get atlasPath() { return localAssetPath(this.modelDir, this.atlasFile); }
  get pngPath() { return localAssetPath(this.modelDir, this.pngFile); }
}

class AssetCatalog {
  /**
   * Read-only index over ArkPets / Ark-Models models_data.json and local Spine files.
   * Supports both fully local folders and on-demand cloud-cached directories.
   * @param {string} arkPetsRoot
   */
  constructor(arkPetsRoot = '') {
    this.arkPetsRoot = arkPetsRoot ? path.resolve(arkPetsRoot) : '';
    this.generation = 0;
    this.hasIndex = false;
    this.versionDesc = '';
    this.items = [];
    this.byId = new Map();
    this.groupById = new Map();
    this.load();
  }

  setRoot(arkPetsRoot) {
    this.arkPetsRoot = arkPetsRoot ? path.resolve(arkPetsRoot) : '';
    this.generation++;
    this.load();
  }

  // Spine derives atlas and image links relative to the skeleton. Changing
  // only its query string leaves child assets cached under the old URLs.
  modelUrl(id, file) {
    return ['arkpet://model', this.generation, encodeURIComponent(id), encodeURIComponent(file)].join('/');
  }

  parseModelPath(pathname) {
    const [generation, id, ...files] = pathname.split('/').filter(Boolean);
    if (generation !== String(this.generation) || !id || !files.length) return null;
    return { operatorId: decodeURIComponent(id), fileName: decodeURIComponent(files.join('/')) };
  }

  _checkEntryDownloaded(item) {
    this.fingerprints.delete(item);
    this.sizeKeys.delete(item);
    const sizes = [];
    for (const file of item.allFiles) {
      const size = validatedSize(localAssetPath(item.modelDir, file));
      if (!size) return false;
      sizes.push(size);
    }
    this.sizeKeys.set(item, item.fileRoles + ':' + sizes.join(':'));
    return sizes.length > 0;
  }

  _candidates() {
    const sizes = new Map();
    for (const [item, key] of this.sizeKeys) {
      if (!sizes.has(key)) sizes.set(key, []);
      sizes.get(key).push(item);
    }
    return [...sizes.values()].filter(items => items.length > 1);
  }

  // IPC requests share one scan. Yield between small batches, and discard
  // stale results if a single download or a root change invalidates the scan.
  async prepareModels() {
    while (!this.duplicates) {
      this.pendingScan ??= this._scanModels();
      await this.pendingScan;
    }
  }

  async _scanModels() {
    const scan = this.sizeKeys;
    const revision = this.revision;
    const pending = this._candidates().flat().filter(item => !this.fingerprints.has(item));
    for (let i = 0; i < pending.length; i += 4) {
      const batch = pending.slice(i, i + 4);
      const hashes = await Promise.all(batch.map(async item => {
        try {
          const parts = [];
          for (const file of item.allFiles) {
            parts.push(digest(await fs.promises.readFile(localAssetPath(item.modelDir, file))));
          }
          return parts.join(':');
        } catch {
          return item;
        }
      }));
      if (this.sizeKeys !== scan || this.revision !== revision) return;
      batch.forEach((item, j) => this.fingerprints.set(item, hashes[j]));
    }
    this._duplicates();
  }

  _duplicates() {
    if (this.duplicates) return this.duplicates;
    const duplicates = new Map();
    for (const candidates of this._candidates()) {
      const matches = new Map();
      for (const item of candidates) {
        if (!this.fingerprints.has(item)) this.fingerprints.set(item, fingerprint(item));
        const hash = this.fingerprints.get(item);
        if (!matches.has(hash)) matches.set(hash, []);
        matches.get(hash).push(item);
      }
      for (const same of matches.values()) {
        if (same.length > 1) for (const item of same) duplicates.set(item, same);
      }
    }
    this.duplicates = duplicates;
    return duplicates;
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
    this.pendingScan = null;
    this.revision = 0;
    this.sizeKeys = new Map();
    this.fingerprints = new Map();
    this.duplicates = null;
    this.defaultPma = false;
    this.items = [];
    this.byId.clear();
    this.groupById.clear();
    this.groups = [];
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
      raw = JSON.parse(fs.readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      return;
    }

    const data = raw?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    this.storageDirectory = { Operator: 'models', Enemy: 'models_enemies', DynIllust: 'models_illust', ...raw.storageDirectory };
    this.versionDesc = typeof raw.gameDataVersionDescription === 'string'
      ? raw.gameDataVersionDescription.replace(/\s+/g, ' ').trim()
      : '';
    this.hasIndex = true;
    // Ark-Models standardized exports on premultiplied textures in March 2025.
    // Unknown libraries retain Pixi's default unless a page declares its mode.
    const date = this.versionDesc.match(/\bDate:\s*(\d{4}-\d{2}-\d{2})\b/i);
    this.defaultPma = Array.isArray(raw.arkPetsCompatibility) &&
      /\bProducer:\s*ArkUnpacker\b/i.test(this.versionDesc) && (date?.[1] ?? '') >= '2025-03-01';

    const dirCache = new Map();
    const getDirSet = (subDir) => {
      if (!dirCache.has(subDir)) {
        dirCache.set(subDir, this._listExistingDirs(subDir));
      }
      return dirCache.get(subDir);
    };

    const groupItems = [];
    for (const [id, entry] of Object.entries(data)) {
      if (!entry || typeof entry !== 'object') continue;
      const type = entry.type || 'Operator';
      if (type !== 'Operator' && type !== 'Enemy') {
        continue;
      }
      const subDir = this.storageDirectory[type] || (type === 'Enemy' ? 'models_enemies' : 'models');
      let modelDir, files;
      try {
        modelDir = resolveModelDir(this.arkPetsRoot, subDir, id);
        files = modelFiles(entry.assetList || {});
      } catch {
        continue;
      }
      const { atlas: atlasFiles, skeleton: skelFiles, png: pngFiles } = files;

      const atlasFile = atlasFiles[0];
      const atlasStem = atlasFile ? atlasFile.replace(/\.atlas$/i, '') : '';
      const skelFile =
        skelFiles.find((f) => f === `${atlasStem}.skel` || f === `${atlasStem}.json` || f === atlasStem) ||
        skelFiles[0];
      const pngFile = pngFiles[0];

      // Some enemies are catalog-only. Never feed incomplete records to the downloader.
      const unavailable = !files.complete;
      if (unavailable && type !== 'Enemy') continue;

      const item = Object.assign(new ModelEntry(), {
        id,
        assetId: entry.assetId || id,
        type,
        subDir,
        name: label(entry.name, id),
        appellation: label(entry.appellation),
        skinGroupId: label(entry.skinGroupId),
        isDefault: entry.skinGroupId === 'DEFAULT' || entry.style === 'BuildingDefault' ||
          !(Array.isArray(entry.sortTags) && entry.sortTags.includes('Skinned')),
        skinGroupName: label(entry.skinGroupName, '默认服装'),
        sortTags: Array.isArray(entry.sortTags) ? entry.sortTags.filter(tag => typeof tag === 'string') : [],
        unavailable,
        downloaded: false,
      });
      groupItems.push(item);
      if (unavailable) continue;
      const allFiles = Array.from(new Set([...atlasFiles, ...skelFiles, ...pngFiles]));
      Object.assign(item, {
        modelDir, skelFile, atlasFile, pngFile, allFiles,
        fileRoles: [atlasFiles.length, skelFiles.length, pngFiles.length, skelFiles.indexOf(skelFile)].join(':'),
      });
      item.downloaded = getDirSet(subDir).has(id) && this._checkEntryDownloaded(item);
      this.items.push(item);
      this.byId.set(id, item);
    }
    this._indexGroups(groupItems);
  }

  _indexGroups(groupItems) {
    const groups = new Map();
    for (const item of groupItems) {
      const key = item.type === 'Operator' ? 'op:' + item.name : 'enemy:' + item.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const skins of groups.values()) {
      // Stable partition: keep catalog order within both default and costume sets.
      skins.sort((a, b) => Number(b.skinGroupId === 'DEFAULT') - Number(a.skinGroupId === 'DEFAULT')
        || Number(b.isDefault) - Number(a.isDefault));
      const first = skins[0];
      const labels = new Set();
      const group = {
        id: first.id, name: first.name, type: first.type, appellation: first.appellation,
        sortTags: [...new Set(skins.flatMap(s => s.sortTags))], skins,
      };
      for (const skin of skins) {
        let label = skin.skinGroupName;
        if (labels.has(label)) {
          const suffix = skin.skinGroupId === 'ILLUST_2' ? '升变' : skin.skinGroupId || skin.id;
          label += ' · ' + suffix;
          if (labels.has(label)) label += ' · ' + skin.id;
        }
        skin.skinLabel = label;
        labels.add(label);
        this.groupById.set(skin.id, group);
      }
      this.groups.push(group);
    }
  }

  _groupView(group, matchedSkinId, skins = group.skins) {
    const { id, name, type, appellation, sortTags } = group;
    const downloadedCount = skins.filter(s => s.downloaded).length;
    return {
      id, name, type, appellation, sortTags, downloadedCount, downloaded: downloadedCount > 0, matchedSkinId,
      skins: skins.map(({ id, skinLabel, skinGroupName, isDefault, downloaded, unavailable }) =>
        ({ id, skinLabel, skinGroupName, isDefault, downloaded, unavailable })),
    };
  }

  getOperatorGroup(id) {
    const group = this.groupById.get(id);
    if (!group) return null;
    if (group.skins.length === 1) return this._groupView(group);
    const chosen = this._chooseModels(group.skins, id);
    return this._groupView(group, undefined, group.skins.filter(s => chosen.has(s)));
  }

  // Filter first so alternate names, IDs and tags remain searchable.
  _chooseModels(items, preferredId) {
    const duplicates = this._duplicates();
    const chosen = new Map();
    for (const item of items) {
      const key = duplicates.get(item) || item;
      if (!chosen.has(key) || item.id === preferredId) chosen.set(key, item);
    }
    return new Set(chosen.values());
  }

  searchGroups(query = '', limit = Infinity, tagFilter = 'ALL', currentId) {
    const q = String(query || '').trim().toLowerCase();
    const matches = value => value.toLowerCase().includes(q);
    const results = [];
    for (const group of this.groups) {
      const { skins, type, sortTags } = group;
      if (tagFilter === 'Downloaded') {
        if (!skins.some(s => s.downloaded)) continue;
      } else if (tagFilter === 'Skinned') {
        if (type !== 'Operator' || (skins.length < 2 && !sortTags.includes('Skinned'))) continue;
      } else if (tagFilter && tagFilter !== 'ALL' && tagFilter !== type && !sortTags.includes(tagFilter)) {
        continue;
      }

      let matchedSkinId;
      if (q && !matches(group.name) && !skins.some(s => matches(s.appellation))) {
        const hit = skins.find(s => s.id.toLowerCase() === q)
          || skins.find(s => s.skinLabel.toLowerCase() === q)
          || skins.find(s => matches(s.skinGroupName) || matches(s.skinLabel) || matches(s.id));
        if (!hit) continue;
        matchedSkinId = hit.id;
      }
      results.push({ group, matchedSkinId });
    }
    const preferred = results.find(r => r.matchedSkinId?.toLowerCase() === q)?.matchedSkinId
      || results.find(r => r.matchedSkinId)?.matchedSkinId || currentId;
    const chosen = this._chooseModels(results.flatMap(r => r.group.skins), preferred);
    const views = [];
    for (const { group, matchedSkinId } of results) {
      const skins = group.skins.filter(s => chosen.has(s));
      if (!skins.length) continue;
      const view = this._groupView(group, matchedSkinId, skins);
      const aliases = skins.flatMap(s => (this.duplicates.get(s) || []).filter(a => a !== s));
      if (aliases.length) view.aliases = aliases.map(a => ({ name: a.name, id: a.id }));
      views.push(view);
    }
    if (!q) views.sort((a, b) => Number(b.downloaded) - Number(a.downloaded));
    return views.slice(0, limit);
  }

  refreshEntryStatus(id) {
    const item = this.byId.get(id);
    if (!item) return false;
    this.revision++;
    this.pendingScan = null;
    this.duplicates = null;
    item.downloaded = this._checkEntryDownloaded(item);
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
      indexedCount: this.groupById.size,
      operatorCount: this.groups.filter(g => g.type === 'Operator').length,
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

    return [...this._chooseModels(matched)].slice(0, limit).map((item) => ({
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
function rewriteAtlasTextureUrls(atlasText, defaultPma = false) {
  let text = String(atlasText || '');
  if (defaultPma) {
    // Only inspect page headers. A blank line separates successive Spine pages.
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if ((i && lines[i - 1].trim()) || !/\.png\s*$/i.test(lines[i])) continue;
      let j = i + 1;
      while (j < lines.length && /^\s*[\w-]+:/.test(lines[j])) {
        if (/^\s*pma:/i.test(lines[j])) break;
        j++;
      }
      if (!/^\s*pma:/i.test(lines[j] || '')) {
        lines[i] += '\npma: true' + (lines[i].endsWith('\r') ? '\r' : '');
      }
    }
    text = lines.join('\n');
  }
  return text.replace(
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

/**
 * Peeks the leading bytes of a Spine skeleton file to distinguish Spine JSON ("{...")
 * from Spine binary (".skel"), even when the file on disk has no extension.
 */
function detectSkeletonFormat(skelPath) {
  let fd;
  try {
    fd = fs.openSync(skelPath, 'r');
    const buf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, buf, 0, 64, 0);
    const head = buf.slice(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    return head.startsWith('{') ? 'json' : 'skel';
  } catch {
    return 'skel';
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
}

/**
 * Ensures the URL filename served to pixi-spine ends with ".json" for JSON skeletons
 * and ".skel" for binary skeletons so PIXI.Assets selects the right Spine parser.
 */
function resolveVirtualSkeletonFile(skelFile, skelPath) {
  const name = String(skelFile || '');
  if (!name) return name;
  const fmt = detectSkeletonFormat(skelPath);
  if (fmt === 'json') {
    return /\.json$/i.test(name) ? name : `${name.replace(/\.skel$/i, '')}.json`;
  }
  return /\.skel$/i.test(name) ? name : `${name.replace(/\.json$/i, '')}.skel`;
}

/**
 * Resolves a requested arkpet:// filename within assets.modelDir, mapping virtual ".json"/".skel"
 * skeleton URLs back to extensionless or misnamed skeleton files on disk while blocking traversal.
 */
function resolveAssetFilePath(assets, requestedFileName) {
  if (!assets || !assets.modelDir || !requestedFileName) return null;
  const rootDir = path.resolve(assets.modelDir);
  const isInsideRoot = (candidate) => {
    const rel = path.relative(rootDir, candidate);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };

  const directPath = path.resolve(rootDir, requestedFileName);
  if (!isInsideRoot(directPath)) {
    return { forbidden: true };
  }
  const indexed = assets.allFiles || [assets.skelFile, assets.atlasFile, assets.pngFile];
  const localPath = indexed.includes(requestedFileName)
    ? localAssetPath(rootDir, requestedFileName) : directPath;
  if (fs.existsSync(localPath)) {
    return {
      targetPath: localPath,
      contentType: /\.json$/i.test(requestedFileName) ? 'application/json; charset=utf-8' : null,
    };
  }

  if (/\.(json|skel)$/i.test(requestedFileName)) {
    const bareName = requestedFileName.replace(/\.(json|skel)$/i, '');
    const barePath = path.resolve(rootDir, bareName);
    if (isInsideRoot(barePath) && fs.existsSync(barePath)) {
      return {
        targetPath: barePath,
        contentType: /\.json$/i.test(requestedFileName) ? 'application/json; charset=utf-8' : null,
      };
    }
    if (assets.skelPath && fs.existsSync(assets.skelPath) && isInsideRoot(path.resolve(assets.skelPath))) {
      const skelStem = String(assets.skelFile || '').replace(/\.(json|skel)$/i, '');
      const atlasStem = String(assets.atlasFile || '').replace(/\.atlas$/i, '');
      if (bareName === skelStem || (atlasStem && bareName === atlasStem)) {
        return {
          targetPath: path.resolve(assets.skelPath),
          contentType: /\.json$/i.test(requestedFileName) ? 'application/json; charset=utf-8' : null,
        };
      }
    }
  }

  return null;
}

module.exports = {
  AssetCatalog,
  rewriteAtlasTextureUrls,
  detectSkeletonFormat,
  resolveVirtualSkeletonFile,
  resolveAssetFilePath,
};
