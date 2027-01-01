const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const { BOOTSTRAP_SCHEMA, SHA256_RE, readRuntimeManifest } = require('./runtimeManifest');

const GLOBAL_KEY = '__arkmatesRuntime';
const INCREMENTAL_DIR = 'incremental';
const ACTIVE_FILE = 'active.json';
const MAX_BOOT_ATTEMPTS = 2;

function incrementalRoot(userDataDir) {
  return path.join(userDataDir, INCREMENTAL_DIR);
}

function activeFilePath(userDataDir) {
  return path.join(incrementalRoot(userDataDir), ACTIVE_FILE);
}

function resolveContained(rootDir, relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0')) return null;
  const normalized = relPath.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;
  const root = path.resolve(rootDir);
  const full = path.resolve(root, normalized);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

function readActiveRecord(userDataDir) {
  try {
    return JSON.parse(fs.readFileSync(activeFilePath(userDataDir), 'utf8'));
  } catch {
    return null;
  }
}

function writeActiveRecord(userDataDir, record) {
  const file = activeFilePath(userDataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!record) {
    fs.rmSync(file, { force: true });
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function validateActiveEntry(entry, rootDir, builtin) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (entry.schema !== BOOTSTRAP_SCHEMA) return null;
  if (typeof entry.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(entry.version) || semver.valid(entry.version) !== entry.version) {
    return null;
  }
  if (!semver.gt(entry.version, builtin.version)) return null;
  if (entry.runtimeHash !== builtin.runtimeHash) return null;
  if (typeof entry.assetsHash !== 'string' || !SHA256_RE.test(entry.assetsHash)) return null;
  const appDir = resolveContained(rootDir, entry.appRel);
  if (!appDir) return null;
  const entryFile = path.join(appDir, 'src', 'main', 'index.js');
  if (!fs.existsSync(entryFile)) return null;
  let resourcesDir = null;
  if (entry.assetsHash !== builtin.assetsHash) {
    if (!entry.assetsRel) return null;
    resourcesDir = resolveContained(rootDir, entry.assetsRel);
    if (!resourcesDir || !fs.existsSync(path.join(resourcesDir, 'assets'))) return null;
  }
  return {
    schema: BOOTSTRAP_SCHEMA,
    version: entry.version,
    runtimeHash: entry.runtimeHash,
    assetsHash: entry.assetsHash,
    appRel: entry.appRel,
    assetsRel: entry.assetsRel || null,
    appDir,
    entryFile,
    resourcesDir,
    bootAttempts: Number.isSafeInteger(entry.bootAttempts) && entry.bootAttempts >= 0 ? entry.bootAttempts : 0,
    previous: entry.previous && typeof entry.previous === 'object' ? entry.previous : null,
  };
}

function pruneStaleOverlays(userDataDir, activeRecord) {
  const root = incrementalRoot(userDataDir);
  const keepAppDirs = new Set();
  const keepAssetsDirs = new Set();
  for (const item of [activeRecord, activeRecord?.previous]) {
    if (!item) continue;
    const appDir = item.appRel ? resolveContained(root, item.appRel) : null;
    if (appDir) keepAppDirs.add(path.dirname(appDir)); // versions/vX.Y.Z
    const assetsDir = item.assetsRel ? resolveContained(root, item.assetsRel) : null;
    if (assetsDir) keepAssetsDirs.add(assetsDir);
  }
  const versionsDir = path.join(root, 'versions');
  if (fs.existsSync(versionsDir)) {
    for (const entry of fs.readdirSync(versionsDir)) {
      const full = path.join(versionsDir, entry);
      if (!keepAppDirs.has(path.resolve(full))) {
        try { fs.rmSync(full, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  }
  const assetsRoot = path.join(root, 'assets');
  if (fs.existsSync(assetsRoot)) {
    for (const entry of fs.readdirSync(assetsRoot)) {
      const full = path.join(assetsRoot, entry);
      if (!keepAssetsDirs.has(path.resolve(full))) {
        try { fs.rmSync(full, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  }
  const tmpRoot = path.join(root, 'tmp');
  if (fs.existsSync(tmpRoot)) {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Activate a verified staged incremental update by atomically updating `active.json`.
 */
function activateStagedUpdate({ userDataDir, version, runtimeHash, assetsHash, appRel, assetsRel }) {
  const root = incrementalRoot(userDataDir);
  const appDir = resolveContained(root, appRel);
  if (!appDir || !fs.existsSync(path.join(appDir, 'src', 'main', 'index.js'))) {
    throw new Error('待激活的增量更新文件不存在');
  }
  if (assetsRel) {
    const assetsRoot = resolveContained(root, assetsRel);
    if (!assetsRoot || !fs.existsSync(path.join(assetsRoot, 'assets'))) {
      throw new Error('待激活的增量资源目录不存在');
    }
  }
  const current = readActiveRecord(userDataDir);
  let previous = null;
  if (current && current.schema === BOOTSTRAP_SCHEMA && current.runtimeHash === runtimeHash) {
    if (current.version !== version) {
      previous = {
        schema: BOOTSTRAP_SCHEMA,
        version: current.version,
        runtimeHash: current.runtimeHash,
        assetsHash: current.assetsHash,
        appRel: current.appRel,
        assetsRel: current.assetsRel || null,
        bootAttempts: 0,
      };
    } else if (current.previous && typeof current.previous === 'object') {
      previous = current.previous;
    }
  }
  const next = {
    schema: BOOTSTRAP_SCHEMA,
    version,
    runtimeHash,
    assetsHash,
    appRel,
    assetsRel: assetsRel || null,
    bootAttempts: 0,
    ...(previous ? { previous } : {}),
  };
  writeActiveRecord(userDataDir, next);
  return next;
}

/**
 * Resolve which entry point (`./index` or a staged overlay) should boot,
 * enforcing compatibility checks and automatic crash rollback.
 */
function resolveBootstrap({
  packaged,
  userDataDir,
  resourcesDir,
  baseAppDir,
  baseVersion,
  builtinManifest = readRuntimeManifest(resourcesDir),
  loadEntry,
  registerBaseNodeModules,
}) {
  const baseState = {
    packaged: !!packaged,
    isOverlay: false,
    version: builtinManifest?.version || baseVersion,
    baseVersion: builtinManifest?.version || baseVersion,
    runtimeHash: builtinManifest?.runtimeHash || '',
    baseAssetsHash: builtinManifest?.assetsHash || '',
    assetsHash: builtinManifest?.assetsHash || '',
    baseResourcesDir: resourcesDir || '',
    resourcesDir: resourcesDir || '',
    userDataDir: userDataDir || '',
    appDir: baseAppDir || '',
  };

  if (!packaged || !builtinManifest || !userDataDir) {
    globalThis[GLOBAL_KEY] = baseState;
    loadEntry(path.join(baseAppDir, 'src', 'main', 'index.js'));
    return baseState;
  }

  const root = incrementalRoot(userDataDir);
  const rawActive = readActiveRecord(userDataDir);
  let candidate = validateActiveEntry(rawActive, root, builtinManifest);

  if (rawActive && !candidate) {
    // Base runtime changed or user installed a newer full package; retire obsolete overlay.
    writeActiveRecord(userDataDir, null);
    pruneStaleOverlays(userDataDir, null);
  } else if (candidate && candidate.bootAttempts >= MAX_BOOT_ATTEMPTS) {
    // Previous boot attempts crashed before markBootHealthy(); roll back cleanly.
    const fallback = candidate.previous ? validateActiveEntry({ ...candidate.previous, bootAttempts: 0 }, root, builtinManifest) : null;
    if (fallback) {
      writeActiveRecord(userDataDir, {
        schema: BOOTSTRAP_SCHEMA,
        version: fallback.version,
        runtimeHash: fallback.runtimeHash,
        assetsHash: fallback.assetsHash,
        appRel: fallback.appRel,
        assetsRel: fallback.assetsRel,
        bootAttempts: 0,
      });
      candidate = fallback;
    } else {
      writeActiveRecord(userDataDir, null);
      candidate = null;
    }
  }

  if (candidate) {
    const nextRecord = {
      schema: BOOTSTRAP_SCHEMA,
      version: candidate.version,
      runtimeHash: candidate.runtimeHash,
      assetsHash: candidate.assetsHash,
      appRel: candidate.appRel,
      assetsRel: candidate.assetsRel,
      bootAttempts: candidate.bootAttempts + 1,
      ...(candidate.previous ? { previous: candidate.previous } : {}),
    };
    writeActiveRecord(userDataDir, nextRecord);

    const overlayState = {
      ...baseState,
      isOverlay: true,
      version: candidate.version,
      assetsHash: candidate.assetsHash,
      resourcesDir: candidate.resourcesDir || resourcesDir,
      appDir: candidate.appDir,
    };
    globalThis[GLOBAL_KEY] = overlayState;
    registerBaseNodeModules?.(path.join(baseAppDir, 'node_modules'));
    try {
      loadEntry(candidate.entryFile);
      return overlayState;
    } catch (error) {
      console.error('增量更新版本启动失败，自动回滚到内置版本:', error);
      const fallback = candidate.previous ? validateActiveEntry({ ...candidate.previous, bootAttempts: 0 }, root, builtinManifest) : null;
      if (fallback) {
        writeActiveRecord(userDataDir, {
          schema: BOOTSTRAP_SCHEMA,
          version: fallback.version,
          runtimeHash: fallback.runtimeHash,
          assetsHash: fallback.assetsHash,
          appRel: fallback.appRel,
          assetsRel: fallback.assetsRel,
          bootAttempts: 0,
        });
      } else {
        writeActiveRecord(userDataDir, null);
      }
      globalThis[GLOBAL_KEY] = baseState;
      loadEntry(path.join(baseAppDir, 'src', 'main', 'index.js'));
      return baseState;
    }
  }

  globalThis[GLOBAL_KEY] = baseState;
  loadEntry(path.join(baseAppDir, 'src', 'main', 'index.js'));
  return baseState;
}

function getRuntimeContext() {
  return globalThis[GLOBAL_KEY] || null;
}

function getEffectiveVersion(app) {
  const ctx = getRuntimeContext();
  if (ctx?.version) return ctx.version;
  return app?.getVersion?.() || require('../../package.json').version;
}

function getBuiltinResourcesDir(app) {
  const ctx = getRuntimeContext();
  if (ctx?.resourcesDir) return ctx.resourcesDir;
  return app?.isPackaged ? process.resourcesPath : (app?.getAppPath?.() || path.resolve(__dirname, '../..'));
}

function getBuiltinAssetsDir(app) {
  return path.join(getBuiltinResourcesDir(app), 'assets');
}

function getLocalRuntime(app) {
  const ctx = getRuntimeContext();
  if (ctx?.runtimeHash) {
    return {
      version: ctx.version,
      baseVersion: ctx.baseVersion,
      runtimeHash: ctx.runtimeHash,
      baseAssetsHash: ctx.baseAssetsHash || ctx.assetsHash,
      assetsHash: ctx.assetsHash,
      isOverlay: ctx.isOverlay,
    };
  }
  if (!app?.isPackaged || !process.resourcesPath) return null;
  const manifest = readRuntimeManifest(process.resourcesPath);
  if (!manifest) return null;
  return {
    version: manifest.version,
    baseVersion: manifest.version,
    runtimeHash: manifest.runtimeHash,
    baseAssetsHash: manifest.assetsHash,
    assetsHash: manifest.assetsHash,
    isOverlay: false,
  };
}

function markBootHealthy(userDataDir = getRuntimeContext()?.userDataDir) {
  if (!userDataDir) return;
  const current = readActiveRecord(userDataDir);
  if (current && current.bootAttempts > 0) {
    writeActiveRecord(userDataDir, { ...current, bootAttempts: 0 });
  }
  pruneStaleOverlays(userDataDir, current);
}

module.exports = {
  GLOBAL_KEY,
  INCREMENTAL_DIR,
  ACTIVE_FILE,
  MAX_BOOT_ATTEMPTS,
  incrementalRoot,
  activeFilePath,
  resolveContained,
  readActiveRecord,
  writeActiveRecord,
  activateStagedUpdate,
  resolveBootstrap,
  getRuntimeContext,
  getEffectiveVersion,
  getBuiltinResourcesDir,
  getBuiltinAssetsDir,
  getLocalRuntime,
  markBootHealthy,
};
