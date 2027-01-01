const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BLOCK_SIZE = 512;
const DEFAULT_MAX_FILES = 5000;
const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;

function sanitizeEntryPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) {
    throw new Error('归档路径无效');
  }
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`归档路径越界: ${rawPath}`);
  }
  const parts = normalized.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) {
    throw new Error(`归档路径包含非法段: ${rawPath}`);
  }
  return parts.join('/');
}

function writeOctal(buf, offset, length, value) {
  const str = Math.max(0, Math.floor(value)).toString(8);
  if (str.length >= length) throw new Error('归档字段数值超出 ustar 上限');
  const padded = str.padStart(length - 1, '0');
  buf.write(padded, offset, length - 1, 'ascii');
  buf[offset + length - 1] = 0;
}

function splitUstarPath(relPath) {
  const byteLen = Buffer.byteLength(relPath, 'utf8');
  if (byteLen <= 100) return { prefix: '', name: relPath };
  let idx = relPath.indexOf('/');
  while (idx > 0) {
    const prefix = relPath.slice(0, idx);
    const name = relPath.slice(idx + 1);
    if (Buffer.byteLength(prefix, 'utf8') <= 155 && Buffer.byteLength(name, 'utf8') <= 100) {
      return { prefix, name };
    }
    idx = relPath.indexOf('/', idx + 1);
  }
  return null;
}

function createHeaderBlock({ name, prefix = '', size, typeflag = '0', mode = 0o644 }) {
  const header = Buffer.alloc(BLOCK_SIZE, 0);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name, 'utf8')), 'utf8');
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0); // deterministic mtime
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeflag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefix) {
    header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix, 'utf8')), 'utf8');
  }
  let sum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) sum += header[i];
  const chk = sum.toString(8).padStart(6, '0');
  header.write(chk, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function createPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body, 'utf8') + 1;
  while (true) {
    const line = `${len}${body}`;
    const actual = Buffer.byteLength(line, 'utf8');
    if (actual === len) return Buffer.from(line, 'utf8');
    len = actual;
  }
}

function padBlock(size) {
  const rem = size % BLOCK_SIZE;
  return rem === 0 ? Buffer.alloc(0) : Buffer.alloc(BLOCK_SIZE - rem, 0);
}

/**
 * Pack an array of `{ relPath, filePath }` or `{ relPath, content }` entries
 * into a deterministic `.tar.gz` file.
 */
function packTarGz(entries, outputPath) {
  const normalized = entries
    .map(entry => ({ ...entry, relPath: sanitizeEntryPath(entry.relPath) }))
    .sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const chunks = [];
  const seen = new Set();
  for (const entry of normalized) {
    if (seen.has(entry.relPath)) throw new Error(`重复的归档路径: ${entry.relPath}`);
    seen.add(entry.relPath);
    const data = entry.content !== undefined
      ? (Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content))
      : fs.readFileSync(entry.filePath);
    const split = splitUstarPath(entry.relPath);
    if (!split) {
      const paxData = createPaxRecord('path', entry.relPath);
      chunks.push(createHeaderBlock({
        name: 'PaxHeader/' + crypto.createHash('sha256').update(entry.relPath).digest('hex').slice(0, 32),
        size: paxData.length,
        typeflag: 'x',
      }));
      chunks.push(paxData, padBlock(paxData.length));
      chunks.push(createHeaderBlock({
        name: entry.relPath.slice(-100),
        size: data.length,
        typeflag: '0',
      }));
    } else {
      chunks.push(createHeaderBlock({
        name: split.name,
        prefix: split.prefix,
        size: data.length,
        typeflag: '0',
      }));
    }
    chunks.push(data, padBlock(data.length));
  }
  // End-of-archive marker: two zero blocks.
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0));

  const tarBuffer = Buffer.concat(chunks);
  const gzBuffer = zlib.gzipSync(tarBuffer, { level: 9 });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, gzBuffer);
  const sha256 = crypto.createHash('sha256').update(gzBuffer).digest('hex');
  return { size: gzBuffer.length, unpackedSize: tarBuffer.length, sha256 };
}

function readString(buf, start, end) {
  let stop = start;
  while (stop < end && buf[stop] !== 0) stop++;
  return buf.toString('utf8', start, stop);
}

function readOctal(buf, start, end) {
  const raw = readString(buf, start, end).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) throw new Error(`归档八进制字段非法: ${raw}`);
  return parseInt(raw, 8);
}

function verifyChecksum(block) {
  const expected = readOctal(block, 148, 156);
  let unsignedSum = 0;
  let signedSum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    const byte = i >= 148 && i < 156 ? 0x20 : block[i];
    unsignedSum += byte;
    signedSum += byte > 127 ? byte - 256 : byte;
  }
  return expected === unsignedSum || expected === signedSum;
}

function parsePaxPath(buf) {
  let offset = 0;
  let overridePath = null;
  while (offset < buf.length) {
    const space = buf.indexOf(0x20, offset);
    if (space < 0) break;
    const len = parseInt(buf.toString('ascii', offset, space), 10);
    if (!Number.isSafeInteger(len) || len <= 0 || offset + len > buf.length) break;
    const record = buf.toString('utf8', space + 1, offset + len);
    const trimmed = record.endsWith('\n') ? record.slice(0, -1) : record;
    const eq = trimmed.indexOf('=');
    if (eq > 0 && trimmed.slice(0, eq) === 'path') {
      overridePath = trimmed.slice(eq + 1);
    }
    offset += len;
  }
  return overridePath;
}

function isZeroBlock(buf, offset) {
  for (let i = 0; i < BLOCK_SIZE; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

/**
 * Safely extract a `.tar.gz` archive into `destDir` using streaming gunzip
 * with hard file count and byte caps.
 */
async function unpackTarGz(archivePath, destDir, options = {}) {
  const maxFiles = options.maxFiles || DEFAULT_MAX_FILES;
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
  const rootDir = path.resolve(destDir);
  fs.mkdirSync(rootDir, { recursive: true });

  const tarBuffer = await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const input = fs.createReadStream(archivePath);
    const gunzip = zlib.createGunzip();
    const fail = err => {
      input.destroy();
      gunzip.destroy();
      reject(err);
    };
    input.on('error', fail);
    gunzip.on('error', fail);
    gunzip.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        fail(new Error('增量包解压体积超过安全上限'));
        return;
      }
      chunks.push(chunk);
    });
    gunzip.on('end', () => resolve(Buffer.concat(chunks, total)));
    input.pipe(gunzip);
  });

  let offset = 0;
  let files = 0;
  let totalBytes = 0;
  let paxPath = null;

  while (offset + BLOCK_SIZE <= tarBuffer.length) {
    if (isZeroBlock(tarBuffer, offset)) break;
    const header = tarBuffer.subarray(offset, offset + BLOCK_SIZE);
    if (!verifyChecksum(header)) throw new Error('增量归档校验和无效');

    const typeByte = header[156];
    const typeflag = typeByte === 0 ? '0' : String.fromCharCode(typeByte);
    const size = readOctal(header, 124, 136);
    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuffer.length) throw new Error('增量归档内容被截断');

    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    offset = dataStart + paddedSize;

    if (typeflag === 'x') {
      paxPath = parsePaxPath(tarBuffer.subarray(dataStart, dataEnd));
      continue;
    }

    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 500);
    const rawPath = paxPath || (prefix ? `${prefix}/${name}` : name);
    paxPath = null;

    if (typeflag === '5') {
      const safeDir = sanitizeEntryPath(rawPath);
      const targetDir = path.resolve(rootDir, safeDir);
      if (targetDir !== rootDir && !targetDir.startsWith(rootDir + path.sep)) {
        throw new Error(`归档目录路径越界: ${rawPath}`);
      }
      fs.mkdirSync(targetDir, { recursive: true });
      continue;
    }

    if (typeflag !== '0') {
      throw new Error(`不支持的归档条目类型: ${typeflag}`);
    }

    files++;
    if (files > maxFiles) throw new Error('增量包文件数量超过安全上限');
    totalBytes += size;
    if (totalBytes > maxBytes) throw new Error('增量包解压总大小超过安全上限');

    const safePath = sanitizeEntryPath(rawPath);
    const targetPath = path.resolve(rootDir, safePath);
    if (!targetPath.startsWith(rootDir + path.sep)) {
      throw new Error(`归档文件路径越界: ${rawPath}`);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const content = tarBuffer.subarray(dataStart, dataEnd);
    fs.writeFileSync(targetPath, content, { flag: 'wx' });
    options.onFile?.({ relPath: safePath, content });
  }

  return { files, totalBytes };
}

module.exports = { packTarGz, unpackTarGz, sanitizeEntryPath };
