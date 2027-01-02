const fs = require('node:fs');
const { resolveOperatorBaseId } = require('./loreStore');
const { cleanProcName, isIgnoredHost } = require('./focusWin32');

const MAX_TRUST = 200;
const TRUST_MILESTONES = [40, 100, 200];

const DEFAULT_KEYWORDS = [];
const DEFAULT_PROCESSES = [];

const PRESET_KEYWORDS = [
  { key: '哔哩哔哩', label: '哔哩哔哩 (中文)' },
  { key: 'bilibili', label: 'bilibili' },
  { key: '知乎', label: '知乎' },
  { key: '抖音', label: '抖音' },
  { key: '小红书', label: '小红书' },
  { key: '微博', label: '微博' },
  { key: 'YouTube', label: 'YouTube' },
];

const PRESET_PROCESSES = [
  { key: 'Arknights.exe', label: '明日方舟' },
  { key: 'Endfield.exe', label: '明日方舟：终末地' },
  { key: 'MuMuPlayer.exe', label: 'MuMu 模拟器' },
  { key: 'steam.exe', label: 'Steam' },
  { key: 'bilibili.exe', label: 'B站客户端' },
  { key: 'LeagueClient.exe', label: '英雄联盟' },
  { key: 'YuanShen.exe', label: '原神' },
  { key: 'StarRail.exe', label: '星穹铁道' },
];

const VOICE_CATALOG = {
  idle: { code: 'cn_010', title: '闲置', minTrust: 0, label: '闲置督导', fallback: '博士，您还有许多事情需要处理。现在还不能休息哦。' },
  talk1: { code: 'cn_002', title: '交谈1', minTrust: 0, label: '日常交谈', fallback: '工作的时候一定要保持全神贯注哦，博士。' },
  poke: { code: 'cn_034', title: '戳一下', minTrust: 0, label: '戳一下', fallback: '欸？博士？现在还不能分心哦！' },
  assistant: { code: 'cn_001', title: '任命助理', minTrust: 0, label: '助理问候', fallback: '博士，您工作辛苦了！继续保持这个节奏吧。' },
  trustTouch: { code: 'cn_036', title: '信赖触摸', minTrust: 0, label: '信赖鼓励', fallback: '我就知道博士一定能克制住分心，真可靠！' },
  trust1: { code: 'cn_007', title: '信赖提升后交谈1', minTrust: 40, label: '信赖交谈 I (40%)', fallback: '和博士并肩专注的这段时间，让我觉得罗德岛格外安心。' },
  trust2: { code: 'cn_008', title: '信赖提升后交谈2', minTrust: 100, label: '信赖交谈 II (100%)', fallback: '博士每一次克制与坚持，我都看在眼里哦！' },
  trust3: { code: 'cn_009', title: '信赖提升后交谈3', minTrust: 200, label: '信赖交谈 III (200%)', fallback: '无论前方的路有多漫长，只要博士全神贯注，我都会一直陪在您身边。' },
  depart: { code: 'cn_019', title: '行动出发', minTrust: 0, label: '专注出发', fallback: '行动开始！让我们专心推进眼前的正事吧，博士！' },
  victory: { code: 'cn_029', title: '完成高难行动', minTrust: 0, label: '专注凯旋', fallback: '无论多么艰难的任务，只要博士专心投入，就一定能漂亮地完成！' },
  rest: { code: 'cn_031', title: '非3星结束行动', minTrust: 0, label: '专注收工', fallback: '博士，辛苦了！完成一轮专注，稍微活动下肩膀休息一会儿吧。' },
};

const FRIENDLY_LABELS = {
  bilibili: '哔哩哔哩',
  '哔哩哔哩': '哔哩哔哩',
  zhihu: '知乎',
  '知乎': '知乎',
  'arknights.exe': '明日方舟',
  arknights: '明日方舟',
  'endfield.exe': '明日方舟：终末地',
  endfield: '明日方舟：终末地',
  'steam.exe': 'Steam',
  steam: 'Steam',
  'bilibili.exe': 'B站客户端',
  'yuanshen.exe': '原神',
  yuanshen: '原神',
  'starrail.exe': '星穹铁道',
  starrail: '星穹铁道',
  'leagueclient.exe': '英雄联盟',
  leagueclient: '英雄联盟',
  'mumuplayer.exe': 'MuMu 模拟器',
  mumuplayer: 'MuMu 模拟器',
};

const defaults = {
  enabled: false,
  keywords: DEFAULT_KEYWORDS,
  processes: DEFAULT_PROCESSES,
  checkBackground: false,
  breakEnabled: true,
  breakMinutes: 5,
  allowMinutes: 10,
  recheckSec: 25,
  closeOnResist: true,
  voiceEnabled: true,
  showTodosOnPet: false,
  todoTrustGain: 3,
  goal: '',
  resistTrustGain: 2,
  pomodoroTrustGain: 5,
};

function clampInt(val, min, max, fallback) {
  return Number.isInteger(val) ? Math.min(max, Math.max(min, val)) : fallback;
}

function normalizeKeywords(list) {
  if (!Array.isArray(list)) return [...DEFAULT_KEYWORDS];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, 40);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(trimmed);
    if (out.length >= 30) break;
  }
  return out;
}

function normalizeProcesses(list) {
  if (!Array.isArray(list)) return [...DEFAULT_PROCESSES];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, 64);
    if (!trimmed) continue;
    const normalized = cleanProcName(trimmed);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(trimmed);
    if (out.length >= 30) break;
  }
  return out;
}

function normalizeConfig(input = {}) {
  const c = { ...defaults };
  for (const key of ['enabled', 'closeOnResist', 'voiceEnabled', 'checkBackground', 'breakEnabled', 'showTodosOnPet']) {
    if (typeof input[key] === 'boolean') c[key] = input[key];
  }
  c.allowMinutes = clampInt(input.allowMinutes, 1, 120, defaults.allowMinutes);
  c.breakMinutes = clampInt(input.breakMinutes, 1, 60, defaults.breakMinutes);
  c.recheckSec = clampInt(input.recheckSec, 5, 300, defaults.recheckSec);
  c.resistTrustGain = clampInt(input.resistTrustGain, 1, 50, defaults.resistTrustGain);
  c.pomodoroTrustGain = clampInt(input.pomodoroTrustGain, 1, 50, defaults.pomodoroTrustGain);
  c.todoTrustGain = clampInt(input.todoTrustGain, 1, 50, defaults.todoTrustGain);
  if (typeof input.goal === 'string') c.goal = input.goal.trim().slice(0, 80);
  c.keywords = Array.isArray(input.keywords) ? normalizeKeywords(input.keywords) : [...DEFAULT_KEYWORDS];
  c.processes = Array.isArray(input.processes) ? normalizeProcesses(input.processes) : [...DEFAULT_PROCESSES];
  return c;
}

function localDayKey(nowMs) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeState(raw = {}, nowMs = Date.now()) {
  const trust = {};
  for (const [k, v] of Object.entries(raw.trust || {})) {
    if (typeof k === 'string' && k && Number.isFinite(v)) {
      trust[k] = Math.min(MAX_TRUST, Math.max(0, Math.round(v)));
    }
  }
  const milestones = {};
  for (const [k, arr] of Object.entries(raw.milestones || {})) {
    if (typeof k === 'string' && Array.isArray(arr)) {
      milestones[k] = TRUST_MILESTONES.filter(m => arr.includes(m));
    }
  }
  const num = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
  const totals = {
    resists: num(raw.totals?.resists),
    pomodoros: num(raw.totals?.pomodoros),
    focusMinutes: num(raw.totals?.focusMinutes),
    todosDone: num(raw.totals?.todosDone),
  };
  const today = localDayKey(nowMs);
  const daily = raw.daily?.date === today ? {
    date: today,
    resists: num(raw.daily.resists),
    pomodoros: num(raw.daily.pomodoros),
    focusMinutes: num(raw.daily.focusMinutes),
    todosDone: num(raw.daily.todosDone),
  } : { date: today, resists: 0, pomodoros: 0, focusMinutes: 0, todosDone: 0 };
  const todos = [];
  const seenIds = new Set();
  for (const item of Array.isArray(raw.todos) ? raw.todos : []) {
    if (!item || typeof item.id !== 'string' || !item.id || seenIds.has(item.id)) continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 60) : '';
    if (!text) continue;
    seenIds.add(item.id);
    todos.push({
      id: item.id,
      text,
      done: Boolean(item.done),
      rewarded: Boolean(item.rewarded),
      createdAt: num(item.createdAt),
      doneAt: num(item.doneAt),
    });
    if (todos.length >= 30) break;
  }
  return { trust, milestones, totals, daily, todos };
}

function matchDistractionTitle(title, keywords) {
  const hay = String(title || '').toLowerCase();
  if (!hay || !Array.isArray(keywords)) return null;
  for (const kw of keywords) {
    const needle = String(kw || '').trim().toLowerCase();
    if (needle && hay.includes(needle)) {
      return { raw: kw, label: FRIENDLY_LABELS[needle] || kw };
    }
  }
  return null;
}

function matchDistractionWindow(win, config, selfPid = process.pid) {
  if (!win || isIgnoredHost(win.processName, win.pid, selfPid)) return null;
  const proc = cleanProcName(win.processName);
  if (proc && Array.isArray(config?.processes)) {
    for (const p of config.processes) {
      const target = cleanProcName(p);
      if (target && proc === target) {
        return { kind: 'process', raw: p, label: FRIENDLY_LABELS[String(p).toLowerCase()] || FRIENDLY_LABELS[target] || p };
      }
    }
  }
  const titleMatch = matchDistractionTitle(win.title, config?.keywords);
  if (titleMatch) return { kind: 'title', ...titleMatch };
  return null;
}

function resolveSubtitle(lore, voiceTitle, nickname, fallback) {
  const lines = Array.isArray(lore?.voiceLines) ? lore.voiceLines : [];
  const hit = lines.find(item => item && typeof item === 'object' && item.title === voiceTitle && item.text);
  const text = hit ? hit.text : fallback;
  return String(text || fallback || '').replace(/\{@nickname\}/gi, nickname || '博士');
}

const VOICE_BY_CODE = Object.fromEntries(Object.values(VOICE_CATALOG).map(v => [v.code, v]));

function buildSubtitles(ctx, codes) {
  const map = {};
  for (const code of codes) {
    if (!code) continue;
    const entry = VOICE_BY_CODE[code];
    if (entry) map[code] = resolveSubtitle(ctx.lore, entry.title, ctx.nickname, entry.fallback);
  }
  return map;
}

class FocusGuard {
  constructor({
    file,
    probe,
    probeVisible,
    listApps,
    dismiss,
    deliver,
    getOperatorContext,
    onPassChange = () => {},
    selfPid = process.pid,
    now = () => Date.now(),
    random = Math.random,
  }) {
    this.file = file;
    this.probe = probe;
    this.probeVisible = probeVisible;
    this.listApps = listApps;
    this.dismiss = dismiss;
    this.deliver = deliver;
    this.getOperatorContext = getOperatorContext;
    this.onPassChange = onPassChange;
    this.selfPid = selfPid;
    this.now = now;
    this.random = random;

    let saved = {};
    if (file) {
      try {
        saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
      } catch (err) {
        if (err.code !== 'ENOENT') console.warn('focus-guard load failed:', err.message);
      }
    }
    const ts = this.now();
    this.c = normalizeConfig(saved.c);
    this.s = normalizeState(saved.s, ts);

    if (this.c.goal) {
      const legacyGoal = this.c.goal.slice(0, 60);
      if (!this.s.todos.some(t => t.text === legacyGoal)) {
        this.s.todos.unshift({
          id: 'todo_goal_migrated',
          text: legacyGoal,
          done: false,
          rewarded: false,
          createdAt: ts,
          doneAt: 0,
        });
      }
      this.c.goal = '';
      this.save();
    }

    this.passUntil = 0;
    this.passKeyword = '';
    this.breakUntil = 0;
    this.graceUntil = 0;
    this.lastAlertAt = 0;
    this.wasOnDistraction = false;
    this.activeCatch = null;
    this.catchSeq = 0;
    this.catchTurn = 0;
    this.polling = false;
  }

  save() {
    if (!this.file) return;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ c: this.c, s: this.s }, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  rollDay(nowMs = this.now()) {
    const today = localDayKey(nowMs);
    if (this.s.daily.date !== today) {
      this.s.daily = { date: today, resists: 0, pomodoros: 0, focusMinutes: 0, todosDone: 0 };
      this.save();
    }
  }

  activeGoal() {
    const pending = this.s.todos.find(t => !t.done);
    return pending ? pending.text : (this.c.goal || '');
  }

  currentContext() {
    const ctx = this.getOperatorContext?.() || {};
    const operatorId = ctx.operatorId || '002_amiya';
    const baseId = resolveOperatorBaseId(operatorId, ctx.type);
    return {
      operatorId,
      baseId,
      operatorName: ctx.operatorName || operatorId,
      nickname: ctx.nickname || '博士',
      lore: ctx.lore || null,
      type: ctx.type || 'Operator',
    };
  }

  getTrust(baseId = this.currentContext().baseId) {
    return this.s.trust[baseId] ?? 0;
  }

  addTrust(baseId, delta) {
    const prev = this.getTrust(baseId);
    const next = Math.min(MAX_TRUST, Math.max(0, prev + delta));
    this.s.trust[baseId] = next;
    const unlocked = new Set(this.s.milestones[baseId] || TRUST_MILESTONES.filter(m => prev >= m));
    let newlyUnlocked = null;
    for (const m of TRUST_MILESTONES) {
      if (next >= m && !unlocked.has(m)) {
        unlocked.add(m);
        newlyUnlocked = m;
      }
    }
    this.s.milestones[baseId] = [...unlocked].sort((a, b) => a - b);
    return { prev, next, gained: next - prev, newlyUnlocked };
  }

  passState(nowMs = this.now()) {
    if (!this.passUntil || nowMs >= this.passUntil) return { active: false, remainingSec: 0, keyword: '' };
    return {
      active: true,
      mode: 'pass',
      label: '放行',
      keyword: this.passKeyword,
      remainingSec: Math.max(1, Math.ceil((this.passUntil - nowMs) / 1000)),
    };
  }

  breakState(nowMs = this.now()) {
    if (!this.breakUntil || nowMs >= this.breakUntil) return { active: false, remainingSec: 0 };
    return {
      active: true,
      mode: 'break',
      label: '休息',
      remainingSec: Math.max(1, Math.ceil((this.breakUntil - nowMs) / 1000)),
    };
  }

  hudPillState(nowMs = this.now()) {
    const brk = this.breakState(nowMs);
    if (brk.active) return brk;
    return this.passState(nowMs);
  }

  pickCatchDialogue(ctx) {
    const primary = this.catchTurn++ % 3 === 2 ? VOICE_CATALOG.talk1 : VOICE_CATALOG.idle;
    const fallbackVoices = ['cn_010', 'cn_034', 'cn_001'];
    const text = resolveSubtitle(ctx.lore, primary.title, ctx.nickname, primary.fallback);
    return {
      voice: this.c.voiceEnabled ? primary.code : null,
      fallbackVoices,
      subtitles: buildSubtitles(ctx, [primary.code, ...fallbackVoices]),
      text,
    };
  }

  pickRewardDialogue(ctx, newlyUnlocked, currentTrust, isPomodoro = false) {
    if (newlyUnlocked) {
      const mKey = newlyUnlocked === 40 ? 'trust1' : newlyUnlocked === 100 ? 'trust2' : 'trust3';
      const entry = VOICE_CATALOG[mKey];
      const fallbackVoices = ['cn_036', 'cn_001'];
      return {
        milestone: newlyUnlocked,
        voice: this.c.voiceEnabled ? entry.code : null,
        fallbackVoices,
        subtitles: buildSubtitles(ctx, [entry.code, ...fallbackVoices]),
        text: resolveSubtitle(ctx.lore, entry.title, ctx.nickname, entry.fallback),
      };
    }
    if (isPomodoro) {
      const pool = [VOICE_CATALOG.victory, VOICE_CATALOG.rest, VOICE_CATALOG.assistant];
      if (currentTrust >= 40) pool.push(VOICE_CATALOG.trust1);
      if (currentTrust >= 100) pool.push(VOICE_CATALOG.trust2);
      if (currentTrust >= 200) pool.push(VOICE_CATALOG.trust3);
      const chosen = pool[Math.floor(this.random() * pool.length)];
      const fallbackVoices = ['cn_029', 'cn_031', 'cn_036', 'cn_001'];
      return {
        milestone: null,
        voice: this.c.voiceEnabled ? chosen.code : null,
        fallbackVoices,
        subtitles: buildSubtitles(ctx, [chosen.code, ...fallbackVoices]),
        text: resolveSubtitle(ctx.lore, chosen.title, ctx.nickname, chosen.fallback),
      };
    }
    const pool = [VOICE_CATALOG.trustTouch, VOICE_CATALOG.assistant];
    if (currentTrust >= 40) pool.push(VOICE_CATALOG.trust1);
    if (currentTrust >= 100) pool.push(VOICE_CATALOG.trust2);
    if (currentTrust >= 200) pool.push(VOICE_CATALOG.trust3);
    const chosen = pool[Math.floor(this.random() * pool.length)];
    const fallbackVoices = ['cn_036', 'cn_001', 'cn_034'];
    return {
      milestone: null,
      voice: this.c.voiceEnabled ? chosen.code : null,
      fallbackVoices,
      subtitles: buildSubtitles(ctx, [chosen.code, ...fallbackVoices]),
      text: resolveSubtitle(ctx.lore, chosen.title, ctx.nickname, chosen.fallback),
    };
  }

  async findDistractionWindow() {
    if (!this.probe) return null;
    const fg = await this.probe().catch(() => null);
    const fgMatch = matchDistractionWindow(fg, this.c, this.selfPid);
    if (fgMatch) return { win: fg, match: fgMatch };
    if (this.c.checkBackground && typeof this.probeVisible === 'function') {
      const list = await this.probeVisible().catch(() => []);
      for (const win of Array.isArray(list) ? list : []) {
        const match = matchDistractionWindow(win, this.c, this.selfPid);
        if (match) return { win, match };
      }
    }
    return null;
  }

  async tick(nowMs = this.now()) {
    if (this.polling) return;
    this.polling = true;
    try {
      this.rollDay(nowMs);
      if (this.breakUntil > 0) {
        if (nowMs >= this.breakUntil) {
          this.breakUntil = 0;
          this.wasOnDistraction = false;
          this.onPassChange(this.hudPillState(nowMs));
          const ctx = this.currentContext();
          const trust = this.getTrust(ctx.baseId);
          const fallbackVoices = ['cn_010', 'cn_034', 'cn_001'];
          const text = resolveSubtitle(ctx.lore, VOICE_CATALOG.idle.title, ctx.nickname, VOICE_CATALOG.idle.fallback);
          const breakGoal = this.activeGoal();
          this.deliver({
            mode: 'break-end',
            trust,
            tag: `☕ 休息结束 · 🧡 信赖 ${trust}%`,
            title: text,
            detail: breakGoal
              ? `休息时间到！回指挥室继续推进「${breakGoal}」吧~`
              : `休息时间到！回指挥室继续专注做正事吧~`,
            voice: this.c.voiceEnabled ? 'cn_010' : null,
            fallbackVoices,
            subtitles: buildSubtitles(ctx, ['cn_010', ...fallbackVoices]),
          });
          return;
        }
        this.onPassChange(this.hudPillState(nowMs));
        return;
      }

      if (this.passUntil > 0) {
        if (nowMs >= this.passUntil) {
          const expiredKw = this.passKeyword || '网页';
          this.passUntil = 0;
          this.passKeyword = '';
          this.onPassChange(this.hudPillState(nowMs));
          if (this.c.enabled) {
            const found = await this.findDistractionWindow();
            if (found) {
              this.activeCatch = {
                id: ++this.catchSeq,
                hwnd: found.win.hwnd,
                pid: found.win.pid,
                processName: found.win.processName,
                title: found.win.title,
                keyword: found.match.label,
                at: nowMs,
              };
            }
            this.wasOnDistraction = Boolean(found);
            this.lastAlertAt = nowMs;
            const ctx = this.currentContext();
            const trust = this.getTrust(ctx.baseId);
            const fallbackVoices = ['cn_010', 'cn_034', 'cn_001'];
            const text = resolveSubtitle(ctx.lore, VOICE_CATALOG.idle.title, ctx.nickname, VOICE_CATALOG.idle.fallback);
            this.deliver({
              mode: 'catch',
              expired: true,
              catchId: this.activeCatch?.id || 0,
              keyword: found?.match.label || expiredKw,
              trust,
              allowMinutes: this.c.allowMinutes,
              resistGain: this.c.resistTrustGain,
              tag: `⏰ 放行时间到 · 🧡 信赖 ${trust}%`,
              title: `${ctx.nickname}，约好的「${expiredKw}」时间到啦！`,
              detail: this.activeGoal() ? `${text}（当前正事：${this.activeGoal()}）` : text,
              voice: this.c.voiceEnabled ? 'cn_010' : null,
              fallbackVoices,
              subtitles: buildSubtitles(ctx, ['cn_010', ...fallbackVoices]),
            });
          } else {
            this.wasOnDistraction = false;
          }
          return;
        } else {
          this.onPassChange(this.hudPillState(nowMs));
          return;
        }
      }

      if (!this.c.enabled || nowMs < this.graceUntil || !this.probe) return;
      const found = await this.findDistractionWindow();
      if (!found) {
        this.wasOnDistraction = false;
        return;
      }
      const { win: fg, match: matched } = found;

      this.activeCatch = {
        id: this.activeCatch?.hwnd === fg.hwnd ? this.activeCatch.id : ++this.catchSeq,
        hwnd: fg.hwnd,
        pid: fg.pid,
        processName: fg.processName,
        title: fg.title,
        keyword: matched.label,
        at: nowMs,
      };

      if (this.wasOnDistraction && nowMs - this.lastAlertAt < this.c.recheckSec * 1000) {
        return;
      }

      const ctx = this.currentContext();
      const trust = this.getTrust(ctx.baseId);
      const cue = this.pickCatchDialogue(ctx);
      const sourceLabel = matched.kind === 'process' ? `程序 · ${matched.label}` : matched.label;
      const goal = this.activeGoal();
      const delivered = this.deliver({
        mode: 'catch',
        catchId: this.activeCatch.id,
        keyword: matched.label,
        trust,
        allowMinutes: this.c.allowMinutes,
        resistGain: this.c.resistTrustGain,
        tag: `🎯 发现摸鱼 · ${sourceLabel}  |  🧡 信赖 ${trust}%`,
        title: cue.text,
        detail: goal
          ? `当前正事：「${goal}」——先别看 ${matched.label} 啦！`
          : `正在使用 ${matched.label}，忍住关掉可提升 ${ctx.operatorName} 信赖度`,
        voice: cue.voice,
        fallbackVoices: cue.fallbackVoices,
        subtitles: cue.subtitles,
      });
      if (delivered !== false) {
        this.wasOnDistraction = true;
        this.lastAlertAt = nowMs;
      }
    } finally {
      this.polling = false;
    }
  }

  async act(action, value, nowMs = this.now()) {
    this.rollDay(nowMs);
    if (action === 'config') {
      this.c = normalizeConfig(value === null ? {} : { ...this.c, ...value });
      if (!this.c.enabled) {
        this.wasOnDistraction = false;
        this.activeCatch = null;
        this.deliver({ mode: 'clear' });
      }
      this.save();
      return this.view(nowMs);
    }

    if (action === 'resist') {
      const caught = this.activeCatch;
      this.activeCatch = null;
      this.wasOnDistraction = false;
      this.graceUntil = nowMs + 2500;
      let closedInfo = { closed: false };
      if (this.c.closeOnResist && caught?.hwnd && this.dismiss && !value?.preview) {
        closedInfo = await this.dismiss(caught, (liveTitle, liveProc) =>
          Boolean(matchDistractionWindow({ title: liveTitle, processName: liveProc }, this.c, this.selfPid)))
          .catch(() => ({ closed: false }));
      }
      const ctx = this.currentContext();
      const { next, gained, newlyUnlocked } = this.addTrust(ctx.baseId, this.c.resistTrustGain);
      this.s.daily.resists++;
      this.s.totals.resists++;
      this.save();

      const cue = this.pickRewardDialogue(ctx, newlyUnlocked, next, false);
      const gainText = gained > 0 ? `+${gained}%` : '已满 200%';
      this.deliver({
        mode: 'reward',
        trust: next,
        gained,
        milestone: cue.milestone,
        closedTab: closedInfo.closed,
        tag: cue.milestone
          ? `🎉 信赖突破 ${cue.milestone}%！解锁新语音`
          : `🧡 信赖提升 (${gainText} · 当前 ${next}%)`,
        title: cue.text,
        detail: closedInfo.closed
          ? `已帮你关掉 ${caught?.keyword || '分心'} 页面 · 今日已成功克制 ${this.s.daily.resists} 次`
          : `成功克制分心冲动 · 今日已克制 ${this.s.daily.resists} 次`,
        sfx: this.c.voiceEnabled ? 'c_ui_intimacy' : null,
        voice: cue.voice,
        fallbackVoices: cue.fallbackVoices,
        subtitles: cue.subtitles,
      });
      return this.view(nowMs);
    }

    if (action === 'allow') {
      const mins = clampInt(Number(value), 1, 120, this.c.allowMinutes);
      const kw = this.activeCatch?.keyword || '休息浏览';
      this.passUntil = nowMs + mins * 60000;
      this.passKeyword = kw;
      this.activeCatch = null;
      this.wasOnDistraction = false;
      this.onPassChange(this.hudPillState(nowMs));
      const ctx = this.currentContext();
      this.deliver({
        mode: 'allow-ack',
        minutes: mins,
        tag: `⏳ 限时放行 ${mins} 分钟`,
        title: `好吧${ctx.nickname}，就只看 ${mins} 分钟哦！`,
        detail: `头顶已开启倒计时，到点后${ctx.operatorName}会准时提醒你回来做正事。`,
        sfx: this.c.voiceEnabled ? 'g_ui_confirm' : null,
      });
      return this.view(nowMs);
    }

    if (action === 'cancel-pass') {
      this.passUntil = 0;
      this.passKeyword = '';
      this.wasOnDistraction = false;
      this.deliver({ mode: 'clear' });
      this.onPassChange(this.hudPillState(nowMs));
      return this.view(nowMs);
    }

    if (action === 'cancel-break') {
      this.breakUntil = 0;
      this.wasOnDistraction = false;
      this.deliver({ mode: 'clear' });
      this.onPassChange(this.hudPillState(nowMs));
      return this.view(nowMs);
    }

    if (action === 'list-apps') {
      const runningApps = typeof this.listApps === 'function'
        ? await this.listApps().catch(() => [])
        : [];
      return { ...this.view(nowMs), runningApps };
    }

    if (action === 'add-todo') {
      const text = typeof value === 'string' ? value.trim().slice(0, 60) : '';
      if (!text) return { ...this.view(nowMs), error: '请输入待办内容' };
      if (this.s.todos.length >= 30) return { ...this.view(nowMs), error: '最多保存 30 条待办，请先清理已完成项' };
      this.s.todos.push({
        id: 'todo_' + nowMs + '_' + Math.random().toString(36).slice(2, 6),
        text,
        done: false,
        rewarded: false,
        createdAt: nowMs,
        doneAt: 0,
      });
      this.save();
      return this.view(nowMs);
    }

    if (action === 'toggle-todo') {
      const todo = this.s.todos.find(t => t.id === value);
      if (!todo) return this.view(nowMs);
      todo.done = !todo.done;
      if (todo.done && !todo.rewarded) {
        todo.rewarded = true;
        todo.doneAt = nowMs;
        this.s.daily.todosDone = (this.s.daily.todosDone || 0) + 1;
        this.s.totals.todosDone = (this.s.totals.todosDone || 0) + 1;
        const ctx = this.currentContext();
        const { next, gained, newlyUnlocked } = this.addTrust(ctx.baseId, this.c.todoTrustGain);
        this.save();
        const cue = this.pickRewardDialogue(ctx, newlyUnlocked, next, false);
        const gainText = gained > 0 ? `+${gained}%` : '已满 200%';
        const doneCount = this.s.todos.filter(t => t.done).length;
        this.deliver({
          mode: 'reward',
          isTodo: true,
          trust: next,
          gained,
          milestone: cue.milestone,
          tag: cue.milestone
            ? `🎉 待办完成 & 信赖突破 ${cue.milestone}%！`
            : `✅ 待办完成 (${gainText} · 信赖 ${next}%)`,
          title: cue.text,
          detail: `已完成「${todo.text}」· 今日待办进度 ${doneCount}/${this.s.todos.length}`,
          sfx: this.c.voiceEnabled ? 'c_ui_intimacy' : null,
          voice: cue.voice,
          fallbackVoices: cue.fallbackVoices,
          subtitles: cue.subtitles,
        });
        return this.view(nowMs);
      }
      this.save();
      return this.view(nowMs);
    }

    if (action === 'remove-todo') {
      const next = this.s.todos.filter(t => t.id !== value);
      if (next.length !== this.s.todos.length) {
        this.s.todos = next;
        this.save();
      }
      return this.view(nowMs);
    }

    if (action === 'clear-done-todos') {
      const next = this.s.todos.filter(t => !t.done);
      if (next.length !== this.s.todos.length) {
        this.s.todos = next;
        this.save();
      }
      return this.view(nowMs);
    }

    if (action === 'test-catch') {
      const ctx = this.currentContext();
      const trust = this.getTrust(ctx.baseId);
      const cue = this.pickCatchDialogue(ctx);
      const sampleLabel = this.c.keywords[0] || this.c.processes[0] || '哔哩哔哩';
      const ok = this.deliver({
        mode: 'catch',
        preview: true,
        catchId: 0,
        keyword: sampleLabel,
        trust,
        allowMinutes: this.c.allowMinutes,
        resistGain: this.c.resistTrustGain,
        tag: `🎯 督导预览 · ${sampleLabel}  |  🧡 信赖 ${trust}%`,
        title: cue.text,
        detail: this.activeGoal()
          ? `当前正事：「${this.activeGoal()}」（点击下方按钮体验信赖奖励）`
          : `模拟检测到打开 ${sampleLabel}（点击下方按钮体验干员鼓励语音）`,
        voice: cue.voice,
        fallbackVoices: cue.fallbackVoices,
        subtitles: cue.subtitles,
      });
      if (ok === false) return { ...this.view(nowMs), error: '请先在桌面显示至少一只接收提醒的干员' };
      return this.view(nowMs);
    }

    if (action === 'preview-voice') {
      const entry = VOICE_CATALOG[value];
      if (!entry) return { ...this.view(nowMs), error: '未知语音条目' };
      const ctx = this.currentContext();
      const trust = this.getTrust(ctx.baseId);
      if (trust < entry.minTrust) {
        return { ...this.view(nowMs), error: `需与${ctx.operatorName}达到 ${entry.minTrust}% 信赖度后解锁（当前 ${trust}%）` };
      }
      const text = resolveSubtitle(ctx.lore, entry.title, ctx.nickname, entry.fallback);
      const fallbackVoices = ['cn_034'];
      const ok = this.deliver({
        mode: 'voice-line',
        tag: `🔊 ${ctx.operatorName} · ${entry.label}`,
        title: text,
        detail: `当前信赖度 ${trust}% / 200%`,
        voice: entry.code,
        fallbackVoices,
        subtitles: buildSubtitles(ctx, [entry.code, ...fallbackVoices]),
        preview: true,
      });
      if (ok === false) return { ...this.view(nowMs), error: '请先在桌面显示干员以播放语音' };
      return this.view(nowMs);
    }

    return this.view(nowMs);
  }

  onPomodoroStart(mins, nowMs = this.now()) {
    if (this.breakUntil > 0) {
      this.breakUntil = 0;
      this.onPassChange(this.hudPillState(nowMs));
    }
    if (!this.c.enabled) return;
    const ctx = this.currentContext();
    const trust = this.getTrust(ctx.baseId);
    const fallbackVoices = ['cn_020', 'cn_001', 'cn_034'];
    const text = resolveSubtitle(ctx.lore, VOICE_CATALOG.depart.title, ctx.nickname, VOICE_CATALOG.depart.fallback);
    this.deliver({
      mode: 'pomodoro-start',
      tag: `🍅 专注行动出发 (${mins} 分钟) · 🧡 ${trust}%`,
      title: text,
      detail: this.activeGoal() ? `本次专注正事：「${this.activeGoal()}」` : `${ctx.operatorName}正在桌面上陪你专注推进正事！`,
      voice: this.c.voiceEnabled ? VOICE_CATALOG.depart.code : null,
      fallbackVoices,
      subtitles: buildSubtitles(ctx, [VOICE_CATALOG.depart.code, ...fallbackVoices]),
    });
  }

  onPomodoroFinish(mins, nowMs = this.now()) {
    this.rollDay(nowMs);
    const ctx = this.currentContext();
    const { next, gained, newlyUnlocked } = this.addTrust(ctx.baseId, this.c.pomodoroTrustGain);
    this.s.daily.pomodoros++;
    this.s.daily.focusMinutes += mins;
    this.s.totals.pomodoros++;
    this.s.totals.focusMinutes += mins;
    this.save();

    let breakNote = '博士记得休息一下眼睛~';
    if (this.c.enabled && this.c.breakEnabled) {
      this.breakUntil = nowMs + this.c.breakMinutes * 60000;
      this.wasOnDistraction = false;
      this.onPassChange(this.hudPillState(nowMs));
      breakNote = `已自动进入 ${this.c.breakMinutes} 分钟休息时间（期间暂停抓包督导）`;
    }

    const cue = this.pickRewardDialogue(ctx, newlyUnlocked, next, true);
    const gainText = gained > 0 ? `+${gained}%` : '已满 200%';
    this.deliver({
      mode: 'reward',
      isPomodoro: true,
      trust: next,
      gained,
      milestone: cue.milestone,
      tag: cue.milestone
        ? `🎉 专注完成 & 信赖突破 ${cue.milestone}%！`
        : `🏆 专注 ${mins} 分钟完成 (${gainText} · 信赖 ${next}%)`,
      title: cue.text,
      detail: `今日已专注 ${this.s.daily.focusMinutes} 分钟（${this.s.daily.pomodoros} 轮）· ${breakNote}`,
      sfx: this.c.voiceEnabled ? 'c_ui_intimacy' : null,
      voice: cue.voice,
      fallbackVoices: cue.fallbackVoices,
      subtitles: cue.subtitles,
    });
    return this.view(nowMs);
  }

  view(nowMs = this.now()) {
    this.rollDay(nowMs);
    const ctx = this.currentContext();
    const trust = this.getTrust(ctx.baseId);
    const voiceGallery = ['idle', 'assistant', 'trustTouch', 'trust1', 'trust2', 'trust3'].map(key => {
      const item = VOICE_CATALOG[key];
      const unlocked = trust >= item.minTrust;
      return {
        key,
        label: item.label,
        minTrust: item.minTrust,
        unlocked,
        text: unlocked ? resolveSubtitle(ctx.lore, item.title, ctx.nickname, item.fallback) : `信赖达到 ${item.minTrust}% 解锁`,
      };
    });
    return {
      c: this.c,
      operator: {
        id: ctx.operatorId,
        baseId: ctx.baseId,
        name: ctx.operatorName,
        trust,
        maxTrust: MAX_TRUST,
      },
      pass: this.passState(nowMs),
      break: this.breakState(nowMs),
      presets: {
        keywords: PRESET_KEYWORDS,
        processes: PRESET_PROCESSES,
      },
      daily: this.s.daily,
      totals: this.s.totals,
      todos: this.s.todos,
      voices: voiceGallery,
    };
  }
}

module.exports = {
  FocusGuard,
  MAX_TRUST,
  TRUST_MILESTONES,
  DEFAULT_KEYWORDS,
  DEFAULT_PROCESSES,
  PRESET_KEYWORDS,
  PRESET_PROCESSES,
  VOICE_CATALOG,
  normalizeConfig,
  normalizeKeywords,
  normalizeProcesses,
  normalizeState,
  matchDistractionTitle,
  matchDistractionWindow,
  resolveSubtitle,
  buildSubtitles,
};
