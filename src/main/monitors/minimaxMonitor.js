const os = require('node:os');
const path = require('node:path');
const { DatabaseMonitor } = require('./databaseMonitor');
const { BaseMonitor } = require('./baseMonitor');
const { entries } = require('./sessionMonitor');

function dataDir() {
  const profile = process.env.MINIMAX_PROFILE;
  const suffix = profile && profile !== 'default' && /^[\w-]+$/.test(profile) ? '-' + profile : '';
  return process.env.MINIMAX_DATA_DIR || process.env.MAVIS_DATA_DIR || path.join(os.homedir(), '.minimax' + suffix);
}

class MiniMaxMonitor extends DatabaseMonitor {
  constructor(home = dataDir()) {
    super('minimax', 'MiniMax Code', [path.join(home, 'v2', 'sqlite', 'runtime-state.sqlite')]);
    this.logDir = path.join(home, 'v2', 'observability', 'logs');
  }

  snapshot(db) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='local_runtime_session_agent_state'").get()) {
      // Older runtimes flatten the current state into the session. A metadata
      // edit also bumps its timestamp, so idle alone cannot prove a fast turn.
      return db.prepare(`SELECT session_id AS session, session_id AS turn, updated_at_ms AS time,
          CASE record_json ->> 'status' WHEN 'started' THEN 'start'
            WHEN 'idle' THEN 'done' WHEN 'finished' THEN 'done' ELSE 'cancel' END AS state,
          1 AS requireStart
        FROM local_runtime_sessions WHERE json_valid(record_json)
          AND record_json ->> 'parentSessionId' IS NULL AND NOT coalesce(record_json ->> 'archived', 0)
          AND coalesce(record_json ->> 'visibility', 'visible') = 'visible'
        ORDER BY updated_at_ms DESC LIMIT 128`).all();
    }
    return db.prepare(`SELECT a.session_id AS session, a.turn_id AS turn, a.updated_at_ms AS time,
        CASE WHEN a.terminal_outcome = 'completed' THEN 'done'
          WHEN a.terminal_outcome IS NULL AND s.status = 'started' THEN 'start'
          ELSE 'cancel' END AS state
      FROM local_runtime_session_agent_state a JOIN local_runtime_sessions s USING(session_id)
      WHERE s.parent_session_id IS NULL AND s.archived = 0 AND s.visibility = 'visible'
      ORDER BY a.updated_at_ms DESC LIMIT 128`).all();
  }

  async listFiles() {
    const files = this.files;
    const keys = await super.listFiles();
    if (files !== this.files || !keys.some(key => this.rows.get(key).state === 'start')) return keys;
    // The runtime records asks and decisions separately from the turn table.
    const logs = (await entries(this.logDir)).filter(e => e.isFile() && /^runtime-\d{10}(?:\.\d+)?\.log$/.test(e.name))
      .map(e => e.name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(-2);
    if (files !== this.files) return [];
    const pending = new Map();
    for (const name of logs) {
      const tail = BaseMonitor.readTail(path.join(this.logDir, name), 256 * 1024);
      for (const line of tail.split('\n')) {
        if (!line.includes('] permission.')) continue;
        const match = line.match(/\] permission\.(ask|resolved|processed|lifecycle) (\{.*\})\s*$/);
        if (!match) continue;
        let data;
        try { data = JSON.parse(match[2]); } catch { continue; }
        const { session_id: session, request_id: id, lifecycle } = data;
        if (!session) continue;
        if (lifecycle === 'session_aborted') pending.delete(session);
        if (!id) continue;
        if (match[1] === 'ask' || lifecycle === 'created') {
          if (!pending.has(session)) pending.set(session, new Set());
          pending.get(session).add(id);
        } else if (match[1] !== 'lifecycle' || ['dismissed', 'persistence_failed'].includes(lifecycle)) {
          pending.get(session)?.delete(id);
        }
      }
    }
    this.pendingRequests = pending;
    return keys;
  }

  checkApprovals(key) {
    this.setApprovals(key, this.pendingRequests?.get(this.rows.get(key).session) ?? new Set());
  }
}

module.exports = { MiniMaxMonitor };
