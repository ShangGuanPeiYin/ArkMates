const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function readConfig(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return '';
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('请检查配置文件类型或大小');
  return fs.readFileSync(file, 'utf8');
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function approvalHook(tool, home, enable) {
  if (!['codex', 'claude', 'mimo'].includes(tool)) throw new Error('不支持的工具');
  if (!path.isAbsolute(home)) throw new Error('请将工具配置目录设为绝对路径');
  if (tool === 'mimo') return mimoHook(home, enable);
  const file = path.join(home, tool === 'codex' ? 'hooks.json' : 'settings.json');
  const folder = path.join(home, 'arkmates-approvals');
  const script = path.join(folder, 'notifyApproval.cjs');
  // Use a literal absolute path, safe in both PowerShell and POSIX shells.
  if (/["`$%!:&<>|\r\n]/.test(script.slice(path.parse(script).root.length))) {
    throw new Error('配置路径含有不适用于 Hook 命令的特殊字符');
  }
  const command = 'node "' + script.split(path.sep).join('/') + '"';
  const original = readConfig(file);
  let config;
  try {
    config = original ? JSON.parse(original.replace(/^\uFEFF/, '')) : {};
  } catch { throw new Error('配置不是标准 JSON，未修改文件'); }
  if (!isObject(config) || ('hooks' in config && !isObject(config.hooks))) {
    throw new Error('请检查现有 hooks 配置');
  }
  config.hooks ??= {};
  const groups = 'PermissionRequest' in config.hooks ? config.hooks.PermissionRequest : [];
  if (!Array.isArray(groups) || !groups.every(g => Array.isArray(g?.hooks))) {
    throw new Error('请检查已有的 PermissionRequest 配置');
  }
  const ours = h => h?.type === 'command' && h.command === command;
  const enabled = groups.some(g => g.hooks.some(ours));
  if (typeof enable !== 'boolean' || enabled === enable) return { enabled, file };
  if (enable) {
    if (!fs.statSync(home, { throwIfNoEntry: false })?.isDirectory()) throw new Error('请先安装并启动一次该工具');
    const node = process.platform === 'win32' ? 'node.exe' : 'node';
    const found = (process.env.PATH || '').split(path.delimiter).some(dir =>
      path.isAbsolute(dir) && fs.statSync(path.join(dir, node), { throwIfNoEntry: false })?.isFile());
    if (!found) throw new Error('请先安装 Node.js 并将 node 加入 PATH，然后重启 ArkMates');
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(folder).isDirectory()) throw new Error('请检查提醒脚本目录');
    const body = fs.readFileSync(path.join(__dirname, 'notifyApproval.cjs'), 'utf8');
    if (!fs.existsSync(script)) fs.writeFileSync(script, body, { flag: 'wx', mode: 0o600 });
    if (readConfig(script) !== body) throw new Error('同名脚本内容不同，未覆盖');
    config.hooks.PermissionRequest = [...groups, { hooks: [{ type: 'command', command, timeout: 3 }] }];
  } else {
    const keep = groups.flatMap(group => {
      if (!group.hooks.some(ours)) return [group];
      const hooks = group.hooks.filter(h => !ours(h));
      return hooks.length ? [{ ...group, hooks }] : [];
    });
    if (keep.length) config.hooks.PermissionRequest = keep;
    else delete config.hooks.PermissionRequest;
  }
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  try {
    if (readConfig(file) !== original) throw new Error('配置已被其他程序更新，请重试');
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { enabled: enable, file };
}

function mimoHook(home, enable) {
  const dir = path.join(home, 'hooks');
  const file = path.join(dir, 'arkmates-approval.js');
  const source = fs.readFileSync(path.join(__dirname, 'mimoApproval.mjs'), 'utf8');
  const enabled = fs.existsSync(file);
  if (enabled && readConfig(file) !== source) throw new Error('同名脚本内容不同，未修改');
  if (typeof enable !== 'boolean' || enabled === enable) return { enabled, file };
  if (!fs.statSync(home, { throwIfNoEntry: false })?.isDirectory()) throw new Error('请先启动一次 MiMo Code');
  for (const folder of [dir, path.join(home, 'arkmates-approvals')]) {
    if (enable) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (fs.existsSync(folder) && !fs.lstatSync(folder).isDirectory()) throw new Error('请检查提醒脚本目录');
  }
  if (enable) fs.writeFileSync(file, source, { flag: 'wx', mode: 0o600 });
  else fs.unlinkSync(file);
  return { enabled: enable, file };
}

module.exports = { approvalHook };
