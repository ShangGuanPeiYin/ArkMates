const os = require('node:os');
const path = require('node:path');
const { JsonlMonitor, entries } = require('./sessionMonitor');

class KimiMonitor extends JsonlMonitor {
  constructor(roots = [
    process.env.KIMI_CODE_HOME || path.join(os.homedir(), '.kimi-code'),
    process.env.KIMI_SHARE_DIR || path.join(os.homedir(), '.kimi'),
  ]) {
    super('kimi', 'Kimi Code', 1200);
    this.roots = [...new Set(roots.map(dir => path.join(dir, 'sessions')))];
  }

  async listFiles() {
    const files = [];
    // Both flat session directories and workspace / session layouts exist.
    // Only the main agent represents a user's turn.
    async function visit(dir, depth) {
      const children = await entries(dir);
      if (depth && children.some(e => e.isDirectory() && e.name === 'agents')) {
        files.push(path.join(dir, 'agents', 'main', 'wire.jsonl'));
      } else if (depth && children.some(e => e.isFile() && e.name === 'wire.jsonl')) {
        files.push(path.join(dir, 'wire.jsonl'));
      } else if (depth < 2) {
        for (const e of children) if (e.isDirectory()) await visit(path.join(dir, e.name), depth + 1);
      }
    }
    for (const root of this.roots) await visit(root, 0);
    return files;
  }

  recordTime(row) {
    if (Number.isFinite(row?.time)) return row.time;
    if (Number.isFinite(row?.timestamp)) return row.timestamp * 1000;
    return super.recordTime(row);
  }

  signal(row, cursor) {
    const msg = row?.message ?? row;
    if (!msg?.type || (msg.agentId && msg.agentId !== 'main')) return;
    const data = msg.payload ?? msg;
    const id = data.id ?? data.request_id;
    switch (msg.type) {
      case 'TurnBegin':
      case 'turn.prompt':
      case 'turn.started':
        if (data.origin && !['user', 'skill_activation', 'plugin_command', 'retry'].includes(data.origin)) return;
        cursor.turn = data.turnId;
        cursor.requests = new Set();
        return 'start';
      case 'turn.cancel':
      case 'StepInterrupted':
      case 'TurnEnd':
      case 'turn.ended':
        if (data.turnId != null && cursor.turn != null && data.turnId !== cursor.turn) return;
        cursor.requests?.clear();
        return (msg.type === 'TurnEnd' && !data.error && !data.cancelled ||
          msg.type === 'turn.ended' && data.reason === 'completed') ? 'done' : 'cancel';
      case 'interaction.request':
        if (data.kind !== 'approval') return;
        // fall through
      case 'ApprovalRequest':
        if (!id) return;
        (cursor.requests ??= new Set()).add(id);
        return 'start';
      case 'interaction.resolved':
      case 'ApprovalRequestResolved':
        cursor.requests?.delete(id);
    }
  }

  checkApprovals(file, files) {
    this.setApprovals(file, files.get(file)?.requests ?? new Set());
  }
}

module.exports = { KimiMonitor };
