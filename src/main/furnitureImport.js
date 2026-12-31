const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const catalog = require('./furnitureCatalog.json');

const names = new Map(catalog.map(({ id }) => [id.toLowerCase(), id]));
const sameSize = (a, b) => !!a && !!b && a.w === b.w && a.h === b.h;
const size = image => image && { w: image.w, h: image.h };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function directoryStamp(directory) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory()) throw new Error('请选择本地文件夹，不支持链接');
  return JSON.stringify([fs.realpathSync(directory), stat.dev, stat.ino, stat.birthtimeMs]);
}

function fileStamp(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('仅接受本地普通文件，不支持链接');
  return [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs];
}

function destination(library, id) {
  const record = library.records.get(id);
  return JSON.stringify(['back', 'front'].map(layer => [
    record?.[layer]?.url, fileStamp(library.local(id, layer)),
  ]));
}

function errorMessage(error) {
  // Do not send filesystem errors (which contain absolute paths) over IPC.
  if (error.code === 'ENOENT') return '文件已移除，请重新选择或重试';
  if (error.code === 'ENOSPC') return '磁盘空间不足';
  return error.code ? '无法读写图片，请检查文件权限' : error.message;
}

function candidate(file, id, layer) {
  return { key: randomUUID(), file, id, layer };
}

function match(file) {
  const parts = /^(.*?)(?:\.(back|front))?\.(png|webp)$/i.exec(file);
  const id = parts && names.get(parts[1].toLowerCase());
  return candidate(file, id || '', parts?.[2]?.toLowerCase() || 'back');
}

// The settings page only sees a report and opaque keys. Paths, fingerprints
// and the binding for each key never round-trip through the renderer.
class FurnitureImport {
  constructor(library, directory) {
    this.library = library;
    this.directory = directory;
    this.owner = directoryStamp(directory);
    this.entries = [];
  }

  static async open(library, source, id, layer) {
    if (id) library.local(id, layer);
    const session = new FurnitureImport(library, id ? path.dirname(source) : source);
    if (id) {
      session.entries.push(candidate(path.basename(source), id, layer));
    } else {
      const files = await fs.promises.readdir(source, { withFileTypes: true });
      session.entries = files.filter(file => !file.isDirectory()).map(file => match(file.name));
    }
    await session.inspect(session.entries);
    return session;
  }

  report() {
    if (!this.entries.length) return;
    return { token: this.token, rows: this.entries.map(entry => entry.row) };
  }

  checkOwner() {
    if (directoryStamp(this.directory) !== this.owner) throw new Error('来源目录已更改，请重新选择');
  }

  async inspect(entries) {
    this.checkOwner();
    for (const entry of entries) {
      entry.issue = '';
      entry.info = undefined;
      entry.warning = '';
      if (!/\.(png|webp)$/i.test(entry.file)) {
        entry.issue = '仅支持静态 PNG 和 WebP 图片';
      } else if (!entry.id) {
        entry.issue = '未识别家具编号，可手动绑定';
      } else {
        try {
          const file = path.join(this.directory, entry.file);
          const image = await this.library.readSource(file, true);
          entry.target = destination(this.library, entry.id);
          entry.source = JSON.stringify(fileStamp(file));
          entry.hash = digest(image.bytes);
          entry.info = image.info;
          entry.warning = image.warning;
        } catch (error) { entry.issue = errorMessage(error); }
      }
    }
    this.buildRows();
  }

  buildRows() {
    this.token = randomUUID();
    const groups = new Map();
    for (const entry of this.entries) {
      const { key, file, id, layer, issue, info, warning } = entry;
      const record = this.library.records.get(id);
      const row = entry.row = {
        key, file, id, layer, w: info?.w || 0, h: info?.h || 0,
        old: size(record?.[layer]), back: size(record?.back),
        error: issue, warning, selected: false, duplicate: false,
      };
      if (issue) continue;
      if (layer === 'back' && record?.front && !sameSize(record.front, info)) {
        row.removeFront = size(record.front);
      }
      if (!groups.has(id)) groups.set(id, { back: [], front: [] });
      groups.get(id)[layer].push(row);
    }
    for (const { back, front } of groups.values()) {
      for (const row of back) {
        row.duplicate = back.length > 1;
        row.selected = !row.duplicate && !row.removeFront;
      }
      for (const row of front) {
        if (!sameSize(row.back, row) && !back.some(other => sameSize(other, row))) {
          row.error = row.back || back.length ? '前层尺寸与底图不符' : '缺少底图，需先导入同尺寸底图';
        }
      }
      const valid = front.filter(row => !row.error);
      for (const row of valid) {
        row.duplicate = valid.length > 1;
        row.selected = !row.duplicate && sameSize(back.find(other => other.selected) || row.back, row);
      }
    }
  }

  async bind(binding) {
    const { key, id, layer } = binding || {};
    const entry = this.entries.find(e => e.key === key);
    if (!entry || entry.id || !/\.(png|webp)$/i.test(entry.file)) throw new Error('请选择未识别的图片');
    this.library.local(id, layer);
    Object.assign(entry, { id, layer });
    await this.inspect([entry]);
  }

  async retry() {
    await this.inspect(this.entries.filter(entry => entry.row.error));
  }

  selection(keys) {
    if (!Array.isArray(keys) || !keys.length || keys.length > this.entries.length) throw new Error('请选择待导入的图片');
    const pending = new Set(keys);
    if (pending.size !== keys.length) throw new Error('导入选择已失效，请重新检查');
    const groups = new Map();
    for (const entry of this.entries) {
      if (!pending.delete(entry.key)) continue;
      if (entry.row.error) throw new Error('无法导入未通过检查的图片');
      if (!groups.has(entry.id)) groups.set(entry.id, {});
      const pair = groups.get(entry.id);
      if (pair[entry.layer]) throw new Error('同一件家具的每个图层只能选择一张图片');
      pair[entry.layer] = entry;
    }
    if (pending.size) throw new Error('导入选择已失效，请重新检查');
    for (const { back, front } of groups.values()) {
      if (front && !sameSize(back?.info || front.row.back, front.info)) {
        throw new Error('前层须与选中的底图尺寸相同');
      }
    }
    return groups;
  }

  async verifiedImage(entry) {
    this.checkOwner();
    const file = path.join(this.directory, entry.file);
    if (entry.source !== JSON.stringify(fileStamp(file))) throw new Error('来源文件已变化，请重新检查');
    const image = await this.library.readSource(file);
    if (entry.hash !== digest(image.bytes)) throw new Error('来源内容已变化，请重新检查');
    return image;
  }

  async confirm(keys) {
    const groups = this.selection(keys);
    const changed = [];
    let imported = 0;
    for (const [id, pair] of groups) {
      const images = {};
      try {
        for (const layer of ['back', 'front']) {
          if (pair[layer]) images[layer] = await this.verifiedImage(pair[layer]);
        }
        const expected = (pair.back || pair.front).target;
        if (Object.values(pair).some(entry => expected !== entry.target)) {
          throw new Error('图库副本已更改，请重新检查');
        }
        await this.library.install(id, images, expected);
        changed.push(id);
        imported += Object.keys(images).length;
      } catch (error) {
        for (const entry of Object.values(pair)) entry.issue = errorMessage(error);
      }
    }
    // Keep failures and unrecognized files for manual binding or retry, but
    // never reselect a successful copy or one the user deliberately unchecked.
    this.entries = this.entries.filter(entry => entry.issue || entry.row.error);
    this.buildRows();
    return { changed, imported };
  }
}

module.exports = { FurnitureImport, sameSize, destination, errorMessage };
