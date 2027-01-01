const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BOOTSTRAP_SCHEMA = 1;
const RUNTIME_MANIFEST_FILE = 'runtime-manifest.json';
const UPDATE_MANIFEST_FILE = 'update-manifest.json';
const SHA256_RE = /^[a-f0-9]{64}$/;

function resolveRuntimeDependencies(pkg, lock) {
  const deps = {};
  const entries = Object.entries(pkg?.dependencies || {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, fallback] of entries) {
    const locked = lock?.packages?.[`node_modules/${name}`]?.version;
    deps[name] = typeof locked === 'string' && locked ? locked : String(fallback);
  }
  return deps;
}

function computeRuntimeHash({ electronVersion, dependencies }) {
  if (typeof electronVersion !== 'string' || !electronVersion) {
    throw new Error('缺少 Electron 版本号');
  }
  const sortedDeps = {};
  for (const key of Object.keys(dependencies || {}).sort()) {
    sortedDeps[key] = String(dependencies[key]);
  }
  const payload = JSON.stringify({
    schema: BOOTSTRAP_SCHEMA,
    bootstrap: BOOTSTRAP_SCHEMA,
    electron: electronVersion,
    dependencies: sortedDeps,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function isBuiltinAssetRelPath(relPath) {
  const posix = relPath.replace(/\\/g, '/');
  if (/^icon\.[^/]+$/.test(posix)) return true;
  if (posix === 'tray-icon.png') return true;
  if (/^animation-patches\/[^/]+\.json$/.test(posix)) return true;
  if (posix === 'furniture/manifest.json' || posix === 'furniture/NOTICE.md') return true;
  if (/^furniture\/[^/]+\.(?:back|front)\.webp$/.test(posix)) return true;
  return false;
}

function walkFiles(baseDir, currentDir = baseDir, out = []) {
  if (!fs.existsSync(currentDir)) return out;
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      out.push({ relPath, filePath: fullPath });
    }
  }
  return out;
}

function collectBuiltinAssetFiles(assetsDir) {
  return walkFiles(assetsDir)
    .filter(item => isBuiltinAssetRelPath(item.relPath))
    .sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
}

const TEXT_ASSET_RE = /\.(?:json|md|svg)$/i;

function computeFileEntriesHash(entries) {
  const sorted = [...entries].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const hash = crypto.createHash('sha256');
  for (const entry of sorted) {
    let data = fs.readFileSync(entry.filePath);
    if (TEXT_ASSET_RE.test(entry.relPath)) {
      data = Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
    }
    const fileSha = crypto.createHash('sha256').update(data).digest('hex');
    hash.update(`${entry.relPath}\0${data.length}\0${fileSha}\n`);
  }
  return hash.digest('hex');
}

function computeAssetsHash(assetsDir) {
  return computeFileEntriesHash(collectBuiltinAssetFiles(assetsDir));
}

function buildRuntimeManifest({ pkg, lock, assetsDir, electronVersion }) {
  const resolvedElectron = electronVersion
    || lock?.packages?.['node_modules/electron']?.version
    || String(pkg?.devDependencies?.electron || '').replace(/^[^0-9]*/, '');
  const dependencies = resolveRuntimeDependencies(pkg, lock);
  return {
    schema: BOOTSTRAP_SCHEMA,
    version: pkg.version,
    runtimeHash: computeRuntimeHash({ electronVersion: resolvedElectron, dependencies }),
    assetsHash: computeAssetsHash(assetsDir),
  };
}

function validateRuntimeManifest(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.schema !== BOOTSTRAP_SCHEMA) return null;
  if (typeof data.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version)) return null;
  if (typeof data.runtimeHash !== 'string' || !SHA256_RE.test(data.runtimeHash)) return null;
  if (typeof data.assetsHash !== 'string' || !SHA256_RE.test(data.assetsHash)) return null;
  return {
    schema: BOOTSTRAP_SCHEMA,
    version: data.version,
    runtimeHash: data.runtimeHash,
    assetsHash: data.assetsHash,
  };
}

function readRuntimeManifest(resourcesDir) {
  if (!resourcesDir) return null;
  const file = path.join(resourcesDir, RUNTIME_MANIFEST_FILE);
  try {
    return validateRuntimeManifest(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function writeRuntimeManifest(resourcesDir, manifest) {
  const valid = validateRuntimeManifest(manifest);
  if (!valid) throw new Error('无效的 runtime-manifest.json 内容');
  fs.mkdirSync(resourcesDir, { recursive: true });
  fs.writeFileSync(path.join(resourcesDir, RUNTIME_MANIFEST_FILE), JSON.stringify(valid, null, 2) + '\n', 'utf8');
  return valid;
}

module.exports = {
  BOOTSTRAP_SCHEMA,
  RUNTIME_MANIFEST_FILE,
  UPDATE_MANIFEST_FILE,
  SHA256_RE,
  resolveRuntimeDependencies,
  computeRuntimeHash,
  isBuiltinAssetRelPath,
  walkFiles,
  collectBuiltinAssetFiles,
  computeFileEntriesHash,
  computeAssetsHash,
  buildRuntimeManifest,
  validateRuntimeManifest,
  readRuntimeManifest,
  writeRuntimeManifest,
};
