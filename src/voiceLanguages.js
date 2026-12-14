// Shared by the settings page and main process. Order also defines fallback order.
const voiceLanguages = {
  cn: '中配', jp: '日配', en: '英语', kr: '韩语', dialect: '中文方言',
  ru: '俄语', it: '意大利语', de: '德语', fr: '法语', es: '西班牙语', original: '联动原声',
};

function voiceSelection(available, preferred, global) {
  const choices = global ? Object.keys(voiceLanguages).filter(k => k !== 'original') : [...available];
  if (choices.length >= 2) choices.push('random');
  const random = preferred === 'random' && available.length >= 2;
  const effective = random || available.includes(preferred) ? preferred : available[0];
  const value = global ? preferred : effective;
  let hint = '';
  if (!effective) hint = '暂无互动语音';
  else if (available.length === 1) hint = '当前干员仅有' + voiceLanguages[effective];
  else if (random) hint = '每次从当前干员的 ' + available.length + ' 种配音中随机播放';
  else if (effective !== preferred) hint = '当前干员没有' + voiceLanguages[preferred] + '，使用' + voiceLanguages[effective];
  else if (global) hint = '缺少所选配音时优先使用中配、日配';
  return { choices, value, hint };
}

if (typeof module !== 'undefined') module.exports = { voiceLanguages, voiceSelection };
