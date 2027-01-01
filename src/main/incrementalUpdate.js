const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const {
  BOOTSTRAP_SCHEMA,
  UPDATE_MANIFEST_FILE,
  SHA256_RE,
  computeAssetsHash,
} = require('./runtimeManifest');
const { unpackTarGz } = require('./tarGz');
const { incrementalRoot, resolveContained } = require('./appRuntime');

function appArchiveName(version) {
  return `ArkMates-app-${version}.tar.gz`;
}

function assetsArchiveName(version) {
  return `ArkMates-assets-${version}.tar.gz`;
}

function validateUpdateManifest(manifest, expectedVersion) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('增量更新清单格式无效');
  }
  if (manifest.schema !== BOOTSTRAP_SCHEMA) {
    throw new Error('不支持的增量更新清单版本');
  }
  if (typeof expectedVersion !== 'string' || semver.valid(expectedVersion) !== expectedVersion || semver.prerelease(expectedVersion)) {
    throw new Error('目标版本号无效');
  }
  if (manifest.version !== expectedVersion) {
    throw new Error('增量更新清单与目标版本不符');
  }
  if (typeof manifest.runtimeHash !== 'string' || !SHA256_RE.test(manifest.runtimeHash)) {
    throw new Error('增量更新清单缺少有效的运行时指纹');
  }
  const appInfo = manifest.app;
  if (!appInfo || typeof appInfo !== 'object' ||
      appInfo.file !== appArchiveName(expectedVersion) ||
      !Number.isSafeInteger(appInfo.size) || appInfo.size <= 0 ||
      typeof appInfo.sha256 !== 'string' || !SHA256_RE.test(appInfo.sha256)) {
    throw new Error('增量代码包清单无效');
  }
  const assetsInfo = manifest.assets;
  if (!assetsInfo || typeof assetsInfo !== 'object' ||
      typeof assetsInfo.hash !== 'string' || !SHA256_RE.test(assetsInfo.hash) ||
      assetsInfo.file !== assetsArchiveName(expectedVersion) ||
      !Number.isSafeInteger(assetsInfo.size) || assetsInfo.size <= 0 ||
      typeof assetsInfo.sha256 !== 'string' || !SHA256_RE.test(assetsInfo.sha256)) {
    throw new Error('增量资源包清单无效');
  }
  return {
    schema: BOOTSTRAP_SCHEMA,
    version: manifest.version,
    runtimeHash: manifest.runtimeHash,
    app: { file: appInfo.file, size: appInfo.size, sha256: appInfo.sha256 },
    assets: { hash: assetsInfo.hash, file: assetsInfo.file, size: assetsInfo.size, sha256: assetsInfo.sha256 },
  };
}

async function fetchUpdateManifest(fetchFile, downloadBaseUrl, expectedVersion, signal) {
  const timeout = AbortSignal.timeout(12000);
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const res = await fetchFile(downloadBaseUrl + UPDATE_MANIFEST_FILE, {
    cache: 'no-store',
    credentials: 'omit',
    signal: combined,
  });
  if (!res.ok) throw new Error(`增量清单 HTTP ${res.status}`);
  const data = await res.json();
  return validateUpdateManifest(data, expectedVersion);
}

function hasCachedAssets(userDataDir, assetsHash) {
  if (!userDataDir || !SHA256_RE.test(assetsHash || '')) return false;
  const dir = path.join(incrementalRoot(userDataDir), 'assets', assetsHash);
  return fs.existsSync(path.join(dir, '.complete')) && fs.existsSync(path.join(dir, 'assets'));
}

function planIncrementalUpdate({ manifest, localRuntime, userDataDir }) {
  if (!manifest || !localRuntime?.runtimeHash) return null;
  if (manifest.runtimeHash !== localRuntime.runtimeHash) return null;
  const builtinAssetsHash = localRuntime.baseAssetsHash || localRuntime.assetsHash;
  const needAssets = manifest.assets.hash !== builtinAssetsHash;
  const assetsCached = needAssets && hasCachedAssets(userDataDir, manifest.assets.hash);
  const downloadAssets = needAssets && !assetsCached;
  const files = downloadAssets ? [manifest.app, manifest.assets] : [manifest.app];
  const totalSize = files.reduce((sum, item) => sum + item.size, 0);
  return {
    version: manifest.version,
    runtimeHash: manifest.runtimeHash,
    assetsHash: manifest.assets.hash,
    needAssets,
    assetsCached,
    downloadAssets,
    app: manifest.app,
    assets: manifest.assets,
    files,
    totalSize,
  };
}

async function downloadVerifiedFile({ url, destPath, expectedSize, expectedSha256, fetchFile, signal, onChunk }) {
  const res = await fetchFile(url, { cache: 'no-store', credentials: 'omit', signal });
  if (!res.ok) throw new Error(`增量包下载失败 HTTP ${res.status}`);

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const hash = crypto.createHash('sha256');
  const ws = fs.createWriteStream(destPath);
  let streamError = null;
  ws.on('error', err => { streamError = err; });
  let received = 0;

  const writeChunk = chunk => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    if (streamError) return reject(streamError);
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    received += buf.length;
    if (received > expectedSize) {
      return reject(new Error('下载文件大小超出清单声明'));
    }
    hash.update(buf);
    onChunk?.(buf.length);
    if (ws.write(buf)) {
      if (streamError) reject(streamError);
      else resolve();
      return;
    }
    const cleanup = () => {
      ws.off('drain', onDrain);
      ws.off('error', onError);
      ws.off('close', onClose);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onError = err => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(streamError || new Error('写入流意外关闭')); };
    ws.once('drain', onDrain);
    ws.once('error', onError);
    ws.once('close', onClose);
  });

  let reader = null;
  try {
    if (res.body && typeof res.body.getReader === 'function') {
      reader = res.body.getReader();
      try {
        while (true) {
          if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) await writeChunk(value);
        }
      } catch (err) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw err;
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
    } else if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
      for await (const chunk of res.body) {
        if (chunk && chunk.length) await writeChunk(chunk);
      }
    } else if (typeof res.arrayBuffer === 'function') {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length) await writeChunk(buf);
    } else {
      throw new Error('响应流不可读');
    }

    if (streamError) throw streamError;
    await new Promise((resolve, reject) => {
      const onError = err => { ws.off('finish', onFinish); reject(err); };
      const onFinish = () => { ws.off('error', onError); resolve(); };
      ws.once('error', onError);
      ws.once('finish', onFinish);
      ws.end();
    });

    if (received !== expectedSize) {
      throw new Error(`增量包大小不匹配 (${received} !== ${expectedSize})`);
    }
    const actualSha256 = hash.digest('hex');
    if (actualSha256 !== expectedSha256) {
      throw new Error('增量包 SHA-256 校验失败');
    }
    return destPath;
  } catch (error) {
    await new Promise(resolve => {
      if (ws.closed || ws.destroyed) return resolve();
      ws.once('close', resolve);
      ws.destroy();
    });
    try { fs.rmSync(destPath, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function replaceDirectory(srcDir, destDir) {
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  const backupDir = `${destDir}.old-${process.pid}-${Date.now()}`;
  const existed = fs.existsSync(destDir);
  if (existed) {
    fs.renameSync(destDir, backupDir);
  }
  try {
    fs.renameSync(srcDir, destDir);
  } catch (error) {
    if (existed && fs.existsSync(backupDir) && !fs.existsSync(destDir)) {
      try { fs.renameSync(backupDir, destDir); } catch { /* ignore */ }
    }
    throw error;
  }
  if (existed) {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function stageIncrementalUpdate({ plan, downloadBaseUrl, userDataDir, fetchFile, signal, onProgress }) {
  const root = incrementalRoot(userDataDir);
  const tmpDir = path.join(root, 'tmp', `stage-${plan.version}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const total = plan.totalSize;
  let transferred = 0;
  const startedAt = performance.now();
  let lastEmit = -Infinity;

  const emitProgress = (force = false) => {
    if (signal?.aborted) return;
    const now = performance.now();
    if (!force && now - lastEmit < 250 && transferred < total) return;
    lastEmit = now;
    const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
    const percent = total > 0 ? Math.min(100, (transferred * 100) / total) : 100;
    onProgress?.({
      percent,
      transferred,
      total,
      bytesPerSecond: Math.round(transferred / elapsedSec),
    });
  };

  try {
    emitProgress(true);
    const appArchivePath = path.join(tmpDir, plan.app.file);
    await downloadVerifiedFile({
      url: downloadBaseUrl + plan.app.file,
      destPath: appArchivePath,
      expectedSize: plan.app.size,
      expectedSha256: plan.app.sha256,
      fetchFile,
      signal,
      onChunk: bytes => {
        transferred += bytes;
        emitProgress(false);
      },
    });

    const appExtractDir = path.join(tmpDir, 'app');
    await unpackTarGz(appArchivePath, appExtractDir);
    fs.rmSync(appArchivePath, { force: true });

    const entryFile = path.join(appExtractDir, 'src', 'main', 'index.js');
    const pkgFile = path.join(appExtractDir, 'package.json');
    if (!fs.existsSync(entryFile) || !fs.existsSync(pkgFile)) {
      throw new Error('增量代码包缺少入口文件');
    }
    const unpackedPkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    if (unpackedPkg.version !== plan.version) {
      throw new Error('增量代码包版本号与清单不一致');
    }

    let assetsRel = null;
    if (plan.needAssets) {
      assetsRel = `assets/${plan.assetsHash}`;
      const assetsTargetDir = path.join(root, 'assets', plan.assetsHash);
      if (plan.downloadAssets) {
        const assetsArchivePath = path.join(tmpDir, plan.assets.file);
        await downloadVerifiedFile({
          url: downloadBaseUrl + plan.assets.file,
          destPath: assetsArchivePath,
          expectedSize: plan.assets.size,
          expectedSha256: plan.assets.sha256,
          fetchFile,
          signal,
          onChunk: bytes => {
            transferred += bytes;
            emitProgress(false);
          },
        });
        const assetsStageRoot = path.join(tmpDir, 'assets-stage');
        const assetsExtractDir = path.join(assetsStageRoot, 'assets');
        await unpackTarGz(assetsArchivePath, assetsExtractDir);
        fs.rmSync(assetsArchivePath, { force: true });

        const actualAssetsHash = computeAssetsHash(assetsExtractDir);
        if (actualAssetsHash !== plan.assetsHash) {
          throw new Error('增量资源包内容哈希校验失败');
        }
        fs.writeFileSync(path.join(assetsStageRoot, '.complete'), plan.assetsHash + '\n', 'utf8');
        replaceDirectory(assetsStageRoot, assetsTargetDir);
      }
    }

    if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');

    const appRel = `versions/v${plan.version}/app`;
    const appTargetDir = path.join(root, 'versions', `v${plan.version}`, 'app');
    replaceDirectory(appExtractDir, appTargetDir);

    transferred = total;
    emitProgress(true);

    return {
      version: plan.version,
      runtimeHash: plan.runtimeHash,
      assetsHash: plan.assetsHash,
      appRel,
      assetsRel,
      userDataDir,
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function verifyStagedUpdate(staged) {
  if (!staged?.userDataDir || !staged.appRel) return false;
  const root = incrementalRoot(staged.userDataDir);
  const appDir = resolveContained(root, staged.appRel);
  if (!appDir || !fs.existsSync(path.join(appDir, 'src', 'main', 'index.js'))) return false;
  if (staged.assetsRel) {
    const assetsDir = resolveContained(root, staged.assetsRel);
    if (!assetsDir || !fs.existsSync(path.join(assetsDir, 'assets'))) return false;
  }
  return true;
}

module.exports = {
  UPDATE_MANIFEST_FILE,
  appArchiveName,
  assetsArchiveName,
  validateUpdateManifest,
  fetchUpdateManifest,
  hasCachedAssets,
  planIncrementalUpdate,
  downloadVerifiedFile,
  stageIncrementalUpdate,
  verifyStagedUpdate,
};
