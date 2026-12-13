const fs = require('fs');
const path = require('path');

const MIRROR_PRESETS = {
  jsdelivr: 'https://cdn.jsdelivr.net/gh/isHarryh/Ark-Models@main',
  github: 'https://raw.githubusercontent.com/isHarryh/Ark-Models/main',
};

const DEFAULT_TIMEOUT_MS = 25000;

function resolveBaseUrl(mirror = 'jsdelivr', customBaseUrl = '') {
  if (mirror === 'custom' && customBaseUrl && customBaseUrl.trim()) {
    return customBaseUrl.trim().replace(/\/+$/, '');
  }
  return MIRROR_PRESETS[mirror] || MIRROR_PRESETS.jsdelivr;
}

function assertSafeRelativeFile(fileName) {
  if (!fileName || typeof fileName !== 'string') {
    throw new Error('Invalid asset file name');
  }
  if (fileName.includes('..') || path.isAbsolute(fileName) || /[\\/]/.test(fileName)) {
    throw new Error(`Unsafe asset file name: ${fileName}`);
  }
  return fileName;
}

function encodePathSegments(relPath) {
  return relPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function fetchBuffer(url, { timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);
  const onExternalAbort = () => controller.abort(signal.reason || new Error('Aborted'));

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new Error('Download cancelled');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'ArkMates/1.0',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function writeFileAtomic(targetPath, buffer) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, targetPath);
}

/**
 * Download models_data.json into targetRoot atomically.
 */
async function downloadCatalogIndex(targetRoot, options = {}) {
  const baseUrl = resolveBaseUrl(options.mirror, options.customBaseUrl);
  const url = `${baseUrl}/models_data.json`;
  const buf = await fetchBuffer(url, {
    timeoutMs: options.timeoutMs || 35000,
    signal: options.signal,
  });

  // Validate JSON before replacing local index
  const parsed = JSON.parse(buf.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || !parsed.data) {
    throw new Error('Downloaded models_data.json has invalid structure');
  }

  const destPath = path.join(path.resolve(targetRoot), 'models_data.json');
  await writeFileAtomic(destPath, buf);
  return { destPath, baseUrl, count: Object.keys(parsed.data).length };
}

/**
 * Download all Spine asset files (.atlas, .skel, .png) for one catalog entry.
 */
async function downloadOperatorAssets(entry, targetRoot, options = {}) {
  if (!entry || !entry.id || !Array.isArray(entry.allFiles) || entry.allFiles.length === 0) {
    throw new Error('Invalid operator catalog entry');
  }

  const baseUrl = resolveBaseUrl(options.mirror, options.customBaseUrl);
  const subDir = entry.subDir || (entry.type === 'Enemy' ? 'models_enemies' : 'models');
  const rootAbs = path.resolve(targetRoot);
  const modelDir = path.resolve(rootAbs, subDir, entry.id);

  if (!modelDir.startsWith(rootAbs)) {
    throw new Error('Resolved model directory escapes target root');
  }

  fs.mkdirSync(modelDir, { recursive: true });

  for (const [completed, rawFile] of entry.allFiles.entries()) {
    options.signal?.throwIfAborted();
    options.onProgress?.({ completed, total: entry.allFiles.length, currentName: entry.name });
    const fileName = assertSafeRelativeFile(rawFile);
    const destPath = path.join(modelDir, fileName);
    if (!options.force && fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
      continue;
    }
    const url = `${baseUrl}/${encodePathSegments(`${subDir}/${entry.id}/${fileName}`)}`;
    const buf = await fetchBuffer(url, {
      timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS,
      signal: options.signal,
    });
    await writeFileAtomic(destPath, buf);
  }

  return { id: entry.id, modelDir };
}

/**
 * Download a batch of entries with bounded concurrency, skipping already-downloaded ones.
 */
async function downloadOperatorBatch(entries, targetRoot, options = {}) {
  const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 4));
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const signal = options.signal;

  const total = entries.length;
  let completed = 0;
  let skipped = 0;
  let failed = 0;
  let cursor = 0;

  onProgress({ phase: 'downloading', completed, total, skipped, failed, currentName: '' });

  async function worker() {
    while (cursor < total) {
      if (signal && signal.aborted) return;
      const idx = cursor++;
      const entry = entries[idx];
      if (!entry) continue;

      if (!options.force && entry.downloaded) {
        skipped++;
        completed++;
        onProgress({ phase: 'downloading', completed, total, skipped, failed, currentName: entry.name });
        continue;
      }

      try {
        await downloadOperatorAssets(entry, targetRoot, {
          mirror: options.mirror,
          customBaseUrl: options.customBaseUrl,
          timeoutMs: options.timeoutMs,
          signal,
          force: options.force,
        });
      } catch (err) {
        if (signal && signal.aborted) return;
        failed++;
      } finally {
        if (!signal || !signal.aborted) {
          completed++;
          onProgress({ phase: 'downloading', completed, total, skipped, failed, currentName: entry.name });
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker());
  await Promise.all(workers);

  const cancelled = Boolean(signal && signal.aborted);
  onProgress({
    phase: cancelled ? 'cancelled' : 'done',
    completed,
    total,
    skipped,
    failed,
    currentName: '',
  });
  return { total, completed, skipped, failed, cancelled };
}

module.exports = {
  MIRROR_PRESETS,
  resolveBaseUrl,
  assertSafeRelativeFile,
  downloadCatalogIndex,
  downloadOperatorAssets,
  downloadOperatorBatch,
};
