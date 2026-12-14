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

function resolveAssetRoot(configured, proposed, userData) {
  const legacy = path.join(userData, 'ark-models');
  return [configured, proposed, legacy].find(dir => dir && fs.existsSync(path.join(dir, 'models_data.json')))
    || proposed;
}

async function confirmAssetRoot({ current, action, dialog, parent, signal }) {
  let root = current;
  while (true) {
    signal.throwIfAborted();
    if (!parent || parent.isDestroyed()) return null;
    const { response } = await dialog.showMessageBox(parent, {
      type: 'question', title: '确认素材下载目录', message: action,
      detail: '保存到：\n' + root + '\n\n下载成功后将使用这个素材库。更改目录不会搬移原有素材。',
      buttons: ['确认下载', '更改目录…', '取消'], defaultId: 0, cancelId: 2, noLink: true,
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
      defaultPath: fs.existsSync(root) ? root : path.dirname(root),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) return null;
    root = picked.filePaths[0];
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
  const target = new AssetCatalog(root);
  if (!target.hasIndex || !target.getCatalogMeta().totalCount) throw new Error('所选目录的素材索引不可用，请先同步目录。');
  return target;
}

module.exports = { defaultAssetRoot, resolveAssetRoot, confirmAssetRoot, targetCatalog };
