const path = require('node:path');
const { downloadCatalogIndex } = require('./assetDownloader');
const { confirmAssetRoot, openAssetLibrary, pickerDefaultPath } = require('./assetRoot');

// The saved preference, active library and first download destination can all
// differ while the user's original drive is disconnected.
function createAssetLocation({ store, current, proposed, parent, dialog, onActivated, fetchImpl }) {
  function meta() {
    const data = current().getCatalogMeta();
    const saved = store.data.arkPetsRoot;
    const pendingRoot = saved && (!data.hasIndex || path.resolve(saved) !== data.root) ? saved : '';
    const selected = saved && !pendingRoot;
    return {
      ...data, pendingRoot, defaultCacheRoot: proposed,
      downloadRoot: data.hasIndex && (selected || data.downloadedCount) ? data.root : proposed,
    };
  }

  function confirmDownload(controller, action) {
    const { downloadRoot, hasIndex, root } = meta();
    return confirmAssetRoot({
      current: downloadRoot, action, dialog, parent: parent(), signal: controller.signal,
      preferOtherDrive: !hasIndex || downloadRoot !== root,
    });
  }

  async function syncIndex(controller, opts = {}) {
    const source = store.data.assetSource;
    const mirror = opts.mirror || source?.mirror || 'jsdelivr';
    const customBaseUrl = opts.customBaseUrl ?? source?.customBaseUrl ?? '';
    const root = await confirmDownload(controller, '下载并同步干员目录');
    if (!root) return { ok: false, canceled: true };
    await downloadCatalogIndex(root, { mirror, customBaseUrl, fetchImpl, signal: controller.signal });
    controller.signal.throwIfAborted();
    const { pendingRoot, hasIndex } = meta();
    // Syncing an already active temporary library does not replace the preference.
    const remember = !pendingRoot || !hasIndex || root !== current().arkPetsRoot;
    return select(root, { assetSource: { mirror, customBaseUrl } }, remember);
  }

  function select(root, extra = {}, remember = true) {
    // Validate again after a download, as the underlying drive may have gone offline.
    const catalog = openAssetLibrary(root);
    const prev = store.getAll();
    const patch = remember ? { ...extra, arkPetsRoot: catalog.arkPetsRoot } : extra;
    const next = Object.keys(patch).length ? store.update(patch) : prev;
    // Reconnecting can change the model even if the configured root and ID match.
    catalog.generation = current().generation + 1;
    onActivated(catalog, prev, next, patch);
    return { ok: true, meta: meta() };
  }

  function finishBatch(target, result) {
    const changed = target !== current();
    if (changed && (result.cancelled || result.failed || result.phase === 'failed')) return;
    select(target.arkPetsRoot, {}, changed);
  }

  async function pick(controller) {
    const win = parent();
    const res = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
      title: '选择 ArkPets / Ark-Models 素材根目录（需包含 models_data.json）',
      defaultPath: pickerDefaultPath(store.data.arkPetsRoot, current().arkPetsRoot, proposed),
      properties: ['openDirectory'],
    });
    controller.signal.throwIfAborted();
    if (res.canceled || !res.filePaths?.[0]) return { ok: false, canceled: true };
    return select(res.filePaths[0]);
  }

  function retry(controller) {
    controller.signal.throwIfAborted();
    const { pendingRoot } = meta();
    if (!pendingRoot) return { ok: true, meta: meta() };
    return select(pendingRoot);
  }

  return { meta, pick, retry, syncIndex, confirmDownload, finishBatch, select };
}

module.exports = { createAssetLocation };
