const fs = require('node:fs/promises');
const { watch } = require('node:fs');
const { BaseMonitor } = require('./baseMonitor');
const path = require('node:path');
const { markerName } = require('./notifyApproval.cjs');

const STALE_MS = 30 * 60 * 1000;
const MAX_READ = 4 * 1024 * 1024;
const INITIAL_TAIL = 256 * 1024;

// One indicator per tool, one completion per session. Never forward transcript data.
class SessionMonitor extends BaseMonitor {
  constructor(...args) {
    super(...args);
    this.reset();
  }

  reset() {
    this.files = new Map();
    this.active = new Set();
    this.approvals = new Map();
    this.since = Date.now();
    this.baseline = true;
    this.scanning = false;
  }

  start() {
    if (!this.enabled || this.timer) return;
    super.start();
    // Native recursive notifications on Windows and macOS. Keep polling for
    // open writers, missed notifications and folders created after startup.
    if (!this.watchDir || !['win32', 'darwin'].includes(process.platform)) return;
    try {
      const watcher = watch(this.watchDir, { recursive: true, persistent: false }, () => {
        if (this.watcher !== watcher || this.pending) return;
        this.pending = setTimeout(() => {
          this.pending = null;
          if (this.watcher === watcher) this._safeTick();
        }, 100);
      });
      watcher.on('error', () => watcher.close());
      this.watcher = watcher;
    } catch { /* Missing or inaccessible folders are covered by polling. */ }
  }

  stop() {
    super.stop();
    this.watcher?.close();
    this.watcher = null;
    clearTimeout(this.pending);
    this.pending = null;
    this.reset();
    if (this.enabled) this.state = 'idle';
  }

  // Only the tool's aggregate status leaves this process. A decision never
  // counts as a completed turn, even when it closes the last prompt.
  setApprovals(file, requests) {
    if (!this.active.has(file)) return;
    const previous = this.approvals.get(file);
    if (requests.size) {
      this.approvals.set(file, new Set(requests));
      if ([...requests].some(id => !previous?.has(id))) this._emitState('approval', '', true);
    } else if (this.approvals.delete(file) && !this.approvals.size) {
      this._emitState('working', '', false, true);
    }
  }

  update(file, event) {
    if (event === 'start') {
      this.active.add(file);
      this._emitState('working', this.label + ' 正在执行任务…');
    } else if (event && this.active.delete(file)) {
      const cleared = this.approvals.delete(file);
      if (event === 'done') {
        this._emitState('completed', this.label + ' 已完成本轮回复。', this.active.size > 0);
      } else if (!this.active.size) this._emitState('idle');
      else if (cleared && !this.approvals.size) this._emitState('working', '', false, true);
    }
  }

  async poll() {
    if (!this.enabled || this.scanning) return;
    this.scanning = true;
    const files = this.files;
    try {
      const paths = await this.listFiles();
      if (files !== this.files) return;
      const seen = new Set(paths);
      for (let i = 0; i < paths.length; i += 8) {
        if (files !== this.files) return;
        // A locked or partially replaced session must not block the others.
        await Promise.allSettled(paths.slice(i, i + 8).map(file => this.readChanges(file, files)));
      }
      if (files !== this.files) return;
      for (const file of files.keys()) {
        if (!seen.has(file)) {
          files.delete(file);
          this.update(file, 'cancel');
        }
      }
      if (this.checkApprovals) {
        await Promise.allSettled([...this.active].map(file => this.checkApprovals(file, files)));
      }
      this.baseline = false;
    } finally {
      if (files === this.files) this.scanning = false;
    }
  }
}

async function entries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }); } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

class JsonlMonitor extends SessionMonitor {
  recordTime(row) {
    return Date.parse(row?.timestamp || row?.created_at);
  }

  async readChanges(file, files) {
    const stat = await fs.lstat(file);
    if (this.files !== files || !stat.isFile()) return;
    let cursor = files.get(file);
    if (cursor && (cursor.ino !== stat.ino || stat.size < cursor.offset)) {
      this.update(file, 'cancel');
      cursor = null;
    }
    if (!cursor) {
      // A bounded initial snapshot can restore ongoing work without replaying history.
      const offset = this.baseline ? Math.max(0, stat.size - INITIAL_TAIL) : 0;
      cursor = { ino: stat.ino, offset, skip: offset > 0, initial: this.baseline,
        historyEnd: this.baseline ? 0 : stat.size, lastWrite: stat.mtimeMs };
      files.set(file, cursor);
    }
    if (cursor.offset === stat.size || cursor.incompleteSize === stat.size) {
      if (cursor.mtime !== undefined && cursor.mtime !== stat.mtimeMs) cursor.lastWrite = stat.mtimeMs;
      cursor.mtime = stat.mtimeMs;
      if (Date.now() - cursor.lastWrite > STALE_MS) this.update(file, 'cancel');
      cursor.initial = false;
      return;
    }
    const handle = await fs.open(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(Math.min(MAX_READ, stat.size - cursor.offset));
      const { bytesRead } = await handle.read(buf, 0, buf.length, cursor.offset);
      if (!bytesRead || files !== this.files) return;
      const data = buf.subarray(0, bytesRead);
      const end = data.lastIndexOf(10);
      cursor.mtime = stat.mtimeMs;
      // Windows can leave mtime unchanged for the lifetime of an open writer.
      if (!cursor.initial) cursor.lastWrite = Date.now();
      if (end < 0) {
        if (bytesRead === MAX_READ) {
          cursor.offset += bytesRead;
          cursor.skip = true;
        } else cursor.incompleteSize = stat.size;
        cursor.initial = false;
        return;
      }
      const start = cursor.skip ? data.indexOf(10) + 1 : 0;
      cursor.skip = false;
      cursor.incompleteSize = undefined;
      let initialEvent;
      for (const line of data.toString('utf8', start, end + 1).split('\n')) {
        if (!line) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        const time = this.recordTime(row);
        // A newly discovered fork may contain entire completed rounds copied from another file.
        if (cursor.offset < cursor.historyEnd && time < this.since - 1000) continue;
        const event = this.signal(row, cursor);
        if (!event) continue;
        if (cursor.initial) {
          initialEvent = event;
          cursor.lastWrite = Number.isFinite(time) ? time : stat.mtimeMs;
        } else {
          this.update(file, event);
        }
      }
      cursor.offset += end + 1;
      cursor.initial = false;
      if (initialEvent === 'start' && Date.now() - cursor.lastWrite < STALE_MS) this.update(file, 'start');
    } finally {
      await handle.close();
    }
  }
}

// PermissionRequest is opt-in. Completion and tool results already appear in
// local transcripts, so no extra hook process is needed on every tool call.
class HookMonitor extends JsonlMonitor {
  async checkApprovals(file, files) {
    const cursor = files.get(file);
    const marker = path.join(this.hookHome, 'arkmates-approvals', markerName(file));
    let stat;
    try { stat = await fs.lstat(marker); } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (files !== this.files) return;
    const pending = stat?.isFile() && stat.mtimeMs > (cursor.progressAt ?? 0) &&
      Date.now() - stat.mtimeMs < STALE_MS;
    this.setApprovals(file, new Set(pending ? [stat.mtimeMs] : []));
  }
}

module.exports = { SessionMonitor, JsonlMonitor, HookMonitor, entries, STALE_MS };
