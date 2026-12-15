const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { JsonlMonitor, entries } = require('./sessionMonitor');

// Local Antigravity step enums. WAITING is distinct from queued, pending,
// running, and ordinary questions. Read only indices and state, never payloads.
const WAITING = 9;
const ASK_QUESTION = 138;
const NOTIFY_USER = 82;

function waitingSteps(file, firstStep) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return new Set(db.prepare(`SELECT idx FROM (
        SELECT idx, status, step_type FROM steps WHERE idx >= ? ORDER BY idx DESC LIMIT 256
      ) WHERE status = ? AND step_type NOT IN (?, ?)`)
      .all(firstStep, WAITING, ASK_QUESTION, NOTIFY_USER).map(row => row.idx));
  } finally {
    db.close();
  }
}

class AntigravityMonitor extends JsonlMonitor {
  constructor(brainDir) {
    super('antigravity', 'Antigravity', 1000);
    this.brainDir = brainDir || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  }

  async listFiles() {
    const files = [];
    for (const entry of await entries(this.brainDir)) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(this.brainDir, entry.name, '.system_generated', 'logs');
      if ((await entries(dir)).some(e => e.isFile() && e.name === 'transcript.jsonl')) {
        files.push(path.join(dir, 'transcript.jsonl'));
      }
    }
    return files;
  }

  async checkApprovals(file, files) {
    const cursor = files.get(file);
    const id = path.basename(path.resolve(file, '../../..'));
    const db = path.join(path.dirname(this.brainDir), 'conversations', id + '.db');
    const stat = await fs.lstat(db).catch(() => null);
    if (files !== this.files) return;
    if (!stat?.isFile()) {
      this.setApprovals(file, cursor.waiting || new Set());
      return;
    }
    // A running client may commit only to the WAL, leaving the main file
    // unchanged. Retry locked databases on the next poll.
    const wal = await fs.lstat(db + '-wal').catch(() => null);
    if (files !== this.files) return;
    const key = [stat.ino, stat.size, stat.mtimeMs, cursor.firstStep].join('|');
    if (wal?.size || cursor.dbKey !== key || cursor.hadWal) {
      const steps = waitingSteps(db, cursor.firstStep ?? 0);
      cursor.dbKey = key;
      cursor.hadWal = Boolean(wal?.size);
      this.setApprovals(file, steps);
    }
  }

  signal(row, cursor) {
    if (!row?.type) return;
    if (row.type === 'USER_INPUT') {
      cursor.firstStep = Number.isInteger(row.step_index) ? row.step_index : 0;
      cursor.waiting = new Set();
      cursor.dbKey = null;
    }
    if (Number.isInteger(row.step_index) && row.step_index >= (cursor.firstStep ?? 0)) {
      cursor.waiting ??= new Set();
      if (row.status === 'WAITING' && !['ASK_QUESTION', 'NOTIFY_USER'].includes(row.type)) {
        cursor.waiting.add(row.step_index);
        return 'start';
      }
      cursor.waiting.delete(row.step_index);
    }
    if (['CANCELLED', 'CANCELED', 'ABORTED', 'INTERRUPTED', 'ERROR', 'FAILED'].includes(row.status)) return 'cancel';
    if (row.type === 'USER_INPUT' || row.status === 'RUNNING') return 'start';
    if (row.type === 'PLANNER_RESPONSE') {
      return row.status === 'DONE' && !row.tool_calls?.length ? 'done' : 'start';
    }
  }
}

module.exports = { AntigravityMonitor };
