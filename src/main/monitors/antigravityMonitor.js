const fs = require('fs');
const os = require('os');
const path = require('path');
const { BaseMonitor } = require('./baseMonitor');

/**
 * Monitors local Antigravity brain transcript.jsonl logs.
 * Detects active turns (USER_INPUT / RUNNING / tool_calls > 0) -> working,
 * and final PLANNER_RESPONSE (status DONE, tool_calls === 0) -> completed.
 */
class AntigravityMonitor extends BaseMonitor {
  constructor(brainDir) {
    super('antigravity', 'Antigravity', 1000);
    this.brainDir = brainDir || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
    this.lastMarker = '';
    this.activeFile = '';
    this.activeTurn = false;
    this.lastWorkingAt = 0;
  }

  findLatestTranscript() {
    if (!fs.existsSync(this.brainDir)) return null;
    let best = null;
    let dirs;
    try {
      dirs = fs.readdirSync(this.brainDir, { withFileTypes: true });
    } catch {
      return null;
    }

    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const p = path.join(this.brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(p)) continue;
      try {
        const st = fs.statSync(p);
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = { path: p, convId: d.name, mtimeMs: st.mtimeMs, size: st.size };
        }
      } catch {
        // Ignore transient lock.
      }
    }
    return best;
  }

  parseSteps(tailText) {
    const lines = tailText.split(/\r?\n/).filter(Boolean);
    const steps = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (obj && obj.type) {
          steps.push({
            stepIndex: obj.step_index ?? -1,
            type: obj.type,
            status: obj.status || '',
            toolCount: Array.isArray(obj.tool_calls) ? obj.tool_calls.length : 0,
            createdAt: obj.created_at || '',
          });
        }
      } catch {
        // Ignore truncated first line.
      }
    }
    return steps;
  }

  classifyLastSteps(steps) {
    if (!steps || steps.length === 0) return { phase: 'idle', marker: '' };
    const last = steps[steps.length - 1];
    const marker = `${last.stepIndex}|${last.type}|${last.status}|${last.toolCount}|${last.createdAt}`;

    if (last.status === 'RUNNING' || last.type === 'USER_INPUT') {
      return { phase: 'working', marker };
    }
    if (last.type === 'PLANNER_RESPONSE') {
      if (last.toolCount > 0 || last.status !== 'DONE') {
        return { phase: 'working', marker };
      }
      return { phase: 'done', marker };
    }
    if (last.type === 'GENERIC' || last.type === 'SYSTEM_MESSAGE') {
      return { phase: 'working', marker };
    }
    return { phase: 'idle', marker };
  }

  async poll() {
    const latest = this.findLatestTranscript();
    if (!latest) return;

    const tail = BaseMonitor.readTail(latest.path, 65536);
    const steps = this.parseSteps(tail);
    const { phase, marker } = this.classifyLastSteps(steps);
    if (!marker) return;

    const fullMarker = `${latest.path}|${marker}`;

    if (!this.initialized || this.activeFile !== latest.path) {
      this.activeFile = latest.path;
      this.lastMarker = fullMarker;
      const isFresh = Date.now() - latest.mtimeMs < 15000;
      if (isFresh && phase === 'working') {
        this.activeTurn = true;
        this.lastWorkingAt = Date.now();
        this._emitState('working', 'Antigravity 正在思考与处理...');
      } else {
        this.activeTurn = false;
        this._emitState('idle', '');
      }
      return;
    }

    if (fullMarker === this.lastMarker) {
      // Safety fallback: if a turn went quiet for > 90s without final marker, return to idle.
      if (this.activeTurn && Date.now() - this.lastWorkingAt > 90000 && Date.now() - latest.mtimeMs > 15000) {
        this.activeTurn = false;
        this._emitState('idle', '');
      }
      return;
    }
    this.lastMarker = fullMarker;

    if (phase === 'working') {
      this.activeTurn = true;
      this.lastWorkingAt = Date.now();
      this._emitState('working', 'Antigravity 正在处理任务...');
    } else if (phase === 'done') {
      if (this.activeTurn) {
        this.activeTurn = false;
        this._emitState('completed', 'Antigravity 对话已完成！');
      } else {
        this._emitState('idle', '');
      }
    }
  }
}

module.exports = { AntigravityMonitor };
