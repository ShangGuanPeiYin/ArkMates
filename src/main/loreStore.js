const fs = require('node:fs');
const path = require('node:path');

const TERRA_WORLDBOOK = '泰拉大陆常遭天灾，许多城市建在可移动的平台上，依靠天灾信使的预警迁徙避险。源石为工业和源石技艺提供能量，接触它也可能引发矿石病。感染者要面对疾病和社会排斥。罗德岛制药以陆行舰为家，研究治疗方法，救助感染者。博士与阿米娅、凯尔希共事，负责战术指挥，和来自各地的干员并肩行动。炎国龙门商贸繁盛，维多利亚与乌萨斯各有纷争。卡西米尔的骑士竞技深受商业影响，拉特兰重视律法，叙拉古有家族传统。哥伦比亚的莱茵生命探索科技，谢拉格坐落雪山，阿戈尔文明深藏海中。';

function resolveOperatorBaseId(id, type) {
  if (type === 'Enemy') return id;
  const base = /^(\d{3,4}_[a-z0-9]+)(?:_.+#\d+)?$/i.exec(id)?.[1];
  return ['1001_amiya2', '1037_amiya3'].includes(base) ? '002_amiya' : base || id;
}

function resolveLoreCharId(id, type) {
  const base = resolveOperatorBaseId(id, type);
  return type !== 'Enemy' && /^\d{3,4}_[a-z0-9]+$/i.test(base) ? 'char_' + base : null;
}

const titles = ['任命助理', '交谈1', '交谈2', '交谈3', '信赖提升后交谈1', '信赖提升后交谈2', '信赖提升后交谈3', '问候', '闲置'];
const clean = text => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';

function excerpt(text, limit) {
  if (text.length <= limit) return text;
  const part = text.slice(0, limit - 1);
  const end = Math.max(...['。', '？', '！'].map(p => part.lastIndexOf(p)));
  return end >= limit / 2 ? part.slice(0, end + 1) : part.replace(/[\uD800-\uDBFF]$/, '') + '…';
}

function distillLoreIndex(handbookData, charwordData) {
  const voices = new Map();
  for (const w of Object.values(charwordData?.charWords || {})) {
    if (!w || w.wordKey !== w.charId || !titles.includes(w.voiceTitle) || !clean(w.voiceText)) continue;
    if (!voices.has(w.charId)) voices.set(w.charId, new Map());
    voices.get(w.charId).set(w.voiceTitle, clean(w.voiceText));
  }
  const index = {};
  for (const [id, entry] of Object.entries(handbookData?.handbookDict || {})) {
    if (!/^char_\d+_[a-z0-9]+$/i.test(id)) continue;
    const stories = [];
    let basicInfo = '', resume = '';
    for (const row of Array.isArray(entry?.storyTextAudio) ? entry.storyTextAudio : []) {
      const text = (Array.isArray(row?.stories) ? row.stories : []).map(s => clean(s?.storyText)).join(' ').trim();
      if (!text) continue;
      if (row.storyTitle === '基础档案' && !basicInfo) {
        basicInfo = [...text.matchAll(/【(代号|性别|战斗经验|出身地|种族|矿石病感染情况)】([^【]*)/g)]
          .map(m => m[1] + '：' + m[2].trim()).join(' · ');
      }
      if (row.storyTitle === '客观履历' && !resume) resume = excerpt(text, 300);
      if (/^(档案资料[一二三四]|升变档案)/.test(row.storyTitle)) {
        stories.push(text.replace(/【权限记录】/g, '').trim());
      }
    }
    const budget = Math.floor(321 / (stories.length || 1)) - 1;
    const storySummary = stories.map(s => excerpt(s, budget)).join(' ');
    const voiceLines = [];
    let remaining = 300;
    for (const title of titles) {
      const line = voices.get(id)?.get(title);
      if (!line || voiceLines.includes(line)) continue;
      const sample = excerpt(line, Math.min(100, remaining));
      voiceLines.push(sample);
      remaining -= sample.length;
      if (voiceLines.length === 7 || remaining < 10) break;
    }
    if (basicInfo || resume || storySummary || voiceLines.length) index[id] = { basicInfo, resume, storySummary, voiceLines };
  }
  return index;
}

const cdn = 'https://cdn.jsdelivr.net/gh/Kengxxiao/ArknightsGameData@master/zh_CN/gamedata/excel/';
const raw = 'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/';

async function download(name, key, mirror, fetchImpl) {
  for (const base of mirror === 'github' ? [raw] : [cdn, raw]) {
    try {
      const response = await fetchImpl(base + name + '_table.json', { signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!Object.keys(data?.[key] || {}).length) throw new Error('数据表为空');
      return data;
    } catch (error) {
      if (base === raw) throw new Error('档案下载失败，请检查网络后重试。' + error.message);
    }
  }
}

function readCache(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
    if (data?.version !== 1 || !isMap(data.index) || !isMap(data.customNotes)) return;
    if (data.updatedAt && !Object.keys(data.index).length) return;
    if (!Object.values(data.customNotes).every(note => typeof note === 'string')) return;
    if (Object.values(data.index).every(item => Array.isArray(item?.voiceLines) &&
        item.voiceLines.every(line => typeof line === 'string'))) return data;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
}

class LoreStore {
  constructor(file, fetchImpl = globalThis.fetch) {
    this.file = file;
    this.fetchImpl = fetchImpl;
    this.syncPromise = null;
    this.data = readCache(file) || readCache(file + '.bak') ||
      { version: 1, index: {}, updatedAt: null, customNotes: {} };
  }

  save(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(data), { flush: true });
      fs.renameSync(tmp, this.file);
      this.data = data;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    // Keep a last-good copy including the most recent user edits.
    try {
      fs.copyFileSync(this.file, tmp);
      fs.renameSync(tmp, this.file + '.bak');
    } catch (error) {
      console.warn('档案备份失败', error.message);
    }
  }

  getOperatorLore(id, type) {
    const charId = resolveLoreCharId(id, type);
    const record = this.data.index[charId];
    return { charId, hasLore: !!record, basicInfo: '', resume: '', storySummary: '', voiceLines: [],
      ...record, customNote: this.data.customNotes[charId] || '' };
  }

  setCustomNote(charId, note) {
    if (!/^char_\d{3,4}_[a-z0-9]+$/i.test(charId) || typeof note !== 'string' || note.length > 500) {
      throw new Error('请检查干员与补充内容（最多 500 字）。');
    }
    const customNotes = { ...this.data.customNotes };
    if (note.trim()) customNotes[charId] = note.trim();
    else delete customNotes[charId];
    this.save({ ...this.data, customNotes });
  }

  async prepareLore(id, type, startSync, timeoutMs = 6000) {
    if (!this.data.updatedAt && !this.syncPromise && resolveLoreCharId(id, type)) {
      let timer;
      try {
        await Promise.race([startSync(), new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
      } catch (error) {
        console.warn('暂用内置世界观', error.message);
      } finally {
        clearTimeout(timer);
      }
    }
    return this.getOperatorLore(id, type);
  }

  sync(mirror) {
    if (!this.syncPromise) {
      this.syncPromise = Promise.all([
        download('handbook_info', 'handbookDict', mirror, this.fetchImpl),
        download('charword', 'charWords', mirror, this.fetchImpl),
      ]).then(([book, words]) => {
        const index = distillLoreIndex(book, words);
        if (!Object.keys(index).length) throw new Error('未找到有效干员档案。');
        this.save({ ...this.data, index, updatedAt: Date.now() });
      }).finally(() => { this.syncPromise = null; });
    }
    return this.syncPromise;
  }
}

module.exports = { LoreStore, TERRA_WORLDBOOK, resolveOperatorBaseId, resolveLoreCharId, distillLoreIndex };
