// Optional MiMo Code file hook. Observe permission events without returning
// a decision or recording any messages, commands, or permission arguments.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const requests = new Map();
export default {
  event({ event }) {
    const { type, properties } = event;
    const session = properties?.sessionID;
    if (!session || !['permission.asked', 'permission.replied', 'session.idle'].includes(type)) return;
    try {
      const hash = createHash('sha256').update(session).digest('hex');
      const file = new URL('../arkmates-approvals/' + hash + '.pending', import.meta.url);
      if (type === 'permission.asked') {
        if (!requests.has(session)) requests.set(session, new Set());
        requests.get(session).add(properties.id);
        fs.writeFileSync(file, '', { mode: 0o600, flag: 'a' });
        const now = new Date();
        fs.utimesSync(file, now, now);
      } else {
        requests.get(session)?.delete(properties.requestID);
        if (type !== 'session.idle' && requests.get(session)?.size) return;
        requests.delete(session);
        fs.rmSync(file, { force: true });
      }
    } catch { /* Notification failures must never affect the client. */ }
  },
};
