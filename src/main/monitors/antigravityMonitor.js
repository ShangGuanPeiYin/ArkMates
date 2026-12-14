const os = require('node:os');
const path = require('node:path');
const { JsonlMonitor, entries } = require('./sessionMonitor');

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

  signal(row) {
    if (!row?.type) return;
    if (['CANCELLED', 'CANCELED', 'ABORTED', 'ERROR', 'FAILED'].includes(row.status)) return 'cancel';
    if (row.type === 'USER_INPUT' || row.status === 'RUNNING') return 'start';
    if (row.type === 'PLANNER_RESPONSE') {
      return row.status === 'DONE' && !row.tool_calls?.length ? 'done' : 'start';
    }
  }
}

module.exports = { AntigravityMonitor };
