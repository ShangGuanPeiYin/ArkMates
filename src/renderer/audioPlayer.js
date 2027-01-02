// One player per actor or settings preview. A newer interaction invalidates unresolved IPC as
// well as media already playing, including slow first-time downloads.
function createAudioPlayer(api, getConfig, report = () => {}) {
  const playing = new Map();
  let clickVersion = 0;
  let alertVersion = 0;
  let dailyVersion;
  let focusVersion;
  let focusVoiceDelay;
  let context;
  let chimeGain;
  let clickBuffer;
  let lastSfxStart = -Infinity;
  let voiceTimer;
  // Chromium can populate the local voice list asynchronously on first use.
  globalThis.speechSynthesis?.getVoices();

  function wake() { lastSfxStart = -Infinity; }
  const unsubscribeWake = api.onAudioWake?.(wake);
  globalThis.navigator?.mediaDevices?.addEventListener('devicechange', wake);

  async function bounded(task, ms) {
    let timer;
    try {
      return await Promise.race([task, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Audio timed out')), ms);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  function alertVolume() {
    const value = getConfig()?.soundVolume;
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.65;
  }

  function stop(channel) {
    playing.get(channel)?.();
    playing.delete(channel);
    if (channel === 'alert') {
      chimeGain?.disconnect();
      chimeGain = null;
    }
  }

  function cancelClick() {
    clickVersion++;
    clearTimeout(voiceTimer);
    stop('voice');
    stop('sfx');
  }

  function cancelAlert() {
    alertVersion++;
    clearTimeout(focusVoiceDelay);
    stop('alert');
  }

  function cancelFocus() {
    clearTimeout(focusVoiceDelay);
    if (focusVersion === alertVersion) cancelAlert();
  }

  async function focusCue({ sfx, voice, fallbackVoices, preview = false, onVoiceResolved } = {}) {
    cancelAlert();
    const version = alertVersion;
    focusVersion = version;
    const cfg = getConfig();
    if (!cfg || (!preview && !cfg.soundEnabled) || !alertVolume()) return;
    const vol = alertVolume();
    try {
      const [sfxRes, voiceRes] = await Promise.all([
        sfx ? bounded(api.resolveAlertAudio({ operatorId: cfg.operatorId, soundOverride: sfx }), 3500).catch(() => null) : null,
        voice ? bounded(api.resolveAlertAudio({
          operatorId: cfg.operatorId,
          soundOverride: voice.startsWith('operator_') ? voice : 'operator_' + voice,
          fallbackVoices,
          includeLine: true,
        }), 4500).catch(() => null) : null,
      ]);
      if (version !== alertVersion) return;
      const hasSfx = sfxRes?.kind === 'url';
      const hasVoice = voiceRes?.kind === 'url';
      if (hasVoice && typeof onVoiceResolved === 'function' && voiceRes.line) {
        onVoiceResolved(voiceRes.line);
      }
      if (hasSfx) {
        await playAudioUrl(sfxRes.url, 'sfx', vol).catch(() => {});
      }
      if (version !== alertVersion) return;
      if (hasVoice) {
        if (hasSfx) {
          await new Promise(resolve => { focusVoiceDelay = setTimeout(resolve, 360); });
          if (version !== alertVersion) return;
        }
        await playAudioUrl(voiceRes.url, 'alert', vol);
        return;
      }
      if (hasSfx) return;
    } catch {
      if (version !== alertVersion) return;
    }
    await playChime().catch(() => {});
  }

  async function playAudioUrl(url, channel, volume) {
    stop(channel);
    const audio = new Audio(url);
    const release = () => {
      if (playing.get(channel) !== release) return;
      playing.delete(channel);
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute?.('src');
      audio.load?.();
    };
    audio.onended = audio.onerror = release;
    playing.set(channel, release);
    audio.volume = volume;
    try {
      await audio.play();
    } catch (error) {
      release();
      throw error;
    }
  }

  // Cache only the short, shared click. Voices and custom alerts stay streamed.
  function decodeClick(ctx, url) {
    const root = getConfig()?.arkPetsRoot;
    if (clickBuffer?.url !== url || clickBuffer.root !== root) {
      const data = fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(2000) })
        .then(response => {
          if (!response.ok) throw Error('Click unavailable');
          return response.arrayBuffer();
        }).then(bytes => ctx.decodeAudioData(bytes));
      clickBuffer = { url, root, data };
    }
    return clickBuffer.data;
  }

  // A local synthesized click with its own warm-up. Independent of Web Audio,
  // network access and the game asset cache. Wait for ended, not play().
  async function backupClick(volume) {
    const audio = new Audio('./click-fallback.wav');
    audio.volume = volume;
    let finish;
    const ended = new Promise((resolve, reject) => {
      finish = resolve;
      audio.onended = resolve;
      audio.onerror = () => reject(Error('Fallback click unavailable'));
    });
    const cancel = () => { audio.pause(); finish(); };
    playing.set('sfx', cancel);
    try {
      await bounded(Promise.all([audio.play(), ended]), 3000);
    } finally {
      if (playing.get('sfx') === cancel) {
        cancel();
        playing.delete('sfx');
      }
    }
    return 50;
  }

  async function playSfx(options, result, current) {
    const { sfxUrl, clickSfxVolume: volume } = result;
    if (!context || context.state === 'closed') {
      context = new AudioContext({ latencyHint: 'interactive' });
      wake();
    }
    const ctx = context;
    if (ctx.state !== 'running') wake();
    // Decoding and output startup can both stall. Neither can start a late
    // source once the corresponding wait has expired.
    const decoded = decodeClick(ctx, sfxUrl);
    const [buffer] = await Promise.all([
      bounded(decoded, 2500).catch(error => {
        if (clickBuffer?.data === decoded) {
          clickBuffer = null;
          if (current()) void Promise.resolve(api.resolveClickAudio({ ...options, repairClick: true })).catch(() => {});
        }
        throw error;
      }),
      bounded(ctx.resume(), 2500),
    ]);
    if (!current()) return;
    const now = performance.now();
    const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const leadMs = now - lastSfxStart >= 5000
      ? Math.min(900, Math.max(360, latency * 2000 + 100))
      : Math.max(0, lastSfxStart - now);
    const start = ctx.currentTime + leadMs / 1000;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    gain.connect(ctx.destination);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    // Keep output active only during this short pre-roll.
    const primer = leadMs ? ctx.createConstantSource() : null;
    if (primer) {
      primer.offset.value = 0.00001;
      primer.connect(gain);
      primer.start();
      primer.stop(start);
    }
    const ended = new Promise(resolve => { source.onended = resolve; });
    const cancel = () => {
      gain.disconnect();
      source.stop();
      primer?.stop();
    };
    source.start(start);
    playing.set('sfx', cancel);
    lastSfxStart = now + leadMs;
    try {
      await bounded(ended, leadMs + buffer.duration * 1000 + 2500);
    } finally {
      if (playing.get('sfx') === cancel) {
        cancel();
        playing.delete('sfx');
      }
    }
    return Math.max(0, 180 - buffer.duration * 1000);
  }

  async function playChime() {
    if (!alertVolume()) return;
    context ??= new AudioContext();
    const output = context.createGain();
    chimeGain = output;
    output.gain.value = alertVolume() * 0.25;
    output.connect(context.destination);
    [659.25, 880].forEach((freq, index) => {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.frequency.value = freq;
      const start = context.currentTime + index * 0.12;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(1, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.36);
      osc.connect(gain);
      gain.connect(output);
      osc.start(start);
      osc.stop(start + 0.38);
    });
    await context.resume();
  }

  async function click(previewOverride) {
    cancelClick();
    const version = clickVersion;
    const current = () => version === clickVersion;
    const operatorId = getConfig()?.operatorId;
    if (!operatorId) return;
    const options = { operatorId, previewOverride, channel: 'sfx' };
    let gap = 180;
    try {
      const result = await bounded(api.resolveClickAudio(options), 4000);
      if (!current()) return;
      if (result.clickSfxVolume > 0 && (result.sfxUrl || result.fallbackClick)) {
        if (result.sfxUrl) {
          try {
            gap = await playSfx(options, result, current);
          } catch {
            if (!current()) return;
            wake();
            if (context && !chimeGain) {
              context.close?.().catch(() => {});
              context = null;
            }
            gap = await backupClick(result.clickSfxVolume);
          }
        } else {
          gap = await backupClick(result.clickSfxVolume);
        }
      } else if (previewOverride?.clickSfxEnabled && result.clickSfxVolume > 0) {
        report('点击音效暂不可用');
      }
    } catch {
      if (current()) report('点击音效播放失败');
    }
    if (!current()) return;
    voiceTimer = setTimeout(async () => {
      if (!current()) return;
      try {
        const result = await api.resolveClickAudio({ ...options, channel: 'voice' });
        if (!current() || result.clickVoiceVolume === 0) return;
        if (result.voiceUrl) await playAudioUrl(result.voiceUrl, 'voice', result.clickVoiceVolume);
        else if (previewOverride?.clickVoiceEnabled) report('当前干员语音暂不可用');
      } catch {
        if (current()) report('互动语音播放失败');
      }
    }, gap);
  }

  function speakApproval(text, toolId, cfg, version) {
    const { defaultSound, perTool } = cfg.audio.alerts;
    const sound = perTool[toolId]?.sound || 'inherit';
    if ((sound === 'inherit' ? defaultSound : sound) === 'none') return false;
    const synth = globalThis.speechSynthesis;
    const voice = synth?.getVoices().find(v => v.localService && /^zh[-_](CN|Hans)/i.test(v.lang));
    if (!voice) return false;
    const line = new SpeechSynthesisUtterance(text);
    line.voice = voice;
    line.lang = voice.lang;
    line.volume = alertVolume();
    const release = () => {
      line.onend = line.onerror = null;
      synth.cancel();
    };
    line.onend = () => {
      if (playing.get('alert') === release) playing.delete('alert');
    };
    line.onerror = () => {
      line.onend();
      if (version === alertVersion) alert(toolId);
    };
    playing.set('alert', release);
    synth.speak(line);
    return true;
  }

  function cancelDaily() {
    if (dailyVersion === alertVersion) cancelAlert();
  }

  function dailyReminder({ mode, sound }) {
    if (!sound || (mode !== 'prompt' && mode !== 'test')) return;
    // The test bubble uses the same mute rules as a scheduled reminder.
    return alert(undefined, false, '', 'operator_cn034');
  }

  async function alert(toolId, preview = false, speech = '', soundOverride) {
    cancelAlert();
    const version = alertVersion;
    const cfg = getConfig();
    if (!cfg || (!preview && !cfg.soundEnabled) || !alertVolume()) return;
    if (speech && cfg.approvalSpeech !== false) {
      try {
        if (speakApproval(speech, toolId, cfg, version)) return;
      } catch { stop('alert'); }
    }
    try {
      const options = { operatorId: cfg.operatorId, toolId };
      if (soundOverride) {
        dailyVersion = version;
        options.soundOverride = soundOverride;
      }
      const request = api.resolveAlertAudio(options);
      const result = await (soundOverride ? bounded(request, 3000) : request);
      if (version !== alertVersion || result.kind === 'none') return;
      if (result.kind === 'url') {
        await playAudioUrl(result.url, 'alert', alertVolume());
        return;
      }
      if (preview && cfg.audio.alerts.defaultSound !== 'default') report('通知音不可用，已改用合成音');
    } catch {
      if (version !== alertVersion) return;
      report('通知音播放失败，已改用合成音');
    }
    await playChime().catch(() => report('无法播放合成音'));
  }

  function dispose() {
    cancelAlert();
    cancelClick();
    clearTimeout(focusVoiceDelay);
    globalThis.navigator?.mediaDevices?.removeEventListener('devicechange', wake);
    if (typeof unsubscribeWake === 'function') unsubscribeWake();
    clickBuffer = null;
    context?.close?.().catch(() => {});
  }
  return { click, alert, dailyReminder, cancelDaily, focusCue, cancelFocus, cancelClick, cancelAlert, dispose };
}

if (typeof module !== 'undefined') module.exports = { createAudioPlayer };
