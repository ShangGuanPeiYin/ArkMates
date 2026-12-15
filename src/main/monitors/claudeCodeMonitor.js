const os = require('node:os');
const path = require('node:path');
const { HookMonitor, entries } = require('./sessionMonitor');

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

class ClaudeCodeMonitor extends HookMonitor {
  constructor(projectsDir) {
    super('claude', 'Claude Code', 1500);
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    this.projectsDir = projectsDir || path.join(home, 'projects');
  }

  get hookHome() { return path.dirname(this.projectsDir); }

  async listFiles() {
    const files = [];
    for (const project of await entries(this.projectsDir)) {
      if (!project.isDirectory()) continue;
      const dir = path.join(this.projectsDir, project.name);
      // Do not descend into session subdirectories containing subagents.
      for (const entry of await entries(dir)) {
        if (entry.isFile() && entry.name.endsWith('.jsonl') && !entry.name.startsWith('agent-')) {
          files.push(path.join(dir, entry.name));
        }
      }
    }
    return files;
  }

  signal(row, cursor) {
    // Forks can copy earlier turns into a newly created transcript.
    if (!cursor.initial && Date.parse(row?.timestamp) < this.since) return;
    const event = signal(row);
    if (event === 'start' || (row?.type === 'user' && !row.isSidechain && !row.agentId &&
        Array.isArray(row.message?.content) && row.message.content.some(b => b?.type === 'tool_result'))) {
      cursor.progressAt = Date.parse(row.timestamp) || (event === 'start' ? 0 : Date.now());
    }
    if (event === 'start' && row.uuid) {
      if (row.uuid === cursor.prompt) return;
      cursor.prompt = row.uuid;
    }
    return event;
  }
}

module.exports = { ClaudeCodeMonitor };
