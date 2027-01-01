const semver = require('semver');
const { HOUR, loadState, preferences, remindAt } = require('./updateState');
const { releasePage, downloadUrl, latestRelease, createUpdateDownload } = require('./updates');

function createUpdateManager(options) {
  const {
    current, installed, portable, store, fetchRelease, show, hide, changed, open, confirm,
    risks = () => [], isQuiet = async () => false, localChanges = () => '',
    now = Date.now, getUpdater, platform = process.platform, arch = process.arch,
    runtime = null, userDataDir = '', requestQuit, relaunch, onCommitError,
  } = options;
  const canIncremental = Boolean(runtime?.runtimeHash && userDataDir);
  const canAuto = installed || canIncremental;
  const target = { installed, platform, arch, appImage: !!process.env.APPIMAGE };
  const data = loadState(store.read(), {
    ...options,
    canIncremental,
    target: [installed, portable, platform, arch, target.appImage, canIncremental ? 'inc' : ''].join('/'),
  });
  const newer = () => data.release && semver.gt(data.release.version, current);
  const canSelfDownload = () => installed || (canIncremental && data.release?.incremental === true);
  const enabled = () => data.preferences.periodic || data.preferences.startup;
  const interval = () => data.preferences.intervalHours * HOUR;
  const ignored = () => newer() && data.ignoredVersion === data.release.version;
  const postponed = () => data.snoozedUntil === -1 || data.snoozedUntil > now();
  const normalPhase = () => newer() ? 'available' : data.release ? 'current' : 'idle';
  let phase = normalPhase(), error = '', progress = null, canRetryDownload = false;
  let cancelling = false, installing = false, installOnQuit = false;
  let visible = false, intro = false, stopped = false, locked = false;
  let timer, bootAt = 0, periodicAt = 0, retryAt = 0, reminderAt = 0, deferredAt = 0;
  let pending = '', afterWelcome = '', request = null, download = null, quietProbe = 0;
  const upToDate = () => ({ version: current, changes: localChanges(), size: 0, publishedAt: '' });

  function state(popup = false) {
    const showingIntro = popup && intro;
    return {
      current, installed, portable, canIncremental, preferences: { ...data.preferences },
      lastCheckedAt: data.lastCheckedAt, ignoredVersion: data.ignoredVersion,
      snoozedUntil: data.snoozedUntil,
      release: showingIntro ? upToDate() : data.release,
      phase: showingIntro ? 'updated' : phase, progress, error,
      risks: risks(), installOnQuit, canRetryDownload, cancelling, installing,
    };
  }

  function save() {
    try { store.write(data); }
    catch (e) { console.warn('更新偏好未能保存', e.message); }
  }

  function emit() {
    if (!stopped) changed(state(), visible ? state(true) : null);
  }

  function clearPending() {
    quietProbe++;
    pending = '';
    deferredAt = 0;
  }

  function present(manual, welcome = false) {
    if (stopped) return;
    clearPending();
    if (welcome) pending = afterWelcome;
    afterWelcome = '';
    intro = welcome;
    visible = true;
    show(manual);
    if (welcome) {
      data.seenVersion = current;
      save();
    }
    emit();
  }

  function close() {
    visible = false;
    intro = false;
    hide();
    emit();
    if (pending) deferredAt = now() + 1000;
    schedule();
  }

  function setReminder(timestamp) {
    data.snoozedVersion = timestamp ? data.release.version : '';
    data.snoozedUntil = timestamp;
    reminderAt = timestamp > 0 ? timestamp : 0;
  }

  // One one-shot timer, including all retries and deferred notifications.
  // Locked machines need no polling. Unlock / resume re-evaluate the deadlines.
  function schedule() {
    clearTimeout(timer);
    if (stopped || locked) return;
    const due = [bootAt, periodicAt, retryAt, reminderAt, deferredAt].filter(Boolean);
    if (!due.length) return;
    const ms = Math.min(2147483647, Math.max(1, Math.min(...due) - now()));
    timer = setTimeout(tick, ms);
    timer.unref?.();
  }

  function tick() {
    if (stopped || locked) return;
    const t = now();
    const due = time => time && time <= t;
    const boot = due(bootAt);
    if (boot) {
      bootAt = 0;
      if (semver.lt(data.seenVersion, current)) void notify('welcome');
    }
    const periodic = due(periodicAt);
    if (periodic) periodicAt = t + interval();
    const retry = due(retryAt);
    if (retry) retryAt = 0;
    const reminder = due(reminderAt);
    if (reminder) reminderAt = 0;
    if (due(deferredAt)) {
      deferredAt = 0;
      void notify(pending);
    }
    const onStart = boot && data.preferences.startup;
    if (periodic || retry || onStart) {
      const age = t - data.lastCheckedAt;
      if (onStart && !retry && !periodic && data.release && age >= 0 && age < 15 * 60000) {
        if (newer()) offer();
      } else check(false);
    } else if (reminder) offer();
    schedule();
  }

  function start() {
    const t = now();
    if (data.lastCheckedAt > t) data.lastCheckedAt = 0;
    if (data.snoozedUntil === -1) setReminder(t + 10000);
    if (data.snoozedUntil > 0) reminderAt = Math.max(t + 10000, data.snoozedUntil);
    if (data.preferences.startup || semver.lt(data.seenVersion, current)) bootAt = t + 10000;
    if (data.preferences.periodic) {
      periodicAt = Math.max(t + 10000, (data.lastCheckedAt || t) + interval());
    }
    save();
    emit();
    schedule();
  }

  async function notify(kind) {
    if (!kind || stopped) return;
    const welcome = kind === 'welcome';
    if (kind === 'offer' && (!newer() || ignored() || postponed())) return;
    if (kind === 'ready' && phase !== 'ready') return;
    if (pending === 'welcome' && !welcome) {
      afterWelcome = kind;
      return;
    }
    pending = kind;
    if (visible) return;
    const probe = ++quietProbe;
    let quiet = locked;
    if (!quiet && data.preferences.quiet) {
      try { quiet = await isQuiet(); } catch { /* Try the normal notification. */ }
    }
    if (stopped || probe !== quietProbe || visible) return;
    if (quiet || locked) {
      deferredAt = now() + 60000;
      schedule();
      return;
    }
    present(false, welcome);
  }

  function offer() {
    if (!newer() || ignored() || postponed() || stopped) return;
    if (data.snoozedUntil) {
      setReminder(0);
      save();
    }
    // A failed manifest request or a new runtime must not turn a small
    // background update into a full installer download without consent.
    if (phase === 'available' && enabled() && canSelfDownload() && (!canIncremental || data.release.incremental) &&
        data.preferences.autoDownload &&
        data.cancelledVersion !== data.release.version) {
      void beginDownload(false);
    } else if (!visible || intro) {
      void notify('offer');
    }
  }

  function check(manual) {
    if (stopped) return;
    if (request) {
      if (manual) {
        request.manual = true;
        request.background = false;
        canRetryDownload = false;
        error = '';
        phase = 'checking';
        present(true);
      }
      return request.promise;
    }
    if (phase === 'ready' || phase === 'downloading') {
      if (manual) present(true);
      return;
    }
    if (!manual && (visible && !intro || !enabled())) return;
    const job = { manual, controller: new AbortController() };
    request = job;
    if (manual) {
      canRetryDownload = false;
      error = '';
      phase = 'checking';
      present(true);
    }
    job.promise = (async () => {
      let release;
      try {
        release = await latestRelease(fetchRelease, {
          ...target,
          ...(canIncremental ? { current, runtime, userDataDir } : {}),
          signal: job.controller.signal,
        });
      } catch {
        if (stopped || request !== job) return;
        request = null;
        if (job.manual) {
          error = '暂时无法获取完整的正式版信息，请检查网络后重试。';
          canRetryDownload = false;
          phase = 'error';
          emit();
        } else if (enabled()) {
          retryAt = now() + HOUR;
          if (data.snoozedUntil > 0 && !postponed()) offer();
        }
        schedule();
        return;
      }
      if (stopped || request !== job) return;
      request = null;
      const t = now();
      data.lastCheckedAt = t;
      retryAt = 0;
      if (data.preferences.periodic) periodicAt = t + interval();
      if (data.release?.version !== release.version) {
        setReminder(0);
        data.cancelledVersion = '';
        if (data.ignoredVersion !== release.version) data.ignoredVersion = '';
      }
      // A newer local build must never display an older release's notes.
      data.release = semver.lt(release.version, current) ? upToDate() : release;
      error = '';
      canRetryDownload = false;
      phase = normalPhase();
      save();
      emit();
      if (newer()) {
        if (!job.manual) offer();
        else if (job.background && !ignored() && !postponed()) void notify('offer');
      }
      schedule();
    })();
    return job.promise;
  }

  function showInstallError() {
    installing = false;
    installOnQuit = false;
    error = '无法启动安装程序，可重新下载或前往发布页手动安装。';
    phase = 'error';
    canRetryDownload = true;
    emit();
  }

  function selectFullPackage() {
    const { incremental, fullSize, ...release } = data.release;
    data.release = { ...release, size: fullSize || 0 };
    phase = 'available';
    canRetryDownload = false;
    error = '';
  }

  async function beginDownload(manual) {
    if (!newer() || stopped || installing || phase === 'ready' || phase === 'downloading') return;
    if (request) {
      if (request.manual) return;
      request.controller.abort();
      request = null;
    }
    const version = data.release.version;
    if (!canSelfDownload()) {
      if (manual) await open(portable ? downloadUrl(version, target) : releasePage(version));
      return;
    }
    data.cancelledVersion = '';
    data.ignoredVersion = '';
    setReminder(0);
    save();
    phase = 'downloading';
    error = '';
    canRetryDownload = false;
    progress = null;
    if (manual) present(true);
    else emit();
    try {
      download ??= createUpdateDownload({
        getUpdater,
        fetchFile: fetchRelease,
        userDataDir,
        localRuntime: runtime,
        canFullInstall: installed,
        deferCommitToQuit: typeof requestQuit === 'function',
        requestQuit,
        relaunch,
        onCommitError,
        onInstallError: showInstallError,
        onProgress: next => {
          if (stopped || cancelling || phase !== 'downloading') return;
          progress = next;
          emit();
        },
      });
      const verified = await download.start(version, data.release);
      if (stopped) return;
      if (verified && !cancelling) {
        phase = 'ready';
      } else {
        phase = 'available';
        data.cancelledVersion = version;
        save();
      }
    } catch (err) {
      if (stopped) return;
      if (err?.code === 'FULL_UPDATE_REQUIRED') {
        selectFullPackage();
      } else {
        phase = 'error';
        canRetryDownload = true;
        if (err?.code === 'UPDATE_SIZE_CHANGED') {
          data.release = { ...data.release, size: err.size };
          error = '更新包大小已变化，已暂停下载。请核对新大小后重试。';
        } else {
          error = data.release.incremental ? '增量包下载或校验失败。' : '下载或校验失败，请重试或前往发布页手动下载。';
        }
      }
      data.cancelledVersion = version;
      save();
      if (!visible || intro) void notify('offer');
    } finally {
      progress = null;
      cancelling = false;
      emit();
      if (!stopped && phase === 'ready' && (!visible || intro)) void notify('ready');
      schedule();
    }
  }

  function changePreferences(patch) {
    const previous = data.preferences;
    data.preferences = preferences(patch, canAuto, previous);
    if (!data.preferences.startup && !semver.lt(data.seenVersion, current)) bootAt = 0;
    if (previous.periodic !== data.preferences.periodic ||
        previous.intervalHours !== data.preferences.intervalHours) {
      periodicAt = data.preferences.periodic ? now() + interval() : 0;
    }
    if (!enabled()) {
      retryAt = 0;
      if (afterWelcome === 'offer') afterWelcome = '';
      if (pending === 'offer') clearPending();
      if (request && !request.manual) {
        request.controller.abort();
        request = null;
      }
    }
    if (!data.preferences.quiet && pending) deferredAt = now() + 1;
    save();
    schedule();
    emit();
  }

  async function install() {
    if (phase !== 'ready' || installing || stopped) return;
    installing = true;
    emit();
    try {
      if (!await confirm(risks()) || stopped) {
        installing = false;
        emit();
        return;
      }
      download.install();
    } catch {
      showInstallError();
    }
  }

  async function action(name, value, popup = false) {
    if (stopped) return;
    if (popup && intro && !['close', 'dismiss', 'log', 'page'].includes(name)) return;
    switch (name) {
      case 'preferences': changePreferences(value); break;
      case 'show':
        if (phase === 'error' && newer() && !canRetryDownload) {
          phase = 'available';
          error = '';
        }
        present(true);
        break;
      case 'check': void check(true); break;
      case 'restore':
        data.ignoredVersion = '';
        save();
        emit();
        if (newer()) present(true);
        else void check(true);
        break;
      case 'ignore':
      case 'snooze':
        if (!newer() || phase !== 'available') break;
        if (name === 'ignore') {
          data.ignoredVersion = data.release.version;
          setReminder(0);
        } else {
          const when = remindAt(value, now());
          if (!when) break;
          data.ignoredVersion = '';
          setReminder(when);
        }
        save();
        clearPending();
        close();
        break;
      case 'close':
        if (!intro && phase === 'available' && !ignored() && !postponed()) {
          setReminder(now() + 24 * HOUR);
          save();
        }
        close();
        break;
      case 'background':
        if (phase === 'checking' && request) request.background = true;
        close();
        break;
      case 'dismiss': close(); break;
      case 'full':
        if (phase !== 'error' || !canRetryDownload || !data.release?.incremental) break;
        selectFullPackage();
        save();
        emit();
        if (installed) void beginDownload(true);
        else await beginDownload(true);
        break;
      case 'download':
        if (phase === 'available') {
          if (canSelfDownload()) void beginDownload(true);
          else await beginDownload(true);
        }
        break;
      case 'cancel':
        if (phase === 'downloading' && !cancelling) {
          cancelling = true;
          download.cancel();
          emit();
        }
        break;
      case 'retry':
        if (canRetryDownload && canSelfDownload()) void beginDownload(true);
        else void check(true);
        break;
      case 'log': await open(releasePage(state(popup).release?.version || current)); break;
      case 'page': await open(releasePage()); break;
      case 'install': await install(); break;
      case 'onQuit':
        if (phase === 'ready' && !installing) {
          download.setInstallOnQuit(!installOnQuit);
          installOnQuit = !installOnQuit;
          emit();
        }
        break;
    }
  }

  function pause(value) {
    locked = value;
    if (!locked && pending) deferredAt = now() + 1000;
    schedule();
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    request?.controller.abort();
    if (phase === 'downloading') download?.cancel();
  }

  function cancelPendingInstall() {
    if (download?.cancelPendingInstall?.()) {
      installing = false;
      emit();
      return true;
    }
    return false;
  }

  return {
    start, stop, state, action, check, pause,
    commitOnQuit: () => download?.commitOnQuit?.(),
    cancelPendingInstall,
  };
}

module.exports = { createUpdateManager };
