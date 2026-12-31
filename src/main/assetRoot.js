const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AssetCatalog } = require('./assetCatalog');

function defaultAssetRoot({ userData, packaged, appPath, exe, platform, appImage }) {
  // Do not write inside a signed .app or the temporary AppImage mount.
  let base = userData;
  if (!packaged) base = appPath;
  else if (platform === 'win32') base = path.dirname(exe);
  else if (platform === 'linux' && appImage) base = path.dirname(appImage);
  return path.join(base, 'ark-models');
}

function isPath(value) {
  return typeof value === 'string' && value.trim().length > 0 && !value.includes('\0');
}

function openAssetLibrary(root) {
  if (!isPath(root) || !fs.existsSync(path.join(root, 'models_data.json'))) {
    throw new Error('未找到 models_data.json。请确认素材盘已连接，或选择包含该文件的素材根目录后重试。');
  }
  const invalid = '素材索引不可用，文件可能为空或已损坏。请检查 models_data.json 或重新同步目录后重试。';
  try {
    const catalog = new AssetCatalog(root);
    if (catalog.hasIndex && catalog.getCatalogMeta().totalCount) return catalog;
  } catch (cause) {
    throw new Error(invalid, { cause });
  }
  throw new Error(invalid);
}

function loadAssetLibrary({ configured, proposed, userData }) {
  const saved = isPath(configured) ? configured : '';
  const tried = new Set();
  for (const root of [saved, proposed, path.join(userData, 'ark-models')]) {
    if (!root) continue;
    const key = path.resolve(root);
    const id = process.platform === 'win32' ? key.toLowerCase() : key;
    if (tried.has(id)) continue;
    tried.add(id);
    try {
      const catalog = openAssetLibrary(root);
      // A removable drive can be offline when the installer restarts the app.
      // Never persist a temporary fallback over the user's original choice.
      // A leftover index in the old user profile is useful for browsing, but
      // is not a choice to put the first model download on the system drive.
      const existingLibrary = key === path.resolve(proposed) || catalog.getCatalogMeta().downloadedCount > 0;
      return { catalog, remember: !saved && existingLibrary ? catalog.arkPetsRoot : '' };
    } catch {
      // Try the next location without changing any of the indexes.
    }
  }
  // Leave the download target ready without re-reading a broken index.
  const catalog = new AssetCatalog();
  catalog.arkPetsRoot = path.resolve(proposed);
  return { catalog, remember: '' };
}

function resolveAssetRoot(configured, proposed, userData) {
  return loadAssetLibrary({ configured, proposed, userData }).catalog.arkPetsRoot;
}

function pickerDefaultPath(configured, active, proposed) {
  for (const root of [configured, active]) {
    if (!isPath(root)) continue;
    try {
      if (fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) return root;
    } catch {
      // Disconnected drives and inaccessible folders cannot host the picker.
    }
  }
  return path.dirname(proposed);
}

async function confirmAssetRoot({
  current, action, dialog, parent, signal, platform = process.platform, preferOtherDrive = false,
}) {
  let root = current;
  let suggestChange = preferOtherDrive && platform === 'win32' && /^c:[\\/]/i.test(root);
  while (true) {
    signal.throwIfAborted();
    if (!parent || parent.isDestroyed()) return null;
    const { response } = await dialog.showMessageBox(parent, {
      type: 'question', title: '确认素材下载目录', message: action,
      detail: '保存到：\n' + root + '\n\n' +
        (suggestChange ? '安装位置在 C 盘，建议将模型素材下载到其他盘，以节省系统盘空间。\n' : '') +
        '下载成功后将使用这个素材库。更改目录不会搬移原有素材。',
      buttons: [suggestChange ? '仍下载到 C 盘' : '确认下载', '更改目录…', '取消'],
      defaultId: suggestChange ? 1 : 0, cancelId: 2, noLink: true,
    });
    signal.throwIfAborted();
    if (parent.isDestroyed()) return null;
    if (response === 0) {
      try {
        fs.mkdirSync(root, { recursive: true });
        // Windows access(W_OK) alone does not reliably check directory ACLs.
        const probe = path.join(root, '.arkmates-' + randomUUID());
        fs.writeFileSync(probe, '', { flag: 'wx' });
        fs.unlinkSync(probe);
        return root;
      } catch (err) {
        const retry = await dialog.showMessageBox(parent, {
          type: 'warning', title: '无法保存素材', message: '这个目录无法写入，请更改目录。',
          detail: root + '\n' + err.message, buttons: ['更改目录…', '取消'], cancelId: 1, noLink: true,
        });
        signal.throwIfAborted();
        if (retry.response !== 0 || parent.isDestroyed()) return null;
      }
    } else if (response !== 1) return null;

    const picked = await dialog.showOpenDialog(parent, {
      title: '选择素材下载目录', buttonLabel: '选择此目录',
      defaultPath: pickerDefaultPath('', root, root),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) return null;
    root = picked.filePaths[0];
    suggestChange = false;
  }
}

// A new library needs the index to work offline. Never replace another
// library's index during a model download, only an explicit sync can do that.
function targetCatalog(current, root) {
  if (root === current.arkPetsRoot) return current;
  const index = path.join(root, 'models_data.json');
  if (!fs.existsSync(index)) {
    fs.copyFileSync(path.join(current.arkPetsRoot, 'models_data.json'), index, fs.constants.COPYFILE_EXCL);
  }
  return openAssetLibrary(root);
}

module.exports = {
  defaultAssetRoot, resolveAssetRoot, loadAssetLibrary, openAssetLibrary, pickerDefaultPath,
  confirmAssetRoot, targetCatalog,
};
