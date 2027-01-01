const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const semver = require('semver');
const { BOOTSTRAP_SCHEMA, SHA256_RE, readRuntimeManifest, verifyAppTree, verifyAssetsTree } = require('./runtimeManifest');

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
  try { return checkedPath(rootDir, relPath); }
  catch { return null; }
}

function checkedPath(rootDir, relPath) {
  if (typeof relPath !== 'string' || /[:\0]/.test(relPath)) return null;
  const parts = relPath.replace(/\\/g, '/').split('/');
  if (parts.some(p => !p || p === '.' || p === '..')) return null;
  // Staging may need to create missing directories. Existing components,
  // including incremental/ itself, must not redirect through a link or junction.
  let current = path.resolve(rootDir);
  for (const part of [...parts, null]) {
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat && (stat.isSymbolicLink() || (part !== null && !stat.isDirectory()))) return null;
    if (part !== null) current = path.join(current, part);
  }
  return current;
}

function checkedActivePath(userDataDir) {
  const file = checkedPath(incrementalRoot(userDataDir), ACTIVE_FILE);
  if (!file) throw new Error('增量启动记录路径无效');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('增量启动记录格式无效');
  return file;
}

function readActiveRecord(userDataDir) {
  try {
    const record = JSON.parse(fs.readFileSync(checkedActivePath(userDataDir), 'utf8'));
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('增量启动记录格式无效');
    return record;
  } catch (error) {
    // An unreadable record is not an empty installation. Never prune it.
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function writeActiveRecord(userDataDir, record) {
  const file = checkedActivePath(userDataDir);
  if (!record) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* Creation failed, or cleanup unavailable. */ }
    throw error;
  }
}

function descriptor(entry, bootAttempts = 0) {
  const { version, runtimeHash, appHash, assetsHash, appRel, assetsRel } = entry;
  return { schema: BOOTSTRAP_SCHEMA, version, runtimeHash, appHash, assetsHash, appRel,
    assetsRel: assetsRel || null, bootAttempts };
}

function validDescriptor(entry) {
  return entry?.schema === BOOTSTRAP_SCHEMA && typeof entry.version === 'string' &&
    /^\d+\.\d+\.\d+$/.test(entry.version) && semver.valid(entry.version) === entry.version &&
    [entry.runtimeHash, entry.appHash, entry.assetsHash].every(value => typeof value === 'string' && SHA256_RE.test(value)) &&
    entry.appRel === 'versions/v' + entry.version + '/app' &&
    (entry.assetsRel == null || entry.assetsRel === 'assets/' + entry.assetsHash);
}

function verifiedEntry(entry, root, builtin) {
  if (!validDescriptor(entry)) return null;
  if (builtin && (entry.runtimeHash !== builtin.runtimeHash || !semver.gt(entry.version, builtin.version))) return null;
  const appDir = checkedPath(root, entry.appRel);
  if (!appDir || !verifyAppTree(appDir, entry.appHash, { strictIO: true })) return null;
  let resourcesDir = null;
  if (entry.assetsRel || (builtin && entry.assetsHash !== builtin.assetsHash)) {
    if (entry.assetsRel !== 'assets/' + entry.assetsHash) return null;
    const assets = checkedPath(root, entry.assetsRel + '/assets');
    if (!assets || !verifyAssetsTree(assets, entry.assetsHash, { strictIO: true })) return null;
    resourcesDir = path.dirname(assets);
  }
  return { appDir, resourcesDir, entryFile: path.join(appDir, 'src', 'main', 'index.js') };
}

function pruneStaleOverlays(userDataDir, active) {
  const root = incrementalRoot(userDataDir);
  const keep = [active, active?.previous].filter(Boolean);
  const prune = (folder, matches) => {
    const dir = resolveContained(root, folder);
    if (!dir || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !matches(entry.name)) continue;
      try { fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true }); }
      catch (error) { console.warn('无法清理旧增量目录', error.code); }
    }
  };
  prune('versions', name => /^v\d+\.\d+\.\d+$/.test(name) && !keep.some(item => name === 'v' + item.version));
  prune('assets', name => SHA256_RE.test(name) && !keep.some(item => item.assetsRel === 'assets/' + name));
  prune('tmp', name => name.startsWith('stage-'));
}

function activateStagedUpdate(staged) {
  const { userDataDir } = staged;
  const next = descriptor(staged);
  if (!verifiedEntry(next, incrementalRoot(userDataDir))) throw new Error('增量更新文件缺失或已变化');
  const current = readActiveRecord(userDataDir);
  if (current?.schema === BOOTSTRAP_SCHEMA && current.runtimeHash === next.runtimeHash) {
    const previous = current.version !== next.version ? current : current.previous;
    if (validDescriptor(previous)) next.previous = descriptor(previous);
  }
  writeActiveRecord(userDataDir, next);
  return next;
}

// Use the installed bootstrap's validation and rollback even when the running
// index.js imports a different copy of this module from the overlay.
function resolveBootstrap({
  packaged, userDataDir, resourcesDir, baseAppDir, baseVersion,
  builtinManifest = readRuntimeManifest(resourcesDir),
  loadEntry, registerBaseNodeModules, restart,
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
  const bootBase = () => {
    globalThis[GLOBAL_KEY] = baseState;
    loadEntry(path.join(baseAppDir, 'src', 'main', 'index.js'));
    return baseState;
  };
  if (!packaged || !builtinManifest || !userDataDir) return bootBase();

  const root = incrementalRoot(userDataDir);
  function previous(record) {
    const fallback = record?.previous;
    // Only one previous version is retained. Never follow a nested chain.
    const entry = verifiedEntry(fallback, root, builtinManifest);
    if (!entry || (semver.valid(record.version) && !semver.lt(fallback.version, record.version))) return null;
    return { entry, record: descriptor(fallback) };
  }

  let record, entry;
  try {
    record = readActiveRecord(userDataDir);
    if (record) {
      let attempts = Number.isSafeInteger(record.bootAttempts) && record.bootAttempts > 0 ? record.bootAttempts : 0;
      entry = attempts < MAX_BOOT_ATTEMPTS && verifiedEntry(record, root, builtinManifest);
      if (!entry) {
        const fallback = previous(record);
        entry = fallback?.entry;
        record = fallback?.record || null;
        attempts = 0;
        if (!record) writeActiveRecord(userDataDir, null);
      }
      if (entry) {
        const pending = descriptor(record, attempts + 1);
        if (validDescriptor(record.previous)) pending.previous = descriptor(record.previous);
        writeActiveRecord(userDataDir, pending);
        record = pending;
        registerBaseNodeModules?.(path.join(baseAppDir, 'node_modules'));
      }
    }
  } catch (error) {
    // In particular, do not attempt an overlay unless we could durably
    // increment its boot counter. A full disk must not block the built-in app.
    console.warn('无法准备增量启动，使用内置版本', error.message);
    return bootBase();
  }

  function complete(failed = false) {
    const current = readActiveRecord(userDataDir);
    if (!isDeepStrictEqual(current, record)) return false;
    if (failed) {
      writeActiveRecord(userDataDir, previous(record)?.record || null);
      return true;
    }
    if (current) writeActiveRecord(userDataDir, { ...current, bootAttempts: 0 });
    pruneStaleOverlays(userDataDir, current);
    return true;
  }

  if (!entry) {
    baseState.completeBoot = complete;
    return bootBase();
  }
  const overlayState = {
    ...baseState, isOverlay: true, version: record.version,
    assetsHash: record.assetsHash, resourcesDir: entry.resourcesDir || resourcesDir,
    appDir: entry.appDir, completeBoot: complete, restart,
  };
  globalThis[GLOBAL_KEY] = overlayState;
  try {
    loadEntry(entry.entryFile);
    return overlayState;
  } catch (error) {
    // Requiring the entry can already have registered Electron handlers.
    // Production always restarts after committing the fallback.
    if (!markBootFailed(error)) throw error;
    if (restart) return overlayState;
    return resolveBootstrap({ packaged, userDataDir, resourcesDir, baseAppDir, baseVersion,
      builtinManifest, loadEntry, registerBaseNodeModules });
  }
}

function markBootHealthy(userDataDir = getRuntimeContext()?.userDataDir) {
  const ctx = getRuntimeContext();
  if (!ctx?.completeBoot || ctx.userDataDir !== userDataDir) return false;
  const complete = ctx.completeBoot;
  delete ctx.completeBoot;
  try { return complete(); }
  catch (error) {
    console.warn('无法写入启动状态或清理旧版本', error.message);
    return false;
  }
}

function markBootFailed(error) {
  const ctx = getRuntimeContext();
  if (!ctx?.isOverlay || !ctx.completeBoot) return false;
  const complete = ctx.completeBoot;
  delete ctx.completeBoot;
  console.error('增量版本启动失败，尝试回滚', error);
  try {
    if (!complete(true)) return false;
    ctx.restart?.();
    return true;
  } catch (failure) {
    console.warn('无法回滚增量更新', failure.message);
    return false;
  }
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
      baseAssetsDir: path.join(ctx.baseResourcesDir, 'assets'),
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
    baseAssetsDir: path.join(process.resourcesPath, 'assets'),
    baseAssetsHash: manifest.assetsHash,
    assetsHash: manifest.assetsHash,
    isOverlay: false,
  };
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
  markBootFailed,
};
