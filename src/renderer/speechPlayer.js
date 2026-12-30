function createSpeechPlayer(api, onState = () => {}) {
  let acceptedId = null, current, disposed = false;
  function stop() {
    if (!current) return;
    const { audio, url } = current;
    current = null;
    audio.onended = audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
  const offState = api.onSpeechState(state => {
    if (disposed) return;
    if (state.state === 'queued') { stop(); acceptedId = state.id; }
    if (state.id === acceptedId && ['idle', 'error'].includes(state.state)) { stop(); acceptedId = null; }
    onState(state);
  });
  const offAudio = api.onSpeechAudio(part => {
    if (disposed || part.id !== acceptedId) return;
    stop();
    const url = URL.createObjectURL(new Blob([part.data], { type: part.mime }));
    const audio = new Audio(url);
    const entry = current = { audio, url };
    audio.volume = part.volume;
    function done(error) {
      if (current !== entry) return;
      stop();
      api.acknowledgeSpeech({ id: part.id, index: part.index, ...(error ? { error: true } : {}) }).catch(() => {});
    }
    audio.onended = () => done();
    audio.onerror = () => done(true);
    audio.play().catch(() => done(true));
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    acceptedId = null;
    stop();
    offState();
    offAudio();
    globalThis.removeEventListener?.('pagehide', dispose);
    api.stopSpeech?.().catch(() => {});
  }
  globalThis.addEventListener?.('pagehide', dispose, { once: true });
  return { stop, dispose };
}

if (typeof module !== 'undefined') module.exports = { createSpeechPlayer };
