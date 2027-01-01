// The same IPC snapshot drives the software tab and the on-demand update window.
// Keep release text out of HTML, and leave all scheduling and downloads to main.
function formatUpdateBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return Math.floor(bytes) + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
}

function updateProgress(state) {
  const { transferred = 0, total, bytesPerSecond = 0, percent } = state.progress || {};
  const size = total || state.release?.size;
  const fraction = Number.isFinite(percent) ? percent : size ? transferred * 100 / size : 0;
  const remaining = Math.ceil((size - transferred) / bytesPerSecond);
  const speed = bytesPerSecond > 0 ? formatUpdateBytes(bytesPerSecond) + '/s' : '';
  const eta = speed && remaining > 0
    ? ' · 预计剩余 ' + (remaining < 60 ? remaining + ' 秒' : Math.ceil(remaining / 60) + ' 分钟') : '';
  return {
    bytes: formatUpdateBytes(transferred) + (size ? ' / ' + formatUpdateBytes(size) : ''),
    speed: speed + eta,
    percent: Math.floor(Math.max(0, Math.min(100, fraction))),
  };
}

function updateText(state) {
  const { phase, installed, portable, release, canRetryDownload, installOnQuit } = state;
  const version = release?.version ? 'v' + release.version : '';
  const incremental = !!release?.incremental;
  const download = incremental ? '增量更新'
    : state.canIncremental ? (installed ? '下载完整包' : '下载完整包 ↗')
    : installed ? '下载更新' : portable ? '下载新版本 ↗' : '前往发布页 ↗';
  const hint = incremental
    ? '仅下载变更的增量文件，校验通过后重启即可生效。'
    : installed ? '下载并校验完成后，你可以选择安装时间。'
    : portable ? '将在浏览器中打开适合当前系统的下载链接。' : '当前为源码运行，请前往发布页查看更新。';
  switch (phase) {
    case 'available':
      return { title: '发现新版本', summary: '发现新版本 ' + version, download, hint };
    case 'downloading':
      if (state.cancelling) return { title: '正在取消下载…', hint: '取消后可以随时重新下载。' };
      return { title: '正在下载更新', summary: '正在下载 ' + version + ' · ' + updateProgress(state).percent + '%',
        hint: '下载完成后会自动校验更新包。关闭此窗口可继续在后台下载。' };
    case 'ready':
      if (state.installing) return { title: '正在准备安装…', hint: '请稍候，桌宠即将重新启动。' };
      return { title: '更新已准备就绪', summary: version + (installOnQuit ? ' 将在退出时安装' : ' 已准备就绪'),
        hint: '更新包已通过校验。重启会中断正在进行的任务，请先保存内容。' };
    case 'checking':
      return { title: '正在检查更新…', hint: '正在获取最新正式版信息。' };
    case 'error':
      if (incremental && canRetryDownload) {
        const size = release.fullSize ? '（' + formatUpdateBytes(release.fullSize) + '）' : '';
        return { title: '更新未完成', hint: '可重试增量更新，或改用完整包' + size +
          (installed ? '。完整包也会在安装前校验。' : '。完整包将在浏览器中下载。') };
      }
      return { title: canRetryDownload ? '更新未完成' : '暂时无法检查更新',
        hint: '请稍后重试，或前往 GitHub 发布页手动下载。' };
    case 'updated':
      return { title: '更新完成', hint: 'ArkMates 已更新至 v' + state.current + '。' };
    case 'current':
      return { title: '当前已是最新版本', hint: '你正在使用 ArkMates v' + state.current + '。' };
    default:
      return { title: '版本信息', hint: '可在软件设置中检查更新。' };
  }
}

function bindUpdateUI(root, api = window.arkPet) {
  const dialog = root.id === 'update-dialog';
  const byId = id => root.querySelector('#update-' + id);
  const action = name => root.querySelector('[data-update="' + name + '"]');
  const visible = (node, show) => node.classList.toggle('hidden', !show);
  const feedback = root.querySelector('.update-feedback');
  const fields = [...root.querySelectorAll('[data-preference]')];
  let unsubscribe, state;
  let revision = 0;

  function renderPanel(text) {
    const { release, phase, lastCheckedAt, ignoredVersion, snoozedUntil, installed, canIncremental } = state;
    const canAuto = installed || !!canIncremental;
    const downloading = phase === 'downloading';
    const ready = phase === 'ready';
    byId('version').textContent = 'v' + state.current;
    byId('status').textContent = phase === 'idle' ? '' : state.error || text.summary || text.title;
    const checked = lastCheckedAt ? '上次检查  ' + new Date(lastCheckedAt).toLocaleString() : '尚未检查';
    const remind = snoozedUntil === -1 ? '下次启动时提醒'
      : snoozedUntil > Date.now() ? new Date(snoozedUntil).toLocaleString() + ' 再提醒' : '';
    byId('checked').textContent = [checked, remind].filter(Boolean).join(' · ');
    visible(byId('ignored'), ignoredVersion);
    byId('ignored-label').textContent = ignoredVersion ? '已忽略 v' + ignoredVersion : '';
    visible(action('show'), downloading || ready || phase === 'available' ||
      (phase === 'error' && release?.version && release.version !== state.current));
    action('show').textContent = downloading ? '下载进度' : ready ? '安装选项' : '查看更新';
    action('show').disabled = !!state.installing;
    action('check').disabled = phase === 'checking' || downloading || ready;
    action('check').textContent = phase === 'checking' ? '检查中…' : phase === 'error' ? '重新检查' : '检查更新';
    visible(byId('auto'), canAuto);
    for (const field of fields) {
      const key = field.dataset.preference;
      if (key === 'intervalHours') {
        field.value = String(state.preferences[key]);
        field.disabled = pending.has('preferences') || !state.preferences.periodic;
      } else {
        field.checked = !!state.preferences[key];
        field.disabled = pending.has('preferences') || (key === 'autoDownload' && !canAuto);
      }
    }
  }

  function renderProgress() {
    const { bytes, percent, speed } = updateProgress(state);
    byId('bytes').textContent = bytes;
    byId('percent').textContent = percent + '%';
    byId('speed').textContent = speed;
    root.querySelector('progress').value = percent;
  }

  function renderDialog(text) {
    const { release, phase, current, risks = [], installed, canIncremental, error, installOnQuit } = state;
    const offer = phase === 'available';
    const downloading = phase === 'downloading';
    const ready = phase === 'ready' && (installed || !!canIncremental || !!release?.incremental);
    const failedDownload = phase === 'error' && state.canRetryDownload;
    const showRelease = offer || downloading || ready || failedDownload;
    const notes = offer || phase === 'current' || phase === 'updated';
    const version = showRelease ? release?.version : current;
    byId('version').textContent = 'v' + (version || current);
    byId('status').textContent = text.title;
    const meta = [];
    if (showRelease) meta.push('当前版本 v' + current);
    const sameRelease = release && release.version === version;
    if (sameRelease && release.publishedAt && Number.isFinite(Date.parse(release.publishedAt))) {
      meta.push(new Date(release.publishedAt).toLocaleDateString() + ' 发布');
    }
    if (showRelease && release?.size) {
      meta.push((release.incremental ? '增量包 ' : '完整包 ') + formatUpdateBytes(release.size));
    }
    byId('meta').textContent = meta.join(' · ');
    byId('hint').textContent = text.hint;
    visible(byId('notes'), notes);
    byId('changes').textContent = (sameRelease && release.changes) || '请前往发布页查看完整更新日志。';
    visible(byId('download'), downloading);
    if (downloading) renderProgress();
    visible(byId('error'), phase === 'error');
    byId('error').textContent = error || '';
    visible(byId('risks'), ready && risks.length);
    byId('risks').textContent = '正在进行的任务 · ' + risks.join('、');
    visible(byId('on-quit'), ready && !state.installing);
    byId('on-quit').querySelector('input').checked = !!installOnQuit;
    visible(byId('snooze'), offer);
    visible(action('ignore'), offer);
    visible(action('download'), offer);
    if (offer) action('download').textContent = text.download;
    visible(action('background'), downloading || (ready && !state.installing) || phase === 'checking');
    action('background').textContent = downloading ? '后台下载' : ready ? '稍后安装' : '后台检查';
    visible(action('install'), ready && !state.installing);
    visible(action('cancel'), downloading);
    action('cancel').disabled = !!state.cancelling;
    visible(action('retry'), phase === 'error');
    action('retry').textContent = state.canRetryDownload ? '重新下载' : '重新检查';
    visible(action('page'), phase === 'error');
    visible(action('full'), failedDownload && release?.incremental);
    action('full').textContent = installed ? '改用完整包' : '改用完整包 ↗';
    visible(action('dismiss'), ['idle', 'current', 'updated'].includes(phase));
    action('dismiss').textContent = phase === 'updated' ? '开始使用' : '知道了';
    action('close').title = offer ? '关闭，24 小时后再提醒' : downloading ? '关闭并在后台下载' : '关闭';
  }

  function render(next) {
    revision++;
    const progressOnly = next.phase === 'downloading' && state?.phase === 'downloading' &&
      next.release?.version === state.release?.version && next.cancelling === state.cancelling;
    state = next;
    if (progressOnly && dialog) return renderProgress();
    root.dataset.phase = state.phase;
    if (dialog) renderDialog(updateText(state));
    else renderPanel(updateText(state));
  }

  const pending = new Set();
  async function send(name, value) {
    if (pending.has(name)) return;
    pending.add(name);
    if (name === 'preferences') fields.forEach(field => { field.disabled = true; });
    feedback.textContent = '';
    const before = revision;
    try {
      const result = await (name ? api.updateAction(name, value) : api.getUpdateState());
      // A pushed status can overtake an older request, especially on cancel.
      if (result && revision === before) render(result);
    } catch {
      feedback.textContent = '无法完成操作，请稍后重试。';
      if (state) render(state);
      else if (!dialog) action('check').disabled = false;
    } finally {
      pending.delete(name);
      if (name === 'preferences' && state) renderPanel(updateText(state));
    }
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-update]');
    if (button && !button.disabled && !button.classList.contains('hidden')) send(button.dataset.update);
  });
  root.addEventListener('change', event => {
    const field = event.target;
    if (field.dataset.preference) {
      const value = field.type === 'checkbox' ? field.checked : Number(field.value);
      send('preferences', { [field.dataset.preference]: value });
    } else if (field.id === 'update-snooze' && field.value) {
      send('snooze', field.value);
      field.value = '';
    } else if (field.closest('#update-on-quit')) {
      send('onQuit');
    }
  });
  if (dialog) {
    root.ownerDocument.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.repeat && !event.defaultPrevented) send('close');
    });
  }
  return active => {
    if (active && !unsubscribe) {
      unsubscribe = api.onUpdateState(render);
      send();
    } else if (!active && unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  };
}

if (typeof module !== 'undefined') module.exports = { bindUpdateUI, updateProgress, updateText };
if (typeof document !== 'undefined' && document.body.id === 'update-dialog') bindUpdateUI(document.body)(true);
