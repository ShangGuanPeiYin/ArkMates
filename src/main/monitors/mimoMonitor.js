const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseMonitor } = require('./databaseMonitor');
const { markerName } = require('./notifyApproval.cjs');
const { STALE_MS } = require('./sessionMonitor');

function mimoPaths(env = process.env, home = os.homedir(), platform = process.platform) {
  const root = env.MIMOCODE_HOME;
  const desktop = path.join(home, '.mimocode_home');
  const desktopDb = path.join(desktop, 'data', 'mimocode.db');
  const useDesktop = !root && !env.XDG_DATA_HOME && !env.XDG_CONFIG_HOME && existsSync(desktopDb);
  const config = env.MIMOCODE_CONFIG_DIR || (root || useDesktop ? path.join(root || desktop, 'config')
    : path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'mimocode'));
  const data = root ? [path.join(root, 'data')] : [
    path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'mimocode'),
  ];
  if (!root && !env.XDG_DATA_HOME) {
    data.push(path.dirname(desktopDb));
    if (platform === 'win32' && env.LOCALAPPDATA) data.push(path.join(env.LOCALAPPDATA, 'mimocode'));
    if (platform === 'darwin') data.push(path.join(home, 'Library', 'Application Support', 'mimocode'));
  }
  const name = env.MIMOCODE_DB || 'mimocode.db';
  return { config, databases: name === ':memory:' ? [] : data.map(dir => path.resolve(dir, name)) };
}

class MimoMonitor extends DatabaseMonitor {
  constructor({ config, databases } = mimoPaths()) {
    super('mimo', 'MiMo Code', databases);
    this.hookHome = config;
  }

  snapshot(db) {
    const hasAgent = db.prepare("SELECT 1 FROM pragma_table_info('message') WHERE name = 'agent_id'").get();
    // Use the indexed last main message for each root session. An assistant
    // step finishing a tool call is intermediate, even with time.completed.
    return db.prepare(`SELECT s.id AS session,
        coalesce(m.data ->> 'parentID', m.id) AS turn,
        coalesce(m.data ->> '$.time.completed', m.data ->> '$.time.created', m.time_created) AS time,
        CASE WHEN m.data ->> 'role' = 'user' THEN 'start'
          WHEN m.data ->> 'error' IS NOT NULL OR m.data ->> 'finish' IN ('error','cancelled','content-filter') THEN 'cancel'
          WHEN m.data ->> '$.time.completed' IS NOT NULL AND
            (m.data ->> 'finish' = 'stop' OR (m.data ->> 'finish' = 'other' AND m.data ->> 'rawFinish' IS NOT NULL))
            AND NOT EXISTS (SELECT 1 FROM part p WHERE p.message_id = m.id
              AND p.data ->> 'type' = 'tool' AND p.data ->> '$.state.status' IN ('running','pending'))
            THEN 'done'
          ELSE 'start' END AS state
      FROM (SELECT id FROM session WHERE parent_id IS NULL AND time_archived IS NULL
        ORDER BY time_updated DESC LIMIT 128) s
      JOIN message m ON m.id = (SELECT id FROM message WHERE session_id = s.id
        ${hasAgent ? "AND agent_id = 'main'" : ''}
        ORDER BY time_created DESC, id DESC LIMIT 1)
      WHERE json_valid(m.data) AND m.data ->> 'role' IN ('user', 'assistant')
        AND NOT coalesce(m.data ->> 'summary', 0)`).all();
  }

  async checkApprovals(key, files) {
    const row = files.get(key);
    const marker = path.join(this.hookHome, 'arkmates-approvals', markerName(row.session));
    const stat = await fs.lstat(marker).catch(() => null);
    if (files !== this.files) return;
    const pending = stat?.isFile() && Math.round(stat.mtimeMs) >= row.time && Date.now() - stat.mtimeMs < STALE_MS;
    this.setApprovals(key, new Set(pending ? [stat.mtimeMs] : []));
  }
}

module.exports = { MimoMonitor, mimoPaths };
