const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { SessionMonitor, STALE_MS } = require('./sessionMonitor');
const { BaseMonitor } = require('./baseMonitor');

class DshMonitor extends SessionMonitor {
  constructor(dshDir) {
    super('dsh', 'DSH 客户端', 1500);
    this.dshDir = dshDir || path.join(os.homedir(), '.dsh');
    this.log = path.join(this.dshDir, 'logs', 'desktop-next.log');
    this.quiesceMs = 3500;
  }

  async listFiles() {
    const dir = path.join(this.dshDir, 'storages', 'session_projcache', 'sessions');
    try {
      const files = await fs.readdir(dir, { withFileTypes: true });
      return files.filter(f => f.isFile() && /^session-.*\.json$/.test(f.name)).map(f => path.join(dir, f.name));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      return [this.log]; // Legacy clients without session projections.
    }
  }

  async readChanges(file, files) {
    const stat = await fs.lstat(file);
    if (files !== this.files || !stat.isFile()) return;
    const prev = files.get(file);
    if (file === this.log) return this.readLegacyLog(stat, prev);
    if (prev && prev.mtime === stat.mtimeMs && prev.size === stat.size && prev.ino === stat.ino) {
      if (Date.now() - prev.lastChange > STALE_MS) this.update(file, 'cancel');
      return;
    }
    // A snapshot can be mid-rewrite. Only advance after a complete, valid boundary.
    const raw = await fs.readFile(file, 'utf8');
    if (files !== this.files) return;
    const rows = JSON.parse(raw)?.record?.rows;
    const boundary = rows?.turnBoundary?.val;
    const start = boundary?.openTurnStartSeq;
    const open = Number.isInteger(start) ? true : start === null ? false : rows?.approvalState?.val?.turnOpen;
    if (typeof open !== 'boolean') return;
    const turns = boundary?.lastTurn ?? rows.sessionStats?.val?.turns;
    const promptAt = rows.sessionListMetadata?.val?.lastPromptAt;
    const lastChange = prev ? Date.now() : Math.max(stat.mtimeMs, Number(promptAt) || 0);
    files.set(file, { mtime: stat.mtimeMs, size: stat.size, ino: stat.ino, lastChange, open, turns });
    if (open) {
      if (Date.now() - lastChange < STALE_MS) this.update(file, 'start');
    } else if (prev?.open) {
      this.update(file, 'done');
    } else if ((prev && Number.isInteger(turns) && turns > prev.turns) ||
        (!prev && !this.baseline && promptAt >= this.since && turns > 0)) {
      // A short round can start and finish entirely between two samples.
      this.update(file, 'start');
      this.update(file, 'done');
    }
  }

  readLegacyLog(stat, prev) {
    const file = this.log;
    const now = Date.now();
    if (!prev || stat.size < prev.size) {
      this.files.set(file, { size: stat.size });
      this.lastChangeAt = 0;
      this.update(file, 'cancel');
    } else if (stat.size > prev.size) {
      const lines = BaseMonitor.readTail(file, Math.min(stat.size - prev.size, 8192));
      prev.size = stat.size;
      if (!lines.split(/\r?\n/).some(line => !/model listing from|host\.process\] exit/i.test(line)
        && /running task|streaming|llm.*(?:request|response)|turn[._ ]start/i.test(line))) return;
      this.lastChangeAt = now;
      this.update(file, 'start');
    } else if (this.lastChangeAt && now - this.lastChangeAt >= this.quiesceMs) {
      this.lastChangeAt = 0;
      this.update(file, 'done');
    }
  }
}

module.exports = { DshMonitor };
