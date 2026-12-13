const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay, setImmediate: yieldLoop } = require('node:timers/promises');
const {
  assertSafeRelativeFile, resolveModelDir, validateIndex, validateAsset, validCachedAsset,
} = require('./assetValidation');

const MIRROR_PRESETS = {
  jsdelivr: 'https://cdn.jsdelivr.net/gh/isHarryh/Ark-Models@main',
  github: 'https://raw.githubusercontent.com/isHarryh/Ark-Models/main',
};

function resolveBaseUrl(mirror = 'jsdelivr', customBaseUrl = '') {
  if (mirror !== 'custom') return mirror === 'github' ? MIRROR_PRESETS.github : MIRROR_PRESETS.jsdelivr;
  const raw = String(customBaseUrl || '').trim();
  if (/^https?:\/\/[^/]/i.test(raw) && URL.canParse(raw)) {
    const url = new URL(raw);
    if (!url.search && !url.hash && !url.username && !url.password) {
      return url.href.replace(/\/+$/, '');
    }
  }
  throw new Error('请填写有效的自定义镜像地址（以 http:// 或 https:// 开头的仓库根目录）');
}

async function fetchBuffer(url, { timeoutMs = 25000, signal, fetchImpl = globalThis.fetch }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs);
  const cancel = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const res = await fetchImpl(url, { signal: controller.signal });
    const html = /text\/html/i.test(res.headers?.get?.('content-type') || '');
    if (!res.ok || html) {
      res.body?.cancel?.()?.catch(() => {});
      const error = new Error(res.ok ? '收到 HTML 错误页' : `HTTP ${res.status}`);
      error.retryable = !res.ok && (res.status >= 500 || [408, 429].includes(res.status));
      throw error;
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    controller.signal.throwIfAborted();
    return buffer;
  } catch (err) {
    controller.signal.throwIfAborted();
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

function describeError(err) {
  const detail = err.cause?.code || err.cause?.message;
  return detail ? `${err.message} (${detail})` : String(err.message || err);
}

// Keep the last working source first for the remaining files of this operation.
function createSource(options) {
  const { mirror, customBaseUrl, signal } = options;
  const primary = resolveBaseUrl(mirror, customBaseUrl);
  const sources = mirror === 'custom' ? [primary] :
    [primary, mirror === 'github' ? MIRROR_PRESETS.jsdelivr : MIRROR_PRESETS.github];
  let preferred = primary;

  return async (relativePath, validate) => {
    const errors = [];
    const order = [preferred, ...sources.filter(url => url !== preferred)];
    for (const baseUrl of order) {
      const url = `${baseUrl}/${relativePath}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        signal?.throwIfAborted();
        let buffer;
        try {
          buffer = await fetchBuffer(url, options);
          signal?.throwIfAborted();
          const value = validate(buffer);
          preferred = baseUrl;
          return { buffer, baseUrl, value };
        } catch (err) {
          signal?.throwIfAborted();
          // Invalid content goes directly to the other source. Only retry transport errors.
          if (!buffer && attempt === 0 && err.retryable !== false) {
            await delay(200, undefined, { signal });
            continue;
          }
          errors.push(`${new URL(baseUrl).host}：${describeError(err)}`);
          break;
        }
      }
    }
    throw new Error(errors.join('；'));
  };
}

function writeFileAtomic(targetPath, buffer) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${randomUUID()}`;
  try {
    fs.writeFileSync(tmpPath, buffer, { flag: 'wx' });
    fs.renameSync(tmpPath, targetPath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

async function downloadCatalogIndex(targetRoot, options = {}) {
  const source = createSource({ timeoutMs: 35000, ...options });
  const { buffer, baseUrl, value: count } = await source('models_data.json', validateIndex);
  options.signal?.throwIfAborted();
  const destPath = path.join(path.resolve(targetRoot), 'models_data.json');
  writeFileAtomic(destPath, buffer);
  return { destPath, baseUrl, count };
}

async function downloadOperatorAssets(entry, targetRoot, options = {}, source = createSource(options)) {
  if (!entry?.id || !Array.isArray(entry.allFiles) || !entry.allFiles.length) {
    throw new Error('Invalid operator catalog entry');
  }
  options.signal?.throwIfAborted();
  const subDir = entry.subDir || (entry.type === 'Enemy' ? 'models_enemies' : 'models');
  const modelDir = resolveModelDir(targetRoot, subDir, entry.id);
  const files = entry.allFiles.map(assertSafeRelativeFile);
  // A junction inside the chosen root can otherwise redirect an atomic write outside it.
  let parent = path.resolve(targetRoot);
  for (const segment of [...subDir.split('/'), entry.id]) {
    parent = path.join(parent, segment);
    if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`素材路径不能经过符号链接：${parent}`);
    }
  }
  let skipped = true;
  for (const [completed, fileName] of files.entries()) {
    options.onProgress?.({ completed, total: files.length, currentName: entry.name });
    options.signal?.throwIfAborted();
    const destPath = path.join(modelDir, fileName);
    if (!options.force && validCachedAsset(destPath)) continue;
    const relativePath = [...subDir.split('/'), entry.id, fileName].map(encodeURIComponent).join('/');
    const { buffer } = await source(relativePath, data => validateAsset(fileName, data));
    options.signal?.throwIfAborted();
    writeFileAtomic(destPath, buffer);
    skipped = false;
  }
  return { id: entry.id, modelDir, skipped };
}

async function downloadOperatorBatch(entries, targetRoot, options = {}) {
  const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 4));
  const { signal, onProgress, ...rest } = options;
  const source = createSource(options);
  const stats = { total: entries.length, completed: 0, succeeded: 0, skipped: 0, failed: 0, errorSummary: '' };
  let cursor = 0;
  function progress(currentName = '') {
    onProgress?.({ ...stats, phase: 'downloading', currentName });
  }

  async function worker() {
    while (cursor < entries.length && !signal?.aborted) {
      const entry = entries[cursor++];
      try {
        // Recheck files even when a previous catalog scan marked the entry as downloaded.
        const result = await downloadOperatorAssets(entry, targetRoot, { ...rest, signal }, source);
        if (result.skipped) stats.skipped++;
        else stats.succeeded++;
      } catch (err) {
        if (signal?.aborted) return;
        stats.failed++;
        stats.errorSummary ||= describeError(err);
      }
      stats.completed++;
      progress(entry?.name);
      // Cached entries still involve synchronous disk reads. Let Electron handle cancel events.
      if (stats.completed % 20 === 0) await yieldLoop();
    }
  }

  progress();
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  const cancelled = Boolean(signal?.aborted);
  const phase = cancelled ? 'cancelled' : stats.failed && !stats.succeeded ? 'failed' : 'done';
  const result = { ...stats, phase, cancelled };
  onProgress?.({ ...result, currentName: '' });
  return result;
}

module.exports = {
  MIRROR_PRESETS,
  resolveBaseUrl,
  assertSafeRelativeFile,
  downloadCatalogIndex,
  downloadOperatorAssets,
  downloadOperatorBatch,
};
