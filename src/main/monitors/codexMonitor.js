const os = require('node:os');
const path = require('node:path');
const { HookMonitor, entries } = require('./sessionMonitor');

class CodexMonitor extends HookMonitor {
  constructor(sessionsDir) {
    super('codex', 'Codex', 1000);
    const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    this.sessionsDir = sessionsDir || path.join(home, 'sessions');
  }

  get watchDir() { return this.sessionsDir; }
  get hookHome() { return path.dirname(this.sessionsDir); }

  async listFiles() {
    const files = [];
    async function visit(dir, depth) {
      for (const entry of await entries(dir)) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory() && depth < 4) await visit(file, depth + 1);
        else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) files.push(file);
      }
    }
    await visit(this.sessionsDir, 0);
    return files;
  }

  signal(row, cursor) {
    if (row?.type === 'response_item' && ['function_call_output', 'custom_tool_call_output'].includes(row.payload?.type)) {
      cursor.progressAt = Date.parse(row.timestamp) || Date.now();
    }
    if (row?.type !== 'event_msg' || !row.payload) return;
    const { type, turn_id: id } = row.payload;
    if (type === 'task_started') {
      cursor.progressAt = Date.parse(row.timestamp) || 0;
      cursor.turn = id;
      return 'start';
    }
    if (type === 'task_complete' || type === 'turn_aborted') {
      if (cursor.turn && id && cursor.turn !== id) return;
      cursor.closed = id || cursor.turn;
      cursor.turn = null;
      return type === 'task_complete' ? 'done' : 'cancel';
    }
    // During long runs the start may be many MB behind the initial tail.
    if (type === 'item_completed' && id && id !== cursor.closed && (!cursor.turn || cursor.turn === id)) {
      cursor.turn = id;
      return 'start';
    }
  }
}

module.exports = { CodexMonitor };
