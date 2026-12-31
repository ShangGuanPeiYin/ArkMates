const { byId } = require('./furnitureLibrary');
const { FurnitureImport, errorMessage } = require('./furnitureImport');

function removalDetail(config, id, layer, restore) {
  const notes = ['仅移除图库内的副本，原文件和校准参数将保留。'];
  if (layer === 'front') notes.push('底图仍可使用。');
  else {
    const references = pref => pref?.sit === id || pref?.sleep === id;
    if (references(config?.furnitureDefaults)) notes.push('全局休息偏好指定了此件。');
    const pets = config?.pets?.filter(pet => references(pet.furniture)) || [];
    if (pets.length) notes.push(pets.length + ' 只桌宠单独指定了此件。');
    const placements = config?.furnitureRoom?.placements?.filter(p => p.id === id) || [];
    if (placements.length) notes.push('桌面有 ' + placements.length + ' 个相关摆件。');
    if (restore) notes.push('将恢复内置图片。若要重置校准，请到「坐卧校准」恢复内置建议值并保存。');
    else if (notes.length > 1) notes.push('这些设置将保留，重新导入后才可继续使用。');
  }
  return notes.join('\n');
}

function resetVerification(manager, changed) {
  const tuning = manager.store?.data?.furnitureRoom?.tuning;
  if (!tuning?.some(row => row.verified && changed.includes(row.id))) return '';
  try {
    manager.commit({ furnitureRoom: { tuning: tuning.map(row =>
      row.verified && changed.includes(row.id) ? { ...row, verified: false } : row) } });
    return '';
  } catch {
    // File replacement has already succeeded. Preserve the new report/token
    // and tell the user that the saved verification marks are now stale.
    return '。未能更新校准状态，请检查配置目录权限并复核本次变更的家具';
  }
}

function registerFurnitureIpc(ipc, { manager, settings, screen, dialog, library, preview }) {
  function list(message = '', review) {
    const primary = screen.getPrimaryDisplay().id;
    const displays = screen.getAllDisplays().map((d, index) => ({
      id: String(d.id), name: d.label || '显示器 ' + (index + 1),
      width: d.workArea.width, height: d.workArea.height, primary: d.id === primary,
    }));
    return { items: library.items(), displays, message, review };
  }

  let busy = false, session, owner;
  ipc.handle('furniture:library', async (event, action, id, layer) => {
    const win = settings();
    if (!win || win.isDestroyed() || win.webContents !== event.sender ||
        event.senderFrame !== win.webContents.mainFrame) throw new Error('请从设置中心管理家具');
    if (action === 'list') return list();
    if (action === 'status') return manager.furniture.status(manager.active);
    if (action === 'preview') {
      const pet = manager.instances.get(id);
      if (pet !== manager.active || !pet?.layer.isVisible() || !['sit', 'sleep', 'auto'].includes(layer)) {
        throw new Error('请先显示当前桌宠，再试用家具');
      }
      if (preview) return preview(pet, layer);
      pet.send('pet:behavior', layer);
      return { message: layer === 'auto' ? '已请求恢复自动作息' : '已发送试用请求，缺少对应动作时桌宠会保持原姿势' };
    }
    if (busy) throw new Error('请等待当前家具操作完成');
    busy = true;
    const previous = library.items();
    try {
      if (['confirm', 'cancel', 'retry', 'bind'].includes(action)) {
        if (!session || session.token !== id || owner !== event.senderFrame) throw new Error('导入检查已失效，请重新选择');
        if (action === 'cancel') {
          session = null;
          return list('已取消导入');
        }
        if (action === 'retry') await session.retry();
        if (action === 'bind') await session.bind(layer);
        if (action === 'confirm') {
          const { changed, imported } = await session.confirm(layer);
          const remaining = session.report();
          if (!remaining) session = null;
          return list('已导入 ' + imported + ' 张图片' +
            (remaining ? '，' + remaining.rows.length + ' 项未通过检查或写入失败' : '') +
            resetVerification(manager, changed), remaining);
        }
        return list('已重新检查', session.report());
      }
      if (action !== 'folder' && (!byId.has(id) || !['back', 'front'].includes(layer) ||
          !['import', 'remove'].includes(action))) throw new Error('无效的家具操作');
      const item = previous.find(row => row.id === id);
      if (item?.source === 'builtin') {
        if (action === 'remove') throw new Error('内置图片只读，无法移除');
        if (action === 'import' && layer === 'front') throw new Error('请先导入自定义底图，再添加配套前层');
      }
      if (action === 'remove') {
        const restore = layer === 'back' && item.hasBuiltin;
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', buttons: ['取消', restore ? '恢复内置图' : '移除'], cancelId: 0, defaultId: 0,
          message: restore ? '移除「' + item.name + '」的自定义图片并恢复内置图？' :
            '移除「' + item.name + '」' + (layer === 'front' ? '的前层？' : '的底图与前层？'),
          detail: removalDetail(manager.store?.data, id, layer, restore),
        });
        if (response !== 1 || win.isDestroyed()) return list('已取消');
        await library.remove(id, layer);
        return list((restore ? '已恢复内置图' : '已移除本地副本') + resetVerification(manager, [id]));
      }
      session = null;
      const folder = action === 'folder';
      const selected = await dialog.showOpenDialog(win, folder ? {
        title: '选择家具目录并检查图片', properties: ['openDirectory'],
      } : {
        title: '选择「' + byId.get(id).name + '」' + (layer === 'back' ? '底图' : '前层'),
        properties: ['openFile'], filters: [{ name: '家具图片', extensions: ['png', 'webp'] }],
      });
      if (selected.canceled || !selected.filePaths.length || win.isDestroyed()) return list('已取消');
      owner = event.senderFrame;
      session = await FurnitureImport.open(library, selected.filePaths[0], folder ? undefined : id, layer);
      const review = session.report();
      if (!review) session = null;
      return list(review ? '请检查并确认要导入的图片' : '所选目录的第一层没有文件', review);
    } catch (error) {
      throw new Error(errorMessage(error));
    } finally {
      busy = false;
      if (previous !== library.items()) {
        manager.furniture.refresh();
        for (const pet of manager.instances.values()) pet.send('furniture:reload');
      }
    }
  });
}

module.exports = { registerFurnitureIpc };
