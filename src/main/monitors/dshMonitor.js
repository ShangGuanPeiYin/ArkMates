const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { SessionMonitor, STALE_MS } = require('./sessionMonitor');
const { BaseMonitor } = require('./baseMonitor');
const { sessionLogs, readTurns } = require('./dshTurns');

class DshMonitor extends SessionMonitor {
  constructor(dshDir) {
    super('dsh', 'DSH 客户端', 1500);
    this.dshDir = dshDir || path.join(os.homedir(), '.dsh');
    this.log = path.join(this.dshDir, 'logs', 'desktop-next.log');
    this.quiesceMs = 3500;
    this.watchDir = path.join(this.dshDir, 'sessions');
  }

  async listFiles() {
    const dir = path.join(this.dshDir, 'storages', 'session_projcache', 'sessions');
    this.logs = await sessionLogs(this.watchDir, dir).catch(() => new Map());
    try {
      const files = await fs.readdir(dir, { withFileTypes: true });
      const snapshots = files.filter(f => f.isFile() && /^session-.*\.json$/.test(f.name)).map(f => path.join(dir, f.name));
      return [...new Set([...this.logs.keys(), ...snapshots])];
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      return this.logs.size ? [...this.logs.keys()] : [this.log];
    }
  }

  async snapshot(file, cursor) {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return;
    const key = [stat.ino, stat.mtimeMs, stat.size].join('|');
    if (cursor.key === key) return;
    const rows = JSON.parse(await fs.readFile(file, 'utf8'))?.record?.rows;
    const boundary = rows?.turnBoundary?.val;
    const start = boundary?.openTurnStartSeq;
    const open = Number.isInteger(start) ? true : start === null ? false : rows?.approvalState?.val?.turnOpen;
    if (typeof open !== 'boolean') return;
    cursor.key = key;
    const promptAt = rows.sessionListMetadata?.val?.lastPromptAt;
    return { open, start, seq: rows.turnBoundary?.seq, turns: boundary?.lastTurn ?? rows.sessionStats?.val?.turns,
      time: Math.max(stat.mtimeMs, Number(promptAt) || 0), promptAt };
  }

  async readChanges(file, files) {
    if (file === this.log) {
      const stat = await fs.lstat(file);
      if (files === this.files && stat.isFile()) this.readLegacyLog(stat, files.get(file));
      return;
    }
    const cursor = files.get(file) || { journal: {} };
    const log = this.logs.get(file);
    const [events, snapshot] = await Promise.all([
      log ? readTurns(log, cursor.journal).catch(() => []) : [],
      this.snapshot(file, cursor).catch(() => undefined),
    ]);
    if (files !== this.files) return;
    files.set(file, cursor);
    if (snapshot) events.push(snapshot);
    // The projection can arrive seconds after the journal. Both use the same
    // event sequence, so a delayed snapshot cannot undo a newer turn boundary.
    const changes = events.filter(e => !Number.isInteger(e.seq) || e.seq > (cursor.seq ?? -1) ||
      (e === snapshot && !log && e.seq === cursor.seq));
    const initial = cursor.open === undefined && (this.baseline || changes.every(e => e.time < this.since));
    const newSession = cursor.open === undefined && !initial;
    if (initial) changes.sort((a, b) => (a.seq ?? -1) - (b.seq ?? -1));
    for (const e of initial ? changes.slice(-1) : changes) {
      if (newSession && e.time < this.since) continue;
      if (Number.isInteger(e.seq) && e.seq < cursor.seq) continue;
      if (Number.isInteger(e.seq)) cursor.seq = e.seq;
      const time = Number(e.time) || Date.now();
      cursor.lastChange = initial ? time : Date.now();
      if (e.open) {
        if (!initial || Date.now() - time < STALE_MS) this.update(file, 'start');
      } else if (cursor.open) {
        this.update(file, e.cancelled ? 'cancel' : 'done');
      } else if (!initial && !e.cancelled && ((cursor.open === false && e.turns > cursor.turns) ||
          (cursor.open === undefined && e.promptAt >= this.since && e.turns > 0))) {
        this.update(file, 'start');
        this.update(file, 'done');
      }
      cursor.open = e.open;
      if (e.turns !== undefined) cursor.turns = e.turns;
      if (Number.isInteger(e.start)) cursor.start = e.start;
    }
    if (Date.now() - cursor.lastChange > STALE_MS) this.update(file, 'cancel');
    const { requests, sequence } = cursor.journal;
    if (requests) this.setApprovals(file, sequence < cursor.start ? new Set() : requests);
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
