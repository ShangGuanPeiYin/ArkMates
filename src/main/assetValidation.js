const fs = require('fs');
const path = require('path');

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function assertSafeRelativeFile(name) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name.includes('..') || /[\\/:\0]/.test(name)) {
    throw new Error(`Unsafe asset file name: ${name}`);
  }
  return name;
}

function resolveModelDir(root, subDir, id) {
  const dir = path.resolve(root, subDir, id);
  const relative = path.relative(root, dir);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Resolved model directory escapes target root');
  }
  assertSafeRelativeFile(id);
  for (const segment of subDir.split('/')) assertSafeRelativeFile(segment);
  return dir;
}

function fileList(value) {
  const files = Array.isArray(value) ? value : [value];
  return files.filter(f => typeof f === 'string' && f.trim()).map(assertSafeRelativeFile);
}

function modelFiles(assetList = {}) {
  const atlas = fileList(assetList['.atlas']);
  const skeleton = [...fileList(assetList['.skel']), ...fileList(assetList['.json'])];
  const png = fileList(assetList['.png']);
  return { atlas, skeleton, png, complete: Boolean(atlas.length && skeleton.length && png.length) };
}

function validateIndex(buffer) {
  const parsed = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  const data = parsed?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('models_data.json 索引结构无效');
  }
  let count = 0;
  for (const [id, entry] of Object.entries(data)) {
    if (!entry || typeof entry !== 'object') throw new Error(`无效模型条目：${id}`);
    const type = entry.type || 'Operator';
    if (type !== 'Operator' && type !== 'Enemy') continue;
    const subDir = parsed.storageDirectory?.[type] || (type === 'Enemy' ? 'models_enemies' : 'models');
    resolveModelDir('.', subDir, id);
    if (modelFiles(entry.assetList || {}).complete) count++;
  }
  if (!count) throw new Error('models_data.json 索引中没有有效模型');
  return count;
}

function validateAsset(name, buffer) {
  if (!buffer.length) throw new Error(`${name} 内容为空`);
  if (/^<(?:!doctype|html)/i.test(buffer.subarray(0, 1024).toString('utf8').trimStart())) {
    throw new Error(`${name} 返回了 HTML 错误页`);
  }
  if (/\.png$/i.test(name) && !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${name} PNG 文件头无效`);
  }
  if (/\.atlas$/i.test(name)) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    if (!text.trim() || text.includes('\0')) throw new Error(`${name} 图集文本无效`);
  }
}

// Read only a prefix of large textures and skeletons during catalog scans.
function validCachedAsset(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size) return false;
    const fd = fs.openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(/\.atlas$/i.test(file) ? stat.size : Math.min(1024, stat.size));
      const size = fs.readSync(fd, buffer, 0, buffer.length, 0);
      validateAsset(file, buffer.subarray(0, size));
      return true;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

module.exports = { assertSafeRelativeFile, resolveModelDir, modelFiles, validateIndex, validateAsset, validCachedAsset };
