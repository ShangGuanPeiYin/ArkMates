const os = require('os');
const path = require('path');
const { BaseMonitor } = require('./baseMonitor');

/**
 * Monitors OpenAI Codex local session rollout-*.jsonl files.
 * Detects `task_started` -> working, and `task_complete` -> completed.
 */
class CodexMonitor extends BaseMonitor {
  constructor(sessionsDir) {
    super('codex', 'Codex', 1000);
    this.sessionsDir = sessionsDir || path.join(os.homedir(), '.codex', 'sessions');
    this.lastEventKey = '';
    this.activeFile = '';
    this.activeTurn = false;
  }

  parseLines(tailText) {
    const lines = tailText.split(/\r?\n/).filter(Boolean);
    const events = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (obj.type === 'event_msg' && obj.payload && obj.payload.type) {
          events.push({
            timestamp: obj.timestamp || '',
            kind: obj.payload.type,
          });
        }
      } catch {
        // Ignore truncated first line from tail read.
      }
    }
    return events;
  }

  async poll() {
    const latest = BaseMonitor.findLatestFile(
      this.sessionsDir,
      (name) => name.startsWith('rollout-') && name.endsWith('.jsonl'),
      4,
    );
    if (!latest) return;

    // Only react to recent activity on initial baseline establishment.
    const tail = BaseMonitor.readTail(latest.path, 65536);
    const events = this.parseLines(tail);
    if (events.length === 0) return;

    const lastRelevant = [...events].reverse().find((e) =>
      ['task_started', 'task_complete', 'turn_aborted'].includes(e.kind),
    );
    if (!lastRelevant) return;

    const eventKey = `${latest.path}|${lastRelevant.timestamp}|${lastRelevant.kind}`;

    if (!this.initialized || this.activeFile !== latest.path) {
      // On startup or switching to an older file, only treat recent unfinished task_started as working.
      const isFresh = Date.now() - latest.mtimeMs < 15000;
      this.activeFile = latest.path;
      this.lastEventKey = eventKey;
      if (isFresh && lastRelevant.kind === 'task_started') {
        this.activeTurn = true;
        this._emitState('working', 'Codex 正在执行任务...');
      } else {
        this.activeTurn = false;
        this._emitState('idle', '');
      }
      return;
    }

    if (eventKey === this.lastEventKey) {
      return;
    }
    this.lastEventKey = eventKey;

    if (lastRelevant.kind === 'task_started') {
      this.activeTurn = true;
      this._emitState('working', 'Codex 正在思考与执行...');
    } else if (lastRelevant.kind === 'task_complete') {
      if (this.activeTurn) {
        this.activeTurn = false;
        this._emitState('completed', 'Codex 任务已完成，快去查看结果！');
      } else {
        this._emitState('idle', '');
      }
    } else if (lastRelevant.kind === 'turn_aborted') {
      this.activeTurn = false;
      this._emitState('idle', '');
    }
  }
}

module.exports = { CodexMonitor };
