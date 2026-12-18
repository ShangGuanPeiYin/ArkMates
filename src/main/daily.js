const fs = require('node:fs');
const minute = 60000,
  day = 1440 * minute;
const defaults = {
  enabled: false,
  startup: 'once',
  after: '08:00',
  delay: 30,
  timed: true,
  times: ['19:00', '22:00'],
  repeat: false,
  interval: 60,
  limit: 3,
  quiet: true,
  from: '23:00',
  until: '08:00',
  reset: '04:00',
  zone: 8,
  speaker: '',
  duration: 30,
  motion: true,
  sound: false,
  catchUp: true,
  message: '',
};
const valid = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function normalize(input) {
  const c = { ...defaults };
  for (const k in c) {
    if (typeof c[k] === 'boolean' && typeof input[k] === 'boolean') c[k] = input[k];
    if (valid(c[k]) && valid(input[k])) c[k] = input[k];
  }
  for (const [key, min, max] of [
    ['delay', 0, 600],
    ['interval', 5, 720],
    ['limit', 0, 10],
    ['zone', -12, 14],
    ['duration', 5, 180],
  ]) {
    if (Number.isInteger(input[key])) c[key] = Math.min(max, Math.max(min, input[key]));
  }
  if (Array.isArray(input.times)) c.times = [...new Set(input.times.filter(valid))].sort();
  if (['once', 'always', 'after', 'off'].includes(input.startup)) c.startup = input.startup;
  for (const k of ['message', 'speaker']) if (typeof input[k] === 'string') c[k] = input[k].slice(0, 100);
  return c;
}
function clock(c, now) {
  const offset = (minutes(c.reset) - c.zone * 60) * minute;
  const start = Math.floor((now - offset) / day) * day + offset;
  const at = (t) => start + ((minutes(t) - minutes(c.reset) + 1440) % 1440) * minute;
  const time = (n) => new Date(n + c.zone * 60 * minute).toISOString().slice(11, 16);
  return { start, end: start + day, at, time };
}
class Daily {
  constructor(file, deliver, now = Date.now()) {
    this.file = file;
    this.deliver = deliver;
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn('daily', e.message);
    }
    this.c = normalize(data.c || {});
    this.s = data.s || {};
    this.boot = now;
    this.roll(now);
  }
  save() {
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ c: this.c, s: this.s }));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  roll(now) {
    const t = clock(this.c, now);
    if (this.s.start !== t.start) {
      this.s = { start: t.start, count: 0, last: 0 };
      if (this.c.enabled) this.save();
    }
    return t;
  }
  plan(now) {
    const { c, boot } = this;
    const { at, start, end, time } = this.roll(now);
    const s = this.s;
    if (!c.enabled) return null;
    if (s.status) return null;
    const ready = boot + c.delay * 1000;
    let due = Infinity;
    if (s.snooze) due = s.snooze;
    else {
      if (c.timed)
        for (const t of c.times.map(at)) {
          if (t > s.last && (c.catchUp || t >= now - minute)) due = Math.min(due, t);
        }
      if (c.repeat && s.last && (!c.limit || s.count < c.limit)) {
        due = Math.min(due, s.last + c.interval * minute);
      }
      if (
        boot >= start &&
        c.startup !== 'off' &&
        (c.startup === 'always' || !s.started) &&
        (c.startup !== 'after' || time(boot) >= c.after) &&
        s.last < boot
      ) {
        due = Math.min(due, ready);
      }
    }
    due = Math.max(now, due, ready, s.last + minute);
    if (due >= end) return null;
    if (c.quiet) {
      const h = time(due);
      if (c.from < c.until ? h >= c.from && h < c.until : h >= c.from || h < c.until) {
        const wait = (minutes(c.until) - minutes(h) + 1440) % 1440;
        due = Math.floor(due / minute) * minute + wait * minute;
        if (!wait || due >= end) return null;
      }
    }
    return due;
  }
  tick(now = Date.now()) {
    const due = this.plan(now);
    if (due === null || due > now || !this.deliver('prompt')) return;
    const { s, c } = this;
    if (s.last && !s.snooze && c.repeat && now >= s.last + c.interval * minute) s.count++;
    Object.assign(s, { last: now, started: true, snooze: 0 });
    this.save();
  }
  view(now = Date.now()) {
    const t = this.roll(now),
      next = this.plan(now),
      s = this.s;
    return {
      c: this.c,
      start: t.start,
      status: s.status,
      snooze: s.snooze,
      next: next && t.time(next),
      label:
        s.status === 'done'
          ? '✓ 今日已完成 · ' + t.time(s.marked)
          : s.status === 'skip'
            ? '今天已跳过'
            : s.snooze
              ? '已暂缓提醒'
              : '今日日常尚未完成',
    };
  }
  // Reuse the live action rules on an isolated copy, including quiet hours and reset boundaries.
  preview(action, value, start, now = Date.now()) {
    const copy = Object.create(Daily.prototype);
    Object.assign(copy, this, {
      s: { start, last: 0, count: 0 },
      save() {},
      deliver() {},
    });
    const result = copy.act(action, value, start, undefined, now);
    return { ...result, next: copy.view(now).next };
  }
  act(action, value, start, id, now = Date.now()) {
    const t = this.roll(now);
    if (start !== t.start) return { error: '游戏日已刷新，请重新操作' };
    const s = this.s;
    if (action === 'config') {
      const was = this.c.enabled;
      this.c = normalize(value === null ? { enabled: was } : { ...this.c, ...value });
      if (!was && this.c.enabled) this.boot = now;
      this.roll(now);
      if (this.s !== s && s.status) Object.assign(this.s, { status: s.status, marked: s.marked });
    } else if (action === 'test') {
      if (!this.deliver('test')) return { error: '请先显示一只接收提醒的桌宠，并等待审批结束' };
      return {};
    } else if (!this.c.enabled) return {};
    else if (action === 'later') {
      const until = valid(value) ? t.at(value) : now + Number(value) * minute;
      if (s.status || !(until > now && until < t.end)) return { error: '请选本次刷新前的未来时间' };
      s.snooze = until;
    } else if (['done', 'skip', 'undo'].includes(action)) {
      Object.assign(s, { status: action === 'undo' ? null : action, marked: now, snooze: 0 });
    } else return {};
    this.save();
    if (action !== 'config' || !this.c.enabled || this.s !== s) this.deliver('clear');
    if (action !== 'config') this.deliver(action, id);
    return {};
  }
}
module.exports = { Daily, clock, normalize };
