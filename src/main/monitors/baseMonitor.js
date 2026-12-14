const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

/**
 * Base class for read-only local AI tool status monitors.
 * Emits:
 *   - 'status': { tool, label, state: 'idle'|'working'|'completed'|'error', detail, timestamp }
 */
class BaseMonitor extends EventEmitter {
  constructor(toolId, label, pollIntervalMs = 1200) {
    super();
    this.toolId = toolId;
    this.label = label;
    this.pollIntervalMs = pollIntervalMs;
    this.enabled = true;
    this.state = 'idle';
    this.timer = null;
    this.initialized = false;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.stop();
      this._emitState('idle', '监测已暂停');
    } else if (!this.timer) {
      this.start();
    }
  }

  start() {
    if (!this.enabled || this.timer) return;
    this._safeTick();
    this.timer = setInterval(() => this._safeTick(), this.pollIntervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async _safeTick() {
    try {
      await this.poll();
      this.initialized = true;
    } catch {
      // Keep monitor resilient if log files are temporarily locked or missing.
    }
  }

  async poll() {
    // Subclasses override this.
  }

  _emitState(nextState, detail = '', stillWorking = false) {
    if (nextState === this.state && nextState !== 'completed') {
      return;
    }
    this.state = stillWorking ? 'working' : nextState;
    this.emit('status', {
      tool: this.toolId,
      label: this.label,
      state: nextState,
      ...(stillWorking ? { stillWorking: true } : {}),
      detail,
      timestamp: Date.now(),
    });
  }

  /**
   * Reads the tail of a file up to maxBytes safely.
   */
  static readTail(filePath, maxBytes = 65536) {
    if (!filePath || !fs.existsSync(filePath)) return '';
    const stat = fs.statSync(filePath);
    if (stat.size === 0) return '';
    const start = Math.max(0, stat.size - maxBytes);
    const len = stat.size - start;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      return buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Finds the most recently modified file matching predicate recursively.
   */
  static findLatestFile(rootDir, predicate, maxDepth = 4) {
    if (!rootDir || !fs.existsSync(rootDir)) return null;
    let best = null;

    function walk(dir, depth) {
      if (depth > maxDepth) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && predicate(entry.name, full)) {
          try {
            const st = fs.statSync(full);
            if (!best || st.mtimeMs > best.mtimeMs) {
              best = { path: full, mtimeMs: st.mtimeMs, size: st.size };
            }
          } catch {
            // Ignore transient files.
          }
        }
      }
    }

    walk(rootDir, 0);
    return best;
  }
}

module.exports = { BaseMonitor };
