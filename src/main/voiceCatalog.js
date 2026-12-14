const fs = require('node:fs');
const { voiceLanguages } = require('../voiceLanguages');

const languages = {
  CN_MANDARIN: 'cn', JP: 'jp', EN: 'en', KR: 'kr', CN_TOPOLECT: 'dialect',
  RUS: 'ru', ITA: 'it', GER: 'de', FRE: 'fr', SPA: 'es', LINKAGE: 'original',
};
const folders = { cn: 'voice_cn', jp: 'voice', en: 'voice_en', kr: 'voice_kr', original: 'voice' };
const suffixes = { dialect: '_cn_topolect', it: '_ita' };
const modelPattern = /^(\d{3,4}_[a-z0-9]+)(?:_[a-z0-9_]+)?(?:#\d+)?$/;

// Store only language codes. Never use a downloaded voicePath as a URL or local path.
function extractVoices({ voiceLangDict, charWords }) {
  const result = {};
  for (const [key, entry] of Object.entries(voiceLangDict || {})) {
    if (!key.startsWith('char_') || !modelPattern.test(key.slice(5))) continue;
    const codes = [];
    if (charWords[key + '_CN_034'] || charWords[key + '_CN_036']) {
      for (const [tag, code] of Object.entries(languages)) {
        const info = entry.dict?.[tag];
        if (!info) continue;
        codes.push(tag === 'LINKAGE' && /\/voice_cn\/$/i.test(info.voicePath) ? 'cn' : code);
      }
    }
    result[key.slice(5)] = codes;
  }
  return result;
}

class VoiceCatalog {
  constructor(file) {
    this.file = file;
    this.extra = {};
    if (file && fs.existsSync(file)) {
      try { this.extra = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; }
      catch (error) { console.warn('配音索引读取失败', error.message); }
    }
  }

  update(words) {
    const entries = extractVoices(words);
    if (!Object.keys(entries).length) return;
    const next = { ...this.extra, ...entries };
    if (this.file) {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(next));
      fs.renameSync(this.file + '.tmp', this.file);
    }
    this.extra = next;
  }

  tracks(id, type) {
    const base = type !== 'Enemy' && typeof id === 'string' && modelPattern.exec(id)?.[1];
    if (!base) return {};
    const models = new Set([id, base]);
    if (base === '1001_amiya2' || base === '1037_amiya3') models.add('002_amiya');
    const index = require('./voiceIndex.json');
    const tracks = {};
    for (const lang of Object.keys(voiceLanguages)) {
      for (const model of models) {
        const added = this.extra[model];
        if (!index[model]?.includes(lang) && !(Array.isArray(added) && added.includes(lang))) continue;
        const dir = (folders[lang] || 'voice_custom') + '/char_' + model + (suffixes[lang] || '');
        (tracks[lang] ??= []).push(dir);
      }
    }
    return tracks;
  }
}

module.exports = { VoiceCatalog, extractVoices };
