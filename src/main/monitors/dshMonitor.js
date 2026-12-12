const fs = require('fs');
const os = require('os');
const path = require('path');
const { BaseMonitor } = require('./baseMonitor');

/**
 * Monitors local DSH NEXT (~/.dsh) activity logs and profile state updates.
 * Uses activity-to-quiescence transition detection since DSH plugins log streaming output.
 */
class DshMonitor extends BaseMonitor {
  constructor(dshDir) {
    super('dsh', 'DSH 客户端', 1500);
    this.dshDir = dshDir || path.join(os.homedir(), '.dsh');
    this.lastMtimeMs = 0;
    this.lastSize = 0;
    this.activeSince = 0;
    this.lastChangeAt = 0;
    this.quiesceMs = 3500;
  }

  getLatestActivityTarget() {
    const candidates = [
      path.join(this.dshDir, 'logs', 'desktop-next.log'),
      path.join(this.dshDir, 'profiles', 'desktop'),
    ];
    let best = null;
    for (const c of candidates) {
      if (!fs.existsSync(c)) continue;
      try {
        const st = fs.statSync(c);
        if (st.isFile()) {
          if (!best || st.mtimeMs > best.mtimeMs) {
            best = { mtimeMs: st.mtimeMs, size: st.size };
          }
        } else if (st.isDirectory()) {
          const found = BaseMonitor.findLatestFile(c, () => true, 3);
          if (found && (!best || found.mtimeMs > best.mtimeMs)) {
            best = { mtimeMs: found.mtimeMs, size: found.size };
          }
        }
      } catch {
        // Ignore transient lock.
      }
    }
    return best;
  }

  async poll() {
    const target = this.getLatestActivityTarget();
    if (!target) return;

    const now = Date.now();
    if (!this.initialized) {
      this.lastMtimeMs = target.mtimeMs;
      this.lastSize = target.size;
      return;
    }

    // Ignore background heartbeat lines like "[llm-deepseek-account] model listing" every 10 min
    const logPath = path.join(this.dshDir, 'logs', 'desktop-next.log');
    if (target.mtimeMs > this.lastMtimeMs || target.size !== this.lastSize) {
      const tail = BaseMonitor.readTail(logPath, 2048);
      const lastLine = tail.split(/\r?\n/).filter(Boolean).pop() || '';
      this.lastMtimeMs = target.mtimeMs;
      this.lastSize = target.size;

      if (lastLine.includes('model listing from') || lastLine.includes('host.process] exit')) {
        return;
      }

      if (!this.activeSince) {
        this.activeSince = now;
      }
      this.lastChangeAt = now;
      this._emitState('working', 'DSH 客户端正在运行...');
      return;
    }

    if (this.activeSince && now - this.lastChangeAt >= this.quiesceMs) {
      const durationMs = now - this.activeSince;
      this.activeSince = 0;
      if (durationMs >= 2000) {
        this._emitState('completed', 'DSH 客户端响应完成！');
      } else {
        this._emitState('idle', '');
      }
    }
  }
}

module.exports = { DshMonitor };
