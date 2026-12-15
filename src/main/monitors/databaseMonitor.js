const fs = require('node:fs/promises');
const { SessionMonitor, STALE_MS } = require('./sessionMonitor');

// An immutable snapshot per poll. Only IDs, timestamps and lifecycle flags
// leave SQLite. No connection or read transaction is held between polls.
class DatabaseMonitor extends SessionMonitor {
  constructor(tool, label, paths) {
    super(tool, label, 1200);
    this.paths = [...new Set(paths)];
  }

  async listFiles() {
    const files = this.files;
    const rows = new Map();
    for (const file of this.paths) {
      const stat = await fs.lstat(file).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!stat?.isFile() || !stat.size) continue;
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        // Repeat the small query even if mtime is unchanged. WAL writes can
        // reuse the same pages while the client keeps the database open.
        for (const row of this.snapshot(db)) {
          if (row.session && row.turn && row.time > Date.now() - STALE_MS) {
            rows.set(file + '\0' + row.session, row);
          }
        }
      } finally {
        db.close();
      }
    }
    if (files !== this.files) return [];
    this.rows = rows;
    return [...rows.keys()];
  }

  readChanges(key, files) {
    const row = this.rows.get(key);
    const previous = files.get(key);
    if (previous?.turn === row.turn && previous.state === row.state) return;
    files.set(key, row);
    if (row.state === 'start') {
      if (previous?.turn !== row.turn) this.setApprovals(key, new Set());
      this.update(key, 'start');
      return;
    }
    // A fast request can start and finish entirely between two samples.
    // Ignore completed history when starting up or re-enabling a monitor.
    if (!row.requireStart && !this.baseline && row.state === 'done' && row.time >= this.since && !this.active.has(key)) {
      this.update(key, 'start');
    }
    this.update(key, row.state);
  }
}

module.exports = { DatabaseMonitor };
