const fs = require('node:fs');
const path = require('node:path');

const categories = { 新增: '✨', 优化: '🎨', 修复: '🐛', 移除: '🗑️' };

function releaseNotes(changelog, tag) {
  const lines = changelog.split(/\r?\n/);
  const heading = '**' + tag + ' 更新**';
  const start = lines.indexOf(heading);
  if (start < 0 || lines.lastIndexOf(heading) !== start) {
    throw new Error('CHANGELOG.md 需要唯一的版本标题 ' + heading);
  }

  const groups = new Map();
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (/^(?:\*\*v\d|#|\||---)/.test(line)) break;
    const match = /^- \*\*(新增|优化|修复|移除)\*\*\s+(.+)$/.exec(line.trim());
    if (!match) throw new Error('更新条目格式错误：' + line);
    const [, category, description] = match;
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push('- ' + description);
  }
  if (!groups.size) throw new Error(tag + ' 没有更新条目');
  const sections = ['## 本次更新'];
  for (const [category, items] of groups) {
    sections.push('### ' + categories[category] + ' ' + category + '\n\n' + items.join('\n'));
  }
  return sections.join('\n\n');
}

if (require.main === module) {
  const tag = 'v' + require('../package.json').version;
  if (process.argv[2] && process.argv[2] !== tag) throw new Error('Tag must match ' + tag);
  const changelog = fs.readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8');
  const footer = fs.readFileSync(path.join(__dirname, 'release-install.md'), 'utf8');
  process.stdout.write(releaseNotes(changelog, tag) + '\n\n' + footer);
}

module.exports = { releaseNotes };
