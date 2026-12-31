const { byId } = require('./furnitureLibrary');

function registerFurnitureIpc(ipc, { manager, settings, screen, dialog, library }) {
  function list(message = '') {
    const primary = screen.getPrimaryDisplay().id;
    const displays = screen.getAllDisplays().map((d, index) => ({
      id: String(d.id), name: d.label || '显示器 ' + (index + 1),
      width: d.workArea.width, height: d.workArea.height, primary: d.id === primary,
    }));
    return { items: library.items(), displays, message };
  }

  let busy = false;
  ipc.handle('furniture:library', async (event, action, id, layer) => {
    const win = settings();
    if (!win || win.isDestroyed() || win.webContents !== event.sender ||
        event.senderFrame !== win.webContents.mainFrame) throw new Error('请从设置中心管理家具');
    if (action === 'list') return list();
    if (action === 'preview') {
      const pet = manager.instances.get(id);
      if (pet !== manager.active || !pet?.layer.isVisible() || !['sit', 'sleep', 'auto'].includes(layer)) {
        throw new Error('请先显示当前桌宠，再试用家具');
      }
      pet.send('pet:behavior', layer);
      return { message: layer === 'auto' ? '已请求恢复自动作息' : '已发送试用请求，缺少对应动作时桌宠会保持原姿势' };
    }
    if (busy) throw new Error('请等待当前家具操作完成');
    if (action !== 'folder' && (!byId.has(id) || !['back', 'front'].includes(layer) ||
        !['import', 'remove'].includes(action))) throw new Error('无效的家具操作');
    busy = true;
    const previous = library.items();
    try {
      if (action === 'remove') {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', buttons: ['取消', '移除'], cancelId: 0, defaultId: 0,
          message: '移除「' + byId.get(id).name + '」' + (layer === 'front' ? '的前层？' : '的底图与前层？'),
          detail: '仅移除家具库内的副本，原文件和校准记录将保留。',
        });
        if (response !== 1) return list('已取消');
        await library.remove(id, layer);
        return list('已移除本地副本');
      }
      const folder = action === 'folder';
      const selected = await dialog.showOpenDialog(win, folder ? {
        title: '导入家具目录（同名图片将更新本地副本）', properties: ['openDirectory'],
      } : {
        title: '选择「' + byId.get(id).name + '」' + (layer === 'back' ? '底图' : '前层'),
        properties: ['openFile'], filters: [{ name: '家具图片', extensions: ['png', 'webp'] }],
      });
      if (selected.canceled || !selected.filePaths.length) return list('已取消');
      if (folder) return list(await library.folder(selected.filePaths[0]));
      await library.put(id, layer, selected.filePaths[0]);
      return list('已导入「' + byId.get(id).name + '」' + (layer === 'back' ? '底图' : '前层'));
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
