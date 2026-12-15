import schema from '../src/main/reportSchema.js';

function reply(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function receive(request, env) {
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/v1/report') return reply(404);
  if (request.headers.has('origin') || request.headers.get('content-type') !== 'application/json') return reply(400);
  const size = Number(request.headers.get('content-length'));
  if (!Number.isInteger(size) || size < 1 || size > 512 || request.headers.has('content-encoding')) return reply(413);
  const data = schema.report(await request.json().catch(() => null));
  if (!data || !env.VERSIONS.split(',').includes(data.version)) return reply(400);
  const key = JSON.stringify(data);
  // One shared bucket per edge location, with no client identifier.
  if (!(await env.REPORT_LIMIT.limit({ key: 'reports' })).success) return reply(429);
  await env.DB.prepare(`INSERT INTO reports(signature) VALUES (?)
    ON CONFLICT(signature) DO UPDATE SET hits=hits+1, updated=unixepoch()`).bind(key).run();
  return reply(202);
}

// Only a scheduled task can write to GitHub. Never forward client headers.
export async function flush(env, send) {
  const url = 'https://api.github.com/repos/ShangGuanPeiYin/ArkMates-Reports';
  async function github(path, body, method = 'POST') {
    const options = {
      redirect: 'manual', signal: AbortSignal.timeout(15000), method: body ? method : 'GET',
      headers: { Authorization: 'Bearer ' + env.GITHUB_TOKEN, 'User-Agent': 'ArkMates-Reports',
        'Content-Type': 'application/json' }, body: JSON.stringify(body)
    };
    let res;
    try {
      res = send ? await send(url + path, options) : await fetch(url + path, options);
    } catch (e) {
      if (/illegal invocation/i.test(e.message)) throw new Error('illegal invocation');
      if (/timeout/i.test(e.name)) throw new Error('timeout');
      throw new Error('network failure');
    }
    if (!res.ok) throw Object.assign(new Error('GitHub HTTP ' + res.status), {
      status: res.status, operation: body ? method : 'GET'
    });
    return res.json().catch(() => { throw new Error('invalid response'); });
  }
  const { results } = await env.DB.prepare(`UPDATE reports SET lease=unixepoch()+240, claimed=hits
    WHERE signature IN (SELECT signature FROM reports WHERE hits>sent AND lease<unixepoch()
    ORDER BY sent>0, updated LIMIT 5) RETURNING *`).all();
  if (!results.length) return;
  if ((await github('')).private !== true) throw new Error('Private repository required');
  for (const row of results) {
    const d = schema.report(JSON.parse(row.signature));
    if (!d) continue;
    const title = [d.version, d.platform, d.arch, d.event, d.reason].join(' / ');
    const body = '累计收到 ' + row.claimed + ' 次报告。此数字不代表独立用户数。';
    let issue;
    try {
      issue = row.issue
        ? await github('/issues/' + row.issue, { body }, 'PATCH')
        : await github('/issues', { title, body });
    } catch (error) {
      // A removed issue must not block all remaining reports in this batch.
      if (!row.issue || ![404, 410].includes(error.status)) throw error;
      await env.DB.prepare('UPDATE reports SET issue=NULL, lease=0 WHERE signature=?')
        .bind(row.signature).run();
      continue;
    }
    await env.DB.prepare('UPDATE reports SET issue=?, sent=?, lease=0 WHERE signature=?')
      .bind(issue.number, row.claimed, row.signature).run();
  }
}

export default {
  async fetch(request, env) {
    try { return await receive(request, env); } catch { return reply(503); }
  },
  async scheduled(event, env) {
    try {
      const token = env.GITHUB_TOKEN?.trim();
      if (!/^github_pat_[A-Za-z0-9_]+$/.test(token || '')) throw new Error('invalid token format');
      await flush({ DB: env.DB, GITHUB_TOKEN: token });
      await env.DB.prepare('DELETE FROM sync_health WHERE id=1').run();
    } catch (error) {
      const status = ['GET', 'POST', 'PATCH'].includes(error.operation) && Number.isInteger(error.status)
        ? error.operation + ' ' + error.status
        : ['invalid token format', 'network failure', 'invalid response', 'Private repository required', 'illegal invocation', 'timeout'].includes(error.message)
          ? error.message : error instanceof TypeError ? 'type error' : 'sync failed';
      await env.DB.prepare('INSERT OR REPLACE INTO sync_health VALUES (1, ?, unixepoch())').bind(status).run();
      throw new Error(status);
    }
  }
};
