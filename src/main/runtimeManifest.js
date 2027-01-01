const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BOOTSTRAP_SCHEMA = 1;
const RUNTIME_MANIFEST_FILE = 'runtime-manifest.json';
const UPDATE_MANIFEST_FILE = 'update-manifest.json';
const SHA256_RE = /^[a-f0-9]{64}$/;
// These modules run from the installed package before an overlay can load.
// Fingerprint the same LF-normalized sources on every build platform.
const BOOTSTRAP_FILES = ['bootstrap.js', 'appRuntime.js', 'runtimeManifest.js', 'relaunchApp.js'];

function resolveRuntimeDependencies(pkg, lock) {
  const deps = {};
  const entries = Object.entries(pkg?.dependencies || {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, fallback] of entries) {
    const locked = lock?.packages?.[`node_modules/${name}`]?.version;
    deps[name] = typeof locked === 'string' && locked ? locked : String(fallback);
  }
  return deps;
}

function computeRuntimeHash({ electronVersion, dependencies, lock, mainDir = __dirname }) {
  if (typeof electronVersion !== 'string' || !electronVersion) {
    throw new Error('缺少 Electron 版本号');
  }
  const sortedDeps = {};
  for (const key of Object.keys(dependencies || {}).sort()) {
    sortedDeps[key] = String(dependencies[key]);
  }
  // Include nested and optional runtime packages from the shared lockfile,
  // not the platform-specific subset npm happened to install on this host.
  const packages = lock?.packages || {};
  const production = Object.keys(packages)
    .filter(key => key && !packages[key].dev)
    .sort()
    .map(key => [key, packages[key].version, packages[key].integrity]);
  const bootstrap = BOOTSTRAP_FILES.map(name => {
    const source = fs.readFileSync(path.join(mainDir, name), 'utf8').replace(/\r\n/g, '\n');
    return [name, crypto.createHash('sha256').update(source).digest('hex')];
  });
  const payload = JSON.stringify({
    schema: BOOTSTRAP_SCHEMA,
    bootstrap,
    electron: electronVersion,
    dependencies: sortedDeps,
    production,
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
  const stat = fs.lstatSync(currentDir, { throwIfNoEntry: false });
  if (!stat) return out;
  if (!stat.isDirectory()) throw new Error('更新目录无效');
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.name.includes('\\')) throw new Error('更新文件名无效');
    if (entry.isDirectory()) {
      walkFiles(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      out.push({ relPath, filePath: fullPath });
    } else {
      throw new Error('更新目录包含链接或特殊文件');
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

function computeFileEntriesHash(entries, { normalizeText = true } = {}) {
  const sorted = [...entries].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  const hash = crypto.createHash('sha256');
  for (const entry of sorted) {
    let data = entry.content ?? fs.readFileSync(entry.filePath);
    if (normalizeText && TEXT_ASSET_RE.test(entry.relPath)) {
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

function computeAppHash(appDir) {
  return computeFileEntriesHash(walkFiles(appDir), { normalizeText: false });
}

// Startup must distinguish a damaged tree from a temporary read error:
// only the former is grounds to retire an active overlay.
function verificationFailure(error, strictIO) {
  if (strictIO && error.code && error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  return false;
}

function verifyAppTree(appDir, expectedHash, { strictIO = false } = {}) {
  try {
    return typeof expectedHash === 'string' && SHA256_RE.test(expectedHash) &&
      computeAppHash(appDir) === expectedHash &&
      fs.lstatSync(path.join(appDir, 'package.json')).isFile() &&
      fs.lstatSync(path.join(appDir, 'src', 'main', 'index.js')).isFile();
  } catch (error) {
    return verificationFailure(error, strictIO);
  }
}

function verifyAssetsTree(assetsDir, expectedHash, { strictIO = false } = {}) {
  try {
    if (typeof expectedHash !== 'string' || !SHA256_RE.test(expectedHash)) return false;
    const files = walkFiles(assetsDir);
    return files.length > 0 && files.every(entry => isBuiltinAssetRelPath(entry.relPath)) &&
      computeFileEntriesHash(files) === expectedHash;
  } catch (error) {
    return verificationFailure(error, strictIO);
  }
}

function buildRuntimeManifest({ pkg, lock, assetsDir, electronVersion, mainDir }) {
  const resolvedElectron = electronVersion
    || lock?.packages?.['node_modules/electron']?.version
    || String(pkg?.devDependencies?.electron || '').replace(/^[^0-9]*/, '');
  const dependencies = resolveRuntimeDependencies(pkg, lock);
  return {
    schema: BOOTSTRAP_SCHEMA,
    version: pkg.version,
    runtimeHash: computeRuntimeHash({ electronVersion: resolvedElectron, dependencies, lock, mainDir }),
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
  computeAppHash,
  verifyAppTree,
  verifyAssetsTree,
  computeAssetsHash,
  buildRuntimeManifest,
  validateRuntimeManifest,
  readRuntimeManifest,
  writeRuntimeManifest,
};
