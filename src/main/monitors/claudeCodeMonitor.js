const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { BaseMonitor } = require('./baseMonitor');

const MAX_READ = 4 * 1024 * 1024;
const STALE_MS = 30 * 60 * 1000;

// Return only lifecycle signals. Never put prompts, paths or responses into IPC.
function signal(row) {
  if (!row || row.isSidechain || row.isMeta || row.isCompactSummary || row.agentId) return;
  if (row.type === 'system') {
    if (row.subtype === 'turn_duration') return 'done';
    if (['turn_aborted', 'interrupted', 'cancelled'].includes(row.subtype)) return 'cancel';
    return;
  }
  const msg = row.message;
  if (!msg) return;
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  if (row.type === 'user') {
    if (row.promptSource === 'system' || row.origin?.kind === 'task-notification') return;
    if (blocks.some(b => b?.type === 'tool_result')) return;
    const text = typeof msg.content === 'string' ? msg.content : blocks.find(b => b?.type === 'text')?.text;
    if (typeof text === 'string' && /^\[Request interrupted by user\b/i.test(text)) return 'cancel';
    if (typeof text === 'string' && /^<(?:local-command|command-name|task-notification)\b/.test(text)) return;
    if (text || blocks.some(b => b?.type === 'image')) return 'start';
  }
  if (row.type !== 'assistant') return;
  if (row.isApiErrorMessage || ['cancelled', 'aborted', 'error'].includes(msg.stop_reason)) return 'cancel';
  if (msg.stop_reason !== 'end_turn' || blocks.some(b => b?.type === 'tool_use')) return;
  // Some clients repeat end_turn on the thinking block preceding the text.
  if (blocks.length && !blocks.some(b => b?.type === 'text')) return;
  return 'done';
}

class ClaudeCodeMonitor extends BaseMonitor {
  constructor(projectsDir) {
    super('claude', 'Claude Code', 1500);
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    this.projectsDir = projectsDir || path.join(home, 'projects');
    this.reset();
  }

  reset() {
    this.files = new Map();
    this.active = new Set();
    this.since = Date.now();
    this.baseline = true;
    this.scanning = false;
  }

  stop() {
    super.stop();
    this.reset(); // invalidate outstanding async reads and re-baseline on enable
  }

  update(file, event) {
    if (event === 'start') {
      if (this.active.has(file)) return;
      this.active.add(file);
      this._emitState('working', 'Claude Code 正在执行任务…');
    } else if (event && this.active.delete(file)) {
      if (event === 'done') {
        this._emitState('completed', 'Claude Code 已完成本轮回复。', this.active.size > 0);
      } else if (!this.active.size) {
        this._emitState('idle');
      }
    }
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
      cursor = { ino: stat.ino, offset: this.baseline ? stat.size : 0 };
      files.set(file, cursor);
    }
    if (cursor.offset === stat.size || cursor.incompleteSize === stat.size) {
      if (Date.now() - stat.mtimeMs > STALE_MS) this.update(file, 'cancel');
      return;
    }
    const handle = await fs.open(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(Math.min(MAX_READ, stat.size - cursor.offset));
      const { bytesRead } = await handle.read(buf, 0, buf.length, cursor.offset);
      if (!bytesRead || this.files !== files) return;
      // Only consume complete UTF-8 lines. Bound memory even for huge tool results.
      const data = buf.subarray(0, bytesRead);
      const end = data.lastIndexOf(10);
      if (end < 0) {
        if (bytesRead === MAX_READ) {
          cursor.offset += bytesRead;
          cursor.skip = true;
        } else if (cursor.offset + bytesRead === stat.size) {
          cursor.incompleteSize = stat.size;
        }
        return;
      }
      cursor.incompleteSize = undefined;
      const start = cursor.skip ? data.indexOf(10) + 1 : 0;
      cursor.skip = false;
      cursor.offset += end + 1;
      for (const line of data.toString('utf8', start, end + 1).split('\n')) {
        if (!line) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        // Forks can copy earlier turns into a newly created transcript.
        if (Date.parse(row?.timestamp) < this.since) continue;
        const event = signal(row);
        if (event === 'start' && row.uuid) {
          if (row.uuid === cursor.prompt) continue;
          cursor.prompt = row.uuid;
        }
        this.update(file, event);
      }
    } finally {
      await handle.close();
    }
  }

  async poll() {
    if (!this.enabled || this.scanning) return;
    this.scanning = true;
    const files = this.files;
    try {
      const list = dir => fs.readdir(dir, { withFileTypes: true });
      const projects = await list(this.projectsDir).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const seen = new Set();
      const unavailable = new Set();
      for (const project of projects) {
        if (files !== this.files) return;
        if (!project.isDirectory()) continue;
        const dir = path.join(this.projectsDir, project.name);
        let entries;
        try { entries = await list(dir); } catch { unavailable.add(dir); continue; }
        // Do not descend into session subdirectories containing subagents.
        for (const entry of entries) {
          if (entry.isFile() && entry.name.endsWith('.jsonl') && !entry.name.startsWith('agent-')) {
            seen.add(path.join(dir, entry.name));
          }
        }
      }
      const paths = [...seen];
      for (let i = 0; i < paths.length; i += 8) {
        if (files !== this.files) return;
        await Promise.allSettled(paths.slice(i, i + 8).map(file => this.readChanges(file, files)));
      }
      if (files !== this.files) return;
      for (const file of files.keys()) {
        if (!seen.has(file) && !unavailable.has(path.dirname(file))) {
          files.delete(file);
          this.update(file, 'cancel');
        }
      }
      this.baseline = false;
    } finally {
      if (files === this.files) this.scanning = false;
    }
  }
}

module.exports = { ClaudeCodeMonitor };
