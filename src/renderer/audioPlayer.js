// One player per window. A newer interaction invalidates unresolved IPC as
// well as media already playing, including slow first-time downloads.
function createAudioPlayer(api, getConfig, report = () => {}) {
  const playing = new Map();
  let clickVersion = 0;
  let alertVersion = 0;
  let context;
  let chimeGain;
  let clickBuffer;
  let lastSfxStart = -Infinity;
  let voiceTimer;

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
    stop('alert');
  }

  async function playAudioUrl(url, channel, volume) {
    stop(channel);
    const audio = new Audio(url);
    playing.set(channel, () => audio.pause());
    audio.volume = volume;
    await audio.play();
  }

  // Cache only the short, shared click. Voices and custom alerts stay streamed.
  function decodeClick(url) {
    const root = getConfig()?.arkPetsRoot;
    if (clickBuffer?.url !== url || clickBuffer.root !== root) {
      const data = fetch(url).then(response => {
        if (!response.ok) throw Error('Click unavailable');
        return response.arrayBuffer();
      }).then(bytes => context.decodeAudioData(bytes));
      clickBuffer = { url, root, data };
      data.catch(() => {
        if (clickBuffer?.data === data) clickBuffer = null;
      });
    }
    return clickBuffer.data;
  }

  async function playSfx(url, volume, current) {
    try {
      context ??= new AudioContext({ latencyHint: 'interactive' });
      const suspended = context.state !== 'running';
      const [buffer] = await Promise.all([decodeClick(url), context.resume()]);
      if (!current()) return;

      // The ~127 ms click can end before an idle output device wakes. Feed a
      // brief, inaudible signal (-100 dBFS) only on cold starts, never on loop.
      const now = performance.now();
      const cold = suspended || now - lastSfxStart >= 10000;
      const leadMs = cold ? 200 : Math.max(0, lastSfxStart - now);
      const start = context.currentTime + leadMs / 1000;
      const gain = context.createGain();
      gain.gain.value = volume;
      gain.connect(context.destination);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      const primer = leadMs ? context.createConstantSource() : null;
      if (primer) {
        primer.offset.value = 0.00001;
        primer.connect(gain);
        primer.start();
        primer.stop(start);
      }
      const stopSfx = () => {
        source.stop();
        primer?.stop();
        gain.disconnect();
      };
      // A newly opened device can leave the audio clock behind wall time.
      // Wait for actual playback before counting the rest of the voice gap.
      const ended = new Promise(resolve => {
        source.onended = () => {
          gain.disconnect();
          if (playing.get('sfx') === stopSfx) playing.delete('sfx');
          resolve(Math.max(0, 180 - buffer.duration * 1000));
        };
      });
      source.start(start);
      playing.set('sfx', stopSfx);
      lastSfxStart = now + leadMs;
      return ended;
    } catch {
      if (current()) await playAudioUrl(url, 'sfx', volume);
    }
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
    let voiceStarted = false;
    const canPlaySfx = () => version === clickVersion && !voiceStarted;
    async function play(channel) {
      try {
        const options = { operatorId, previewOverride, channel };
        const result = await api.resolveClickAudio(options);
        if (version !== clickVersion) return;
        const url = result[channel + 'Url'];
        const volume = channel === 'sfx' ? result.clickSfxVolume : result.clickVoiceVolume;
        if (volume === 0) return;
        if (url && channel === 'sfx') {
          if (canPlaySfx()) return await playSfx(url, volume, canPlaySfx);
          return;
        }
        if (url) {
          voiceStarted = true;
          await playAudioUrl(url, channel, volume);
        } else if (previewOverride?.[channel === 'sfx' ? 'clickSfxEnabled' : 'clickVoiceEnabled']) {
          report(channel === 'sfx' ? '点击音效暂不可用' : '当前干员语音暂不可用');
        }
      } catch {
        if (version === clickVersion) report('互动音频播放失败');
      }
    }
    // A stalled download or suspended device must not block voice forever.
    let voiceRequested = false;
    function requestVoice() {
      if (version !== clickVersion || voiceRequested) return;
      voiceRequested = true;
      play('voice');
    }
    voiceTimer = setTimeout(requestVoice, 1500);
    play('sfx').then((gapMs = 180) => {
      if (version !== clickVersion || voiceRequested) return;
      clearTimeout(voiceTimer);
      voiceTimer = setTimeout(requestVoice, gapMs);
    });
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
