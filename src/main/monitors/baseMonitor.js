const EventEmitter = require('events');
const fs = require('fs');

/**
 * Base class for read-only local AI tool status monitors.
 * Emits:
 *   - 'status': { tool, label, state: 'idle'|'working'|'approval'|'completed'|'error', detail, timestamp }
 */
class BaseMonitor extends EventEmitter {
  constructor(toolId, label, pollIntervalMs = 1200) {
    super();
    this.toolId = toolId;
    this.label = label;
    this.defaultPollIntervalMs = pollIntervalMs;
    this.pollIntervalMs = pollIntervalMs;
    this.enabled = true;
    this.state = 'idle';
    this.timer = null;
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

  setPollInterval(ms) {
    const next = ms || this.defaultPollIntervalMs;
    if (next === this.pollIntervalMs) return;
    this.pollIntervalMs = next;
    // Leave native file notifications, open cursors and task state intact.
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = setInterval(() => this._safeTick(), next);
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
    } catch {
      // Keep monitor resilient if log files are temporarily locked or missing.
    }
  }

  async poll() {
    // Subclasses override this.
  }

  _emitState(nextState, detail = '', stillWorking = false, force = false) {
    if (!force && nextState === this.state && nextState !== 'completed') {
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
}

module.exports = { BaseMonitor };
