const test = require('node:test');
const assert = require('node:assert/strict');
const { createSpeechPlayer } = require('../src/renderer/speechPlayer');

function fixture(t) {
  const audios = [], blobs = [], revoked = [], acknowledgements = [], states = [];
  const listeners = new Map();
  const subscriptions = new Map();
  let stateOff = 0, audioOff = 0, stopped = 0;
  const saved = new Map(['Audio', 'addEventListener', 'removeEventListener'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  class FakeAudio {
    constructor(url) {
      this.url = url;
      this.paused = 0;
      this.loaded = 0;
      this.removed = [];
      this.played = new Promise((resolve, reject) => { this.resolvePlay = resolve; this.rejectPlay = reject; });
      audios.push(this);
    }
    play() { return this.played; }
    pause() { this.paused++; }
    removeAttribute(key) { this.removed.push(key); }
    load() { this.loaded++; }
  }
  globalThis.Audio = FakeAudio;
  globalThis.addEventListener = (event, listener) => listeners.set(event, listener);
  globalThis.removeEventListener = (event, listener) => {
    if (listeners.get(event) === listener) listeners.delete(event);
  };
  t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:speech-' + blobs.length; });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  const api = {
    onSpeechState(fn) { subscriptions.set('state', fn); return () => { stateOff++; subscriptions.delete('state'); }; },
    onSpeechAudio(fn) { subscriptions.set('audio', fn); return () => { audioOff++; subscriptions.delete('audio'); }; },
    async acknowledgeSpeech(value) { acknowledgements.push(value); },
    async stopSpeech() { stopped++; },
  };
  const player = createSpeechPlayer(api, state => states.push(state));
  t.after(() => {
    player.dispose();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const state = (id, state, error) => subscriptions.get('state')?.({ id, state, error });
  const audio = (id, index = 0, volume = 0.4) => subscriptions.get('audio')?.({
    id, index, volume, mime: 'audio/wav', data: Uint8Array.of(1, 2, 3),
  });
  return { player, state, audio, audios, blobs, revoked, acknowledgements, states, listeners,
    counts: () => ({ stateOff, audioOff, stopped }) };
}

test('plays binary speech at the requested volume and acknowledges each completed part in order', async t => {
  const f = fixture(t);
  f.state('read', 'queued');
  f.state('read', 'synthesizing');
  f.audio('read', 0, 0.7);
  const first = f.audios[0];
  assert.equal(first.volume, 0.7);
  assert.equal(f.blobs[0].type, 'audio/wav');
  assert.deepEqual(new Uint8Array(await f.blobs[0].arrayBuffer()), Uint8Array.of(1, 2, 3));
  first.resolvePlay();
  first.onended();
  assert.deepEqual(f.acknowledgements, [{ id: 'read', index: 0 }]);
  assert.equal(first.paused, 1);
  assert.equal(first.loaded, 1);
  assert.deepEqual(first.removed, ['src']);
  f.state('read', 'synthesizing');
  f.audio('read', 1);
  f.audios[1].onended();
  f.state('read', 'idle');
  assert.deepEqual(f.acknowledgements, [{ id: 'read', index: 0 }, { id: 'read', index: 1 }]);
  assert.deepEqual(f.revoked, ['blob:speech-1', 'blob:speech-2']);
  assert.equal(f.audios[1].onended, null);
});

test('replacement stops old audio and ignores stale parts, callbacks and late play rejections', async t => {
  const f = fixture(t);
  f.state('old', 'queued');
  f.audio('old');
  const first = f.audios[0];
  const oldEnded = first.onended;
  f.state('new', 'queued');
  assert.equal(first.paused, 1);
  f.audio('old', 1);
  assert.equal(f.audios.length, 1);
  f.audio('new');
  first.rejectPlay(new Error('old playback stopped'));
  oldEnded();
  await Promise.resolve();
  assert.deepEqual(f.acknowledgements, []);
  assert.equal(f.audios[1].paused, 0);
  f.state('old', 'idle');
  assert.equal(f.audios[1].paused, 0);
  f.audios[1].onended();
  assert.deepEqual(f.acknowledgements, [{ id: 'new', index: 0 }]);
  assert.deepEqual(f.revoked, ['blob:speech-1', 'blob:speech-2']);
});

test('stop state immediately releases audio and prevents delayed audio from restarting', async t => {
  const f = fixture(t);
  f.state('read', 'queued');
  f.audio('read');
  f.state('read', 'idle');
  f.audio('read', 1);
  f.audios[0].rejectPlay(new Error('cancelled'));
  await Promise.resolve();
  assert.equal(f.audios.length, 1);
  assert.equal(f.audios[0].paused, 1);
  assert.deepEqual(f.revoked, ['blob:speech-1']);
  assert.deepEqual(f.acknowledgements, []);
});

for (const mode of ['device', 'play']) {
  test(mode + ' errors acknowledge failure once and release the media URL', async t => {
    const f = fixture(t);
    f.state(mode, 'queued');
    f.audio(mode);
    const audio = f.audios[0];
    const failed = audio.onerror;
    if (mode === 'device') failed();
    audio.rejectPlay(new Error('output unavailable'));
    await Promise.resolve();
    failed();
    assert.deepEqual(f.acknowledgements, [{ id: mode, index: 0, error: true }]);
    assert.deepEqual(f.revoked, ['blob:speech-1']);
    assert.equal(audio.onended, null);
    assert.equal(audio.onerror, null);
  });
}

test('unsolicited audio is ignored and an error state releases current playback', t => {
  const f = fixture(t);
  f.audio('unknown');
  assert.equal(f.audios.length, 0);
  f.state('read', 'queued');
  f.audio('read');
  f.state('read', 'error', '合成失败');
  f.audio('read', 1);
  assert.equal(f.audios.length, 1);
  assert.equal(f.audios[0].paused, 1);
  assert.deepEqual(f.revoked, ['blob:speech-1']);
  assert.deepEqual(f.acknowledgements, []);
  assert.equal(f.states.at(-1).error, '合成失败');
});

test('pagehide cancels the owner and disposes media and subscriptions exactly once', t => {
  const f = fixture(t);
  f.state('read', 'queued');
  f.audio('read');
  const pagehide = f.listeners.get('pagehide');
  pagehide();
  f.player.dispose();
  pagehide();
  f.audio('read', 1);
  f.state('new', 'queued');
  assert.equal(f.audios.length, 1);
  assert.equal(f.listeners.has('pagehide'), false);
  assert.deepEqual(f.counts(), { stateOff: 1, audioOff: 1, stopped: 1 });
  assert.deepEqual(f.revoked, ['blob:speech-1']);
  assert.deepEqual(f.acknowledgements, []);
});
