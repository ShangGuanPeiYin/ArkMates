// Refresh offline availability without distributing scripts, voice lines or audio from the game.
const fs = require('node:fs');
const path = require('node:path');
const { extractVoices } = require('../src/main/voiceCatalog');

async function main() {
  const url = 'https://raw.githubusercontent.com/Kengxxiao/ArknightsGameData/master/zh_CN/gamedata/excel/charword_table.json';
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error('HTTP ' + response.status);
  const index = extractVoices(await response.json());
  const ids = Object.keys(index).sort();
  if (ids.length < 400 || !index['002_amiya']?.includes('en')) throw Error('配音索引不完整');
  const rows = ids.map(id => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(index[id]));
  fs.writeFileSync(path.join(__dirname, '../src/main/voiceIndex.json'), '{\n' + rows.join(',\n') + '\n}\n');
  console.log('配音索引已更新，共 ' + ids.length + ' 个条目');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
