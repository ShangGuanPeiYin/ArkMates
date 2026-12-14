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

const { matchWorldbook } = require('./worldbook');
const categories = {
  日常交流: ['任命助理', '交谈1', '交谈2', '交谈3'],
  深入关系: ['信赖提升后交谈1', '信赖提升后交谈2', '信赖提升后交谈3'],
  人物成长: ['晋升后交谈1', '晋升后交谈2'],
  桌宠互动: ['戳一下', '信赖触摸', '闲置', '问候'],
  身份与特殊: ['干员报到', '生日'],
};

function starters(record) {
  const place = record.basicInfo.match(/【出身地】\s*([^\n【]+)/)?.[1]?.trim();
  const name = record.basicInfo.match(/【代号】\s*([^\n【]+)/)?.[1]?.trim();
  const topics = matchWorldbook({ userMessage: [record.resume, ...record.voiceLines.map(v => v.text)].join(' ') })
    .map(t => t.title).filter(t => !['罗德岛', '矿石病'].includes(t));
  return [
    topics.length ? '聊聊你对' + topics[0] + '的印象？' : (name || '你') + '，最难忘的任务是哪一次？',
    place && !/不明|未知|保密|未公开/.test(place) ? '你还记得' + place + '的什么风景？'
      : '能聊聊' + (name || '自己') + '这个代号的由来吗？',
    '今天有点累，陪我聊一会儿吧。',
  ];
}

function distillLoreIndex(handbookData, charwordData) {
  const voices = new Map();
  for (const w of Object.values(charwordData?.charWords || {})) {
    if (!w || w.wordKey !== w.charId || typeof w.voiceText !== 'string' || !w.voiceText.trim()) continue;
    if (!voices.has(w.charId)) voices.set(w.charId, new Map());
    voices.get(w.charId).set(w.voiceTitle, w.voiceText.trim());
  }
  const index = {};
  for (const [id, entry] of Object.entries(handbookData?.handbookDict || {})) {
    if (!/^char_\d+_[a-z0-9]+$/i.test(id)) continue;
    const record = { basicInfo: '', resume: '', clinicalAnalysis: '', stories: [], promotionRecords: [], voiceLines: [] };
    for (const row of Array.isArray(entry?.storyTextAudio) ? entry.storyTextAudio : []) {
      const title = row?.storyTitle;
      const text = (Array.isArray(row?.stories) ? row.stories : []).map(s => s?.storyText?.trim()).filter(Boolean).join('\n\n');
      if (!text) continue;
      const field = new Map([['基础档案','basicInfo'],['客观履历','resume'],['临床诊断分析','clinicalAnalysis']]).get(title);
      if (field) record[field] = [record[field], text].filter(Boolean).join('\n\n');
      else if (/^(档案资料|升变档案)/.test(title)) record.stories.push({ title, text });
      else if (/^晋升记录/.test(title)) record.promotionRecords.push({ title, text });
    }
    for (const [category, titles] of Object.entries(categories)) {
      for (const title of titles) {
        const text = voices.get(id)?.get(title);
        if (text) record.voiceLines.push({ title, category, text });
      }
    }
    if (Object.values(record).some(v => v.length)) index[id] = { ...record, starterPrompts: starters(record) };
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

function readCache(file, notes = false) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (notes) return data?.customNotes && Object.values(data.customNotes).every(n => typeof n === 'string')
      ? data.customNotes : null;
    if (![1, 2].includes(data?.version) || !data.index || (data.updatedAt && !Object.keys(data.index).length)) return;
    if (Object.values(data.index).every(item => Array.isArray(item?.voiceLines) &&
        item.voiceLines.every(line => typeof (data.version === 1 ? line : line?.text) === 'string'))) return data;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
}

function install(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { flush: true });
    fs.renameSync(tmp, file);
    try {
      fs.copyFileSync(file, tmp);
      fs.renameSync(tmp, file + '.bak');
    } catch (error) { console.warn('档案备份失败', error.message); }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

class LoreStore {
  constructor(file, fetchImpl = globalThis.fetch, voices) {
    this.file = file;
    this.voices = voices;
    this.notesFile = path.join(path.dirname(file), 'operator-lore-notes.json');
    this.fetchImpl = fetchImpl;
    this.syncPromise = null;
    this.v2UpgradeTried = false;
    this.data = readCache(file) || readCache(file + '.bak') || { version: 2, index: {}, updatedAt: null };
    this.notes = readCache(this.notesFile, true) || readCache(this.notesFile + '.bak', true);
    if (!this.notes) {
      this.notes = this.data.customNotes || {};
      if (this.data.version === 1) install(this.notesFile, { customNotes: this.notes });
    }
  }

  getOperatorLore(id, type) {
    const charId = resolveLoreCharId(id, type);
    const record = this.data.index[charId];
    const result = { charId, hasLore: !!record, basicInfo: '', resume: '', clinicalAnalysis: '',
      stories: [], promotionRecords: [], voiceLines: [], ...record, customNote: this.notes[charId] || '' };
    if (this.data.version === 1) {
      result.voiceLines = result.voiceLines.map(text => ({ text, category: '旧版', title: '台词' }));
      if (result.storySummary) result.stories = [{ title: '故事节选', text: result.storySummary }];
    }
    result.starterPrompts ||= starters(result);
    return result;
  }

  setCustomNote(charId, note) {
    if (!/^char_\d{3,4}_[a-z0-9]+$/i.test(charId) || typeof note !== 'string' || note.length > 500) {
      throw new Error('请检查干员与补充内容（最多 500 字）。');
    }
    const customNotes = { ...this.notes };
    if (note.trim()) customNotes[charId] = note.trim();
    else delete customNotes[charId];
    install(this.notesFile, { customNotes });
    this.notes = customNotes;
  }

  async prepareLore(id, type, startSync, timeoutMs = 6000) {
    const needsSync = !this.data.updatedAt || (this.data.version < 2 && !this.v2UpgradeTried);
    if (needsSync && !this.syncPromise && resolveLoreCharId(id, type)) {
      this.v2UpgradeTried = true;
      let timer;
      try {
        await Promise.race([startSync(), new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
      } catch (error) {
        console.warn('档案同步失败，继续使用本地资料', error.message);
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
        const data = { version: 2, index, updatedAt: Date.now() };
        install(this.file, data);
        this.data = data;
        try { this.voices?.update(words); }
        catch (error) { console.warn('配音索引更新失败，保留现有语种', error.message); }
      }).finally(() => { this.syncPromise = null; });
    }
    return this.syncPromise;
  }
}

module.exports = { LoreStore, TERRA_WORLDBOOK, resolveOperatorBaseId, resolveLoreCharId, distillLoreIndex };
