const fs = require('node:fs/promises');
const path = require('node:path');
const { zstdDecompressSync } = require('node:zlib');
const { entries } = require('./sessionMonitor');

const MAGIC = Buffer.from('28b52ffd', 'hex');
const WINDOW = 256 * 1024;

async function sessionLogs(dir, cacheDir) {
  const logs = new Map();
  if (!zstdDecompressSync) return logs;
  for (const group of await entries(dir)) {
    if (!group.isDirectory()) continue;
    const folder = path.join(dir, group.name);
    for (const session of await entries(folder)) {
      if (!session.isDirectory() || !session.name.startsWith('session-')) continue;
      logs.set(path.join(cacheDir, session.name + '.json'), path.join(folder, session.name, 'session.v4.jsonl.zstd'));
    }
  }
  return logs;
}

// Each append is a Zstd frame with one or more JSONL records. Keep only
// lifecycle metadata. A partial final frame is retried next poll.
async function readTurns(file, cursor) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) return [];
  if (cursor.ino !== stat.ino || cursor.size > stat.size) {
    cursor.offset = 0;
    cursor.size = undefined;
    cursor.sequence = -1;
    cursor.requests = new Set();
  }
  cursor.ino = stat.ino;
  if (cursor.size === stat.size) return [];
  const start = Math.max(cursor.offset || 0, stat.size - WINDOW);
  const handle = await fs.open(file, 'r');
  try {
    const data = Buffer.alloc(stat.size - start);
    const { bytesRead } = await handle.read(data, 0, data.length, start);
    const turns = [];
    let i = 0;
    let budget = 8 * 1024 * 1024;
    while (budget > 0 && (i = data.indexOf(MAGIC, i)) !== -1 && i < bytesRead) {
      let frame;
      try {
        frame = zstdDecompressSync(data.subarray(i, bytesRead), { info: true, maxOutputLength: 4 * 1024 * 1024 });
      } catch {
        i += MAGIC.length;
        continue;
      }
      if (!frame.engine.bytesWritten) break;
      // Node 22 can report success with partial output at EOF. Retry the
      // last frame on growth. Already handled sequences are filtered upstream.
      const frameStart = i;
      budget -= frame.buffer.length;
      i += frame.engine.bytesWritten;
      cursor.offset = start + (i === bytesRead ? frameStart : i);
      if (frame.buffer.at(-1) !== 10) continue;
      const text = frame.buffer.toString('utf8');
      if (!text.includes('turn/') && !text.includes('approval/')) continue;
      for (const line of text.split('\n')) {
        if (!line.includes('turn/') && !line.includes('approval/')) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (!Number.isInteger(row?.seq) || row.seq <= cursor.sequence) continue;
        // The projection can be ahead of this frame. Track journal IDs
        // independently so a snapshot cannot swallow an outstanding request.
        if (row.type === 'approval/asked' || row.type === 'approval/decided') {
          if (typeof row.data?.id !== 'string' || !row.data.id) continue;
          cursor.sequence = row.seq;
          if (row.type === 'approval/asked') cursor.requests.add(row.data.id);
          else cursor.requests.delete(row.data.id);
          turns.push({ seq: row.seq, open: true, time: row.time });
          continue;
        }
        if (!['turn/start', 'turn/end'].includes(row.type)) continue;
        cursor.sequence = row.seq;
        cursor.requests.clear();
        const kind = row.data?.reason?.kind;
        turns.push({ seq: row.seq, open: row.type === 'turn/start', turns: row.data?.turn,
          time: row.time, cancelled: !!kind && kind !== 'completed' });
      }
    }
    if (budget > 0) cursor.size = start + bytesRead;
    return turns;
  } finally {
    await handle.close();
  }
}

module.exports = { sessionLogs, readTurns };
