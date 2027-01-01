function bindSoftwareSettings(doc, api, saved) {
  const { normalizePerformance, options } = typeof module === 'undefined'
    ? PerformanceConfig : require('./performanceConfig');
  const byId = id => doc.getElementById(id);
  const modes = [...doc.querySelectorAll('input[name="performance-mode"]')];
  const switches = ['adaptive', 'boost', 'onBattery'];
  const visibility = ['cfg-hide-fullscreen', 'cfg-maximized', 'cfg-maximized-mode', 'cfg-hide-scope', 'cfg-restore-delay'];
  const gpu = { default: '系统默认', 'low-power': '优先节能', 'high-performance': '优先高性能' };
  const labels = {
    fps: n => n ? n + ' 帧/秒' : '不限帧率',
    scale: n => n + '×',
    gpu: key => gpu[key],
    anisotropy: n => n ? n + '×' : '关闭',
    monitorMs: n => n ? n / 1000 + ' 秒' : '各工具默认间隔',
  };
  const notes = {
    win32: '隐藏时卸载桌宠以节省内存，退出后只恢复原先显示的桌宠。',
    x11: '需要 xprop 和支持 EWMH 的窗口管理器。可见窗口分批检测，缺少 xwininfo 时按所有屏幕处理。',
    darwin: '按全屏空间检测，不识别普通最大化。无法确定全屏所在屏幕时，会隐藏所有屏幕上的桌宠。',
    wayland: 'Wayland 无法检测其他窗口的状态，自动隐藏已停用。可使用全局快捷键。',
    unsupported: '当前桌面不支持自动检测全屏，可使用全局快捷键。',
  };
  let current, profile, onBattery, revision = 0;

  function updateBattery() {
    byId('battery-status').textContent = onBattery && profile?.onBattery && profile.mode !== 'eco'
      ? '正在使用电池，桌宠暂用省电模式。下方保留你设置的参数。' : '';
  }
  api.onPowerChanged?.(value => {
    onBattery = value;
    updateBattery();
  });

  function render(cfg) {
    current = cfg;
    const platform = cfg.fullscreenPlatform;
    const supported = ['win32', 'x11', 'darwin'].includes(platform);
    const maximized = platform === 'win32' || platform === 'x11';
    for (const id of visibility) {
      const control = byId(id);
      if (control.type === 'checkbox') control.checked = cfg[control.name] === true;
      else control.value = String(cfg[control.name]);
    }
    byId('fullscreen-note').textContent = notes[platform] || notes.unsupported;
    byId('cfg-hide-fullscreen').disabled = !supported;
    byId('fullscreen-options').classList.toggle('hidden', !supported || !cfg.hideOnFullscreen);
    byId('maximized-row').classList.toggle('hidden', !maximized);
    byId('maximized-mode-row').classList.toggle('hidden', !maximized || !cfg.includeMaximized);
    byId('maximized-note').textContent = cfg.maximizedMode === 'foreground'
      ? '切换到普通窗口后恢复桌宠' : '切换到普通窗口后，仍检测可见的最大化窗口';

    profile = normalizePerformance(cfg.performance);
    for (const input of modes) input.checked = input.value === profile.mode;
    for (const key of Object.keys(options)) byId('perf-' + key).value = String(profile[key]);
    for (const key of switches) byId('perf-' + key).checked = profile[key];
    byId('performance-summary').textContent =
      [labels.fps(profile.fps), labels.scale(profile.scale), labels.gpu(profile.gpu)].join(' · ');
    // Power events may arrive before the initial settings response. Never
    // overwrite them with an older snapshot or reset any unsaved form fields.
    onBattery ??= cfg.onBatteryPower === true;
    updateBattery();
  }

  async function save(patch) {
    const status = byId(patch.performance ? 'performance-error' : 'visibility-error');
    status.textContent = '';
    const id = ++revision;
    try {
      const result = await api.updateConfig(patch);
      if (id !== revision) return;
      render(result);
      saved();
    } catch {
      if (id !== revision) return;
      if (current) render(current);
      status.textContent = '未能保存设置，请检查配置文件是否可写。';
    }
  }

  for (const id of visibility) {
    const control = byId(id);
    control.addEventListener('change', () => {
      const value = control.type === 'checkbox' ? control.checked
        : control.name === 'restoreDelayMs' ? Number(control.value) : control.value;
      return save({ [control.name]: value });
    });
  }
  for (const input of modes) {
    if (input.value === 'custom') input.addEventListener('click', () => { byId('performance-details').open = true; });
    input.addEventListener('change', () => save({ performance: { mode: input.value } }));
  }
  for (const [key, values] of Object.entries(options)) {
    const select = byId('perf-' + key);
    for (const value of values) {
      const option = doc.createElement('option');
      option.value = String(value);
      option.textContent = labels[key] ? labels[key](value) : value + ' 毫秒';
      select.append(option);
    }
    select.addEventListener('change', () => save({
      performance: { mode: 'custom', [key]: key === 'gpu' ? select.value : Number(select.value) },
    }));
  }
  for (const key of switches) {
    const control = byId('perf-' + key);
    control.addEventListener('change', () => save({ performance: { mode: 'custom', [key]: control.checked } }));
  }
  return render;
}

if (typeof module !== 'undefined') module.exports = { bindSoftwareSettings };
