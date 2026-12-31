const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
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
      if (offset + 12 > bytes.length) throw new Error('PNG 数据不完整');
      const chunk = bytes.toString('latin1', offset + 4, offset + 8);
      offset += 12 + bytes.readUInt32BE(offset);
      if (offset > bytes.length) throw new Error('PNG 数据不完整');
      if (chunk === 'acTL') throw new Error('请选择静态 PNG 图片');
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
  if (!stat?.isFile() || !stat.size || stat.size > MAX_BYTES) {
    throw new Error('请选择不超过 8 MB 的本地图片，不支持链接');
  }
}

function sameSize(a, b) {
  return a?.w === b?.w && a?.h === b?.h;
}

// Only the file chooser supplies a source path. Both the stored file and
// protocol route are derived exclusively from known IDs and the two layers.
class FurnitureLibrary {
  constructor(directory, decodePng) {
    this.directory = directory;
    this.decodePng = decodePng;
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
      checkFile(await fs.promises.lstat(target));
      const bytes = await fs.promises.readFile(target);
      const info = inspect(bytes);
      if (info.type !== image.type || !sameSize(image, info)) throw new Error('图片已变化');
      return new Response(bytes, { headers: {
        'Content-Type': image.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      } });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  async put(id, layer, source) {
    const target = this.local(id, layer);
    checkFile(await fs.promises.lstat(source));
    const bytes = await fs.promises.readFile(source);
    const info = inspect(bytes);
    if (info.type === 'image/png') {
      if (this.decodePng && !this.decodePng(bytes)) throw new Error('无法解码 PNG 图片');
    }
    const record = this.records.get(id);
    if (layer === 'front' && !sameSize(record?.back, info)) {
      throw new Error('请先导入底图，前景图宽高须与底图完全相同');
    }
    await fs.promises.mkdir(this.directory, { recursive: true });
    const temporary = target + '.' + randomUUID();
    try {
      await fs.promises.writeFile(temporary, bytes, { flag: 'wx' });
      await fs.promises.rename(temporary, target);
    } catch (err) {
      await fs.promises.unlink(temporary).catch(() => {});
      throw err;
    }
    this.register(id, layer, info);
    // A hidden, incompatible front must never reappear when a later back
    // happens to use the original dimensions. Only remove the library copy.
    if (layer === 'back' && record?.front && !sameSize(record.front, info)) {
      await this.remove(id, 'front');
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
    const files = await fs.promises.readdir(directory, { withFileTypes: true });
    const names = new Map(files.filter(e => e.isFile()).map(e => [e.name.toLowerCase(), e.name]));
    const errors = [];
    let imported = 0;
    for (const { id, name } of catalog) {
      let backFailed = false;
      for (const layer of layers) {
        const stems = layer === 'back' ? [id + '.back', id] : [id + '.front'];
        const file = stems.flatMap(s => [s + '.png', s + '.webp']).map(n => names.get(n.toLowerCase())).find(Boolean);
        if (!file || backFailed) continue;
        try {
          await this.put(id, layer, path.join(directory, file));
          imported++;
        } catch (err) {
          backFailed = true;
          errors.push(name + ' ' + err.message);
        }
      }
    }
    if (!imported && !errors.length) return '未找到匹配的图片，请按家具编号命名并放在所选目录的第一层';
    return '已导入 ' + imported + ' 张图片' +
      (errors.length ? '，失败 ' + errors.length + ' 件。' + errors.slice(0, 3).join('、') : '');
  }
}

module.exports = { FurnitureLibrary, byId, inspect };
