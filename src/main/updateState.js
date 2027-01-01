const fs = require('node:fs');
const semver = require('semver');

const HOUR = 3600000;
const defaults = {
  startup: true, periodic: true, intervalHours: 24, autoDownload: false, quiet: true,
};

function preferences(input, installed, base = defaults) {
  const result = { ...base };
  for (const key of ['startup', 'periodic', 'autoDownload', 'quiet']) {
    if (typeof input?.[key] === 'boolean') result[key] = input[key];
  }
  if ([6, 12, 24, 72, 168].includes(input?.intervalHours)) result.intervalHours = input.intervalHours;
  if (!installed) result.autoDownload = false;
  return result;
}

function remindAt(choice, now) {
  if (choice === 'startup') return -1;
  if (choice === 'tomorrow') {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    return d.setHours(9, 0, 0, 0);
  }
  const hours = new Map([['1h', 1], ['6h', 6], ['24h', 24], ['3d', 72], ['7d', 168]]);
  return hours.has(choice) ? now + hours.get(choice) * HOUR : 0;
}

const stable = v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) && semver.valid(v) === v;
const date = n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000000 ? n : 0;

// Keep update metadata out of the per-actor config broadcasts. Never persist
// a URL, installer path, progress tick or consent to install across processes.
function loadState(saved, { current, installed, canIncremental = false, legacyIgnored, upgrading, target }) {
  const same = saved?.target === target;
  // Never relabel a cached incremental transfer as a full installer.
  const cached = same && (canIncremental || !saved.release?.incremental) && saved.release;
  const release = cached && stable(cached.version) && semver.gte(cached.version, current) ? {
    version: cached.version,
    changes: typeof cached.changes === 'string' ? cached.changes.slice(0, 640) : '',
    publishedAt: typeof cached.publishedAt === 'string' ? cached.publishedAt.slice(0, 40) : '',
    size: date(cached.size),
    ...(cached.incremental === true && canIncremental ? {
      incremental: true, fullSize: date(cached.fullSize),
    } : {}),
  } : null;
  const ignored = saved?.ignoredVersion ?? legacyIgnored;
  const previous = saved?.seenVersion;
  return {
    target,
    preferences: preferences(saved?.preferences, installed || canIncremental),
    lastCheckedAt: release ? date(saved.lastCheckedAt) : 0,
    release,
    ignoredVersion: stable(ignored) && semver.gt(ignored, current) ? ignored : '',
    snoozedUntil: release && release.version !== current && saved.snoozedVersion === release.version
      ? (saved.snoozedUntil === -1 ? -1 : date(saved.snoozedUntil)) : 0,
    snoozedVersion: release?.version === saved?.snoozedVersion ? saved?.snoozedVersion || '' : '',
    cancelledVersion: release?.version === saved?.cancelledVersion ? saved?.cancelledVersion || '' : '',
    seenVersion: stable(previous) ? previous : (upgrading && !saved ? '0.0.0' : current),
  };
}

function updateFile(file) {
  return {
    read() {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') console.warn('读取更新偏好失败', error.message);
        return null;
      }
    },
    write(data) {
      const temp = file + '.tmp';
      fs.writeFileSync(temp, JSON.stringify(data), 'utf8');
      fs.renameSync(temp, file);
    },
  };
}

module.exports = { HOUR, preferences, remindAt, loadState, updateFile };
