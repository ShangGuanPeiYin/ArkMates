const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { crc32 } = require('node:zlib');
const { FurnitureImport, sameSize, destination } = require('./furnitureImport');
const { validateAsset } = require('./assetValidation');
const Furniture = require('../furniture');
const catalog = require('./furnitureCatalog.json');

const byId = new Map(catalog.map(row => [row.id, row]));
const MAX_BYTES = 8 * 1024 * 1024;
const layers = ['back', 'front'];
const png = Buffer.from('89504e470d0a1a0a', 'hex');

// Check the encoded frame as well as the canvas. Extended WebP files can
// declare a small canvas before a much larger frame or an animation.
function checkContainer(bytes, info) {
  if (info.type === 'image/png') {
    validateAsset('家具.png', bytes);
    let data = false;
    for (let offset = 8; offset < bytes.length;) {
      const start = offset;
      if (offset + 12 > bytes.length) throw new Error('PNG 数据不完整');
      const chunk = bytes.toString('latin1', offset + 4, offset + 8);
      offset += 12 + bytes.readUInt32BE(offset);
      if (offset > bytes.length) throw new Error('PNG 数据不完整');
      if (['acTL', 'fcTL', 'fdAT'].includes(chunk)) throw new Error('请选择静态 PNG 图片');
      if (chunk === 'IHDR' && start !== 8) throw new Error('PNG 文件头重复');
      if (crc32(bytes.subarray(start + 4, offset - 4)) !== bytes.readUInt32BE(offset - 4)) {
        throw new Error('PNG 数据校验失败');
      }
      if (chunk === 'IDAT') data = true;
      if (chunk === 'IEND' && offset !== bytes.length) throw new Error('PNG 尾部无效');
    }
    if (!data) throw new Error('PNG 缺少图像');
    return;
  }
  let frame = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw new Error('WebP 数据不完整');
    const chunk = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const data = offset + 8;
    if (chunk === 'ANIM' || chunk === 'ANMF' || (chunk === 'VP8X' && offset !== 12)) {
      throw new Error('请选择静态 WebP 图片');
    }
    offset = data + length + (length % 2);
    if (offset > bytes.length) throw new Error('WebP 数据不完整');
    if (chunk !== 'VP8 ' && chunk !== 'VP8L') continue;
    if (frame || !sameSize(webpFrame(bytes, data, length, chunk), info)) throw new Error('WebP 帧尺寸无效');
    frame = true;
  }
  if (!frame) throw new Error('WebP 缺少图像');
}

function webpFrame(bytes, offset, length, kind) {
  if (kind === 'VP8L' && length > 5 && bytes[offset] === 0x2f) {
    const bits = bytes.readUInt32LE(offset + 1);
    if (!(bits >>> 29)) return { w: 1 + (bits & 16383), h: 1 + ((bits >>> 14) & 16383) };
  }
  if (kind === 'VP8 ' && length > 10 && bytes.readUIntBE(offset + 3, 3) === 0x9d012a) {
    return { w: bytes.readUInt16LE(offset + 6) & 16383, h: bytes.readUInt16LE(offset + 8) & 16383 };
  }
  throw new Error('WebP 帧无效');
}

function dimensions(bytes, size) {
  if (bytes.length >= 33 && bytes.subarray(0, 8).equals(png) &&
      bytes.readUInt32BE(8) === 13 && bytes.toString('latin1', 12, 16) === 'IHDR') {
    return { type: 'image/png', w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 30 && bytes.toString('latin1', 0, 4) === 'RIFF' &&
      bytes.readUInt32LE(4) + 8 === size && bytes.toString('latin1', 8, 12) === 'WEBP' &&
      bytes.readUInt32LE(16) + 20 <= size) {
    const kind = bytes.toString('latin1', 12, 16);
    const type = 'image/webp';
    if (kind === 'VP8X' && bytes.readUInt32LE(16) === 10 && !(bytes[20] & 2)) {
      return { type, w: 1 + bytes.readUIntLE(24, 3), h: 1 + bytes.readUIntLE(27, 3) };
    }
    return { type, ...webpFrame(bytes, 20, bytes.readUInt32LE(16), kind) };
  }
  throw new Error('请选择有效的静态 PNG 或 WebP 图片');
}

function inspect(bytes, size = bytes.length) {
  const info = dimensions(bytes, size);
  if (!info.w || !info.h || info.w > 4096 || info.h > 4096 || info.w * info.h > 8388608) {
    throw new Error('图片宽高不能超过 4096 像素，总像素不能超过 8388608');
  }
  if (bytes.length === size) checkContainer(bytes, info);
  return info;
}

function checkFile(stat) {
  if (!stat?.isFile() || stat.nlink !== 1) throw new Error('仅接受本地普通文件，不支持链接');
  if (!stat.size || stat.size > MAX_BYTES) throw new Error('图片为空或超过 8 MiB');
}

// A stable path alone does not identify a file. Check the opened handle and
// bound the read even if the source grows during inspection.
async function readLocal(file) {
  const before = await fs.promises.lstat(file);
  checkFile(before);
  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
  const handle = await fs.promises.open(file, flags);
  try {
    const stat = await handle.stat();
    checkFile(stat);
    if (before.dev !== stat.dev || before.ino !== stat.ino) throw new Error('图片已变化，请重新检查');
    // The WebP validator transfers this buffer to the settings preload.
    // Use a dedicated backing store, even for tiny files.
    const bytes = Buffer.alloc(stat.size);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await handle.read(bytes, count, bytes.length - count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    const after = await handle.stat();
    if (count !== stat.size || after.size !== stat.size || after.ctimeMs !== stat.ctimeMs) {
      throw new Error('图片已变化，请重新检查');
    }
    return bytes;
  } finally { await handle.close(); }
}

function transparency(bytes, info, decoded) {
  if (info.type === 'image/webp') {
    const kind = bytes.toString('latin1', 12, 16);
    const alpha = (kind === 'VP8L' && (bytes[24] & 16)) || (kind === 'VP8X' && (bytes[20] & 16));
    return alpha ? 'WebP 含透明通道，请在图鉴中检查背景和边缘' : '未检测到透明通道，可能有背景';
  }
  if (!decoded?.toBitmap) return '';
  const pixels = decoded.toBitmap();
  if (pixels.length !== info.w * info.h * 4) throw new Error('PNG 实际尺寸不符');
  let visible = false, transparent = false, edge = false;
  for (let y = 0, i = 3; y < info.h; y++) {
    for (let x = 0; x < info.w; x++, i += 4) {
      if (pixels[i] < 255) transparent = true;
      if (!pixels[i]) continue;
      visible = true;
      if (!x || !y || x === info.w - 1 || y === info.h - 1) edge = true;
    }
  }
  if (!visible) return '图片完全透明，桌面上将不可见';
  if (!transparent) return '图片没有透明区域，可能带有背景';
  return edge ? '图像触及画布边缘，请检查是否被裁切' : '';
}

// Only the file chooser supplies a source path. Both the stored file and
// protocol route are derived exclusively from known IDs and the two layers.
class FurnitureLibrary {
  constructor(directory, decodePng, decodeWebP) {
    this.directory = directory;
    this.decodePng = decodePng;
    this.decodeWebP = decodeWebP;
    this.records = new Map();
    this.scan();
  }

  local(id, layer) {
    if (!byId.has(id) || !layers.includes(layer)) throw new Error('未知的家具或图层');
    const root = fs.lstatSync(this.directory, { throwIfNoEntry: false });
    if (root && !root.isDirectory()) throw new Error('家具库必须是本地目录');
    return path.join(this.directory, id + '.' + layer);
  }

  scan() {
    this.records.clear();
    this.cache = null;
    let files;
    try {
      if (!fs.lstatSync(this.directory, { throwIfNoEntry: false })?.isDirectory()) return;
      files = fs.readdirSync(this.directory);
    } catch (error) {
      console.warn('无法读取本地家具目录', error.code);
      return;
    }
    for (const file of files) {
      const [id, layer] = file.split('.');
      if (!byId.has(id) || !layers.includes(layer) || file !== id + '.' + layer) continue;
      try {
        // Check headers and PNG end markers without decoding the library on startup.
        const name = this.local(id, layer);
        const stat = fs.lstatSync(name);
        checkFile(stat);
        const head = Buffer.alloc(33);
        const fd = fs.openSync(name, 'r');
        try {
          const count = fs.readSync(fd, head, 0, head.length, 0);
          const info = inspect(head.subarray(0, count), stat.size);
          if (info.type === 'image/png') {
            const tail = Buffer.alloc(12);
            fs.readSync(fd, tail, 0, tail.length, stat.size - tail.length);
            validateAsset('家具.png', head, tail);
          }
          this.register(id, layer, info);
        } finally { fs.closeSync(fd); }
      } catch {
        // A single corrupt cache entry must not disable every other item.
      }
    }
  }

  register(id, layer, info) {
    const record = this.records.get(id) ?? {};
    record[layer] = { ...info, url: 'arkpet://furniture/' + id + '/' + layer + '?v=' + randomUUID() };
    this.records.set(id, record);
    this.cache = null;
  }

  items() {
    return this.cache ??= catalog.map(row => {
      const { back, front } = this.records.get(row.id) ?? {};
      return {
        ...row, ...Furniture.profile(row),
        back: back?.url || '', front: back && front && sameSize(back, front) ? front.url : '',
        ratio: back ? back.w / back.h : row.cols / row.rows,
      };
    });
  }

  async response(url) {
    const [, id, layer] = url.pathname.split('/');
    const image = this.records.get(id)?.[layer];
    if (!image?.url || url.href !== image.url) return new Response(null, { status: 404 });
    try {
      const target = this.local(id, layer);
      const bytes = await readLocal(target);
      const info = inspect(bytes);
      if (info.type !== image.type || !sameSize(image, info)) throw new Error('图片已变化');
      return new Response(bytes, { headers: {
        'Content-Type': image.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  async readSource(source, withWarnings = false) {
    const bytes = await readLocal(source);
    const info = inspect(bytes);
    let decoded;
    if (info.type === 'image/png' && this.decodePng) {
      decoded = this.decodePng(bytes);
      if (!decoded || decoded.isEmpty?.()) throw new Error('无法解码 PNG 图片');
    }
    if (info.type === 'image/webp' && this.decodeWebP && !await this.decodeWebP(bytes, info)) {
      throw new Error('无法解码 WebP 图片');
    }
    return { bytes, info, warning: withWarnings ? transparency(bytes, info, decoded) : '' };
  }

  async put(id, layer, source) {
    this.local(id, layer);
    await this.install(id, { [layer]: await this.readSource(source) });
  }

  // Prepare a whole pair before replacing either copy. Keep the previous
  // front for rollback if installing the matching back fails.
  async install(id, { back, front }, expected) {
    const record = this.records.get(id);
    if (front && !sameSize(back?.info || record?.back, front.info)) {
      throw new Error('请先导入底图，前景图宽高须与底图完全相同');
    }
    const discard = back && record?.front && !sameSize(record.front, back.info);
    const steps = [];
    if (front || discard) steps.push({ layer: 'front', image: front });
    if (back) steps.push({ layer: 'back', image: back });
    this.local(id, 'back');
    await fs.promises.mkdir(this.directory, { recursive: true });
    try {
      for (const step of steps) {
        step.target = this.local(id, step.layer);
        const stat = fs.lstatSync(step.target, { throwIfNoEntry: false });
        if (stat && !stat.isFile()) throw new Error('图库副本异常，不支持链接');
        if (step.image) {
          step.temp = step.target + '.' + randomUUID();
          await fs.promises.writeFile(step.temp, step.image.bytes, { flag: 'wx' });
        }
      }
      if (expected && destination(this, id) !== expected) throw new Error('图库副本已更改，请重新检查');
      const first = steps[0];
      if (steps.length === 2 && fs.existsSync(first.target)) {
        const backup = first.target + '.' + randomUUID();
        await fs.promises.rename(first.target, backup);
        first.backup = backup;
      }
      try {
        for (const step of steps) {
          if (step.temp) await fs.promises.rename(step.temp, step.target);
          step.done = true;
        }
      } catch (error) {
        if (first.backup) await fs.promises.rename(first.backup, first.target);
        else if (first.done && first.image) await fs.promises.unlink(first.target);
        throw error;
      }
      for (const { layer, image } of steps) {
        if (image) this.register(id, layer, image.info);
        else delete record[layer];
      }
      if (first.backup) await fs.promises.unlink(first.backup).catch(e => console.warn('清理旧家具前层失败', e.code));
    } finally {
      for (const step of steps) {
        if (step.temp && !step.done) await fs.promises.unlink(step.temp).catch(() => {});
      }
    }
  }

  async remove(id, layer) {
    this.local(id, layer);
    for (const key of layer === 'back' ? ['front', 'back'] : ['front']) {
      const target = this.local(id, key);
      await fs.promises.rm(target, { force: true });
      const record = this.records.get(id);
      if (record) delete record[key];
      this.cache = null;
    }
  }

  async folder(directory) {
    const session = await FurnitureImport.open(this, directory);
    const rows = (session.report()?.rows || []).filter(row => row.id);
    if (!rows.length) return '未找到匹配的图片，请按家具编号命名并放在所选目录的第一层';
    const selected = rows.filter(row => row.selected).map(row => row.key);
    const { imported } = selected.length ? await session.confirm(selected) : { imported: 0 };
    const failed = rows.length - imported;
    return '已导入 ' + imported + ' 张图片' + (failed ? '，失败 ' + failed + ' 件' : '');
  }
}

module.exports = { FurnitureLibrary, byId, inspect };
