// One player per window. A newer interaction invalidates unresolved IPC as
// well as media already playing, including slow first-time downloads.
function createAudioPlayer(api, getConfig, report = () => {}) {
  const playing = new Map();
  let clickVersion = 0;
  let alertVersion = 0;
  let context;
  let chimeGain;

  function alertVolume() {
    const value = getConfig()?.soundVolume;
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.65;
  }

  function stop(channel) {
    playing.get(channel)?.pause();
    playing.delete(channel);
    if (channel === 'alert') {
      chimeGain?.disconnect();
      chimeGain = null;
    }
  }

  function cancelClick() {
    clickVersion++;
    stop('voice');
    stop('sfx');
  }

  function cancelAlert() {
    alertVersion++;
    stop('alert');
  }

  async function playAudioUrl(url, channel, volume) {
    stop(channel);
    const audio = new Audio(url);
    playing.set(channel, audio);
    audio.volume = volume;
    await audio.play();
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

  function click(previewOverride) {
    cancelClick();
    const version = clickVersion;
    const operatorId = getConfig()?.operatorId;
    if (!operatorId) return;
    async function play(channel) {
      try {
        const options = { operatorId, previewOverride, channel };
        const result = await api.resolveClickAudio(options);
        if (version !== clickVersion) return;
        const url = result[channel + 'Url'];
        const volume = channel === 'sfx' ? result.clickSfxVolume : result.clickVoiceVolume;
        if (volume === 0) return;
        if (url) await playAudioUrl(url, channel, volume);
        else if (previewOverride?.[channel === 'sfx' ? 'clickSfxEnabled' : 'clickVoiceEnabled']) {
          report(channel === 'sfx' ? '点击音效暂不可用' : '当前干员语音暂不可用');
        }
      } catch {
        if (version === clickVersion) report('互动音频播放失败');
      }
    }
    play('sfx');
    setTimeout(() => {
      if (version === clickVersion) play('voice');
    }, 180);
  }

  async function alert(toolId, preview = false) {
    cancelAlert();
    const version = alertVersion;
    const cfg = getConfig();
    if (!cfg || (!preview && !cfg.soundEnabled) || !alertVolume()) return;
    try {
      const result = await api.resolveAlertAudio({ operatorId: cfg.operatorId, toolId });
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

  return { click, alert, cancelClick, cancelAlert };
}

if (typeof module !== 'undefined') module.exports = { createAudioPlayer };
