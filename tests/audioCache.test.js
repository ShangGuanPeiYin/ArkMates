const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {
  AudioCache, audioRoot, cachePath, customAudioPath, resolveClickSettings, resolveAlertSettings,
} = require('../src/main/audioCache');
const { ConfigStore, DEFAULT_CONFIG } = require('../src/main/configStore');
const { createAudioPlayer } = require('../src/renderer/audioPlayer');

const click = 'construction/c_ui/c_ui_charclick.mp3';
const operatorId = '128_plosis';
const audio = DEFAULT_CONFIG.audio;
const mp3 = () => new Response(Buffer.from('ID3 audio'));
const missing = () => new Response(null, { status: 404 });

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-audio-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('audio roots follow configured assets and fall back to userData', () => {
  assert.equal(audioRoot('assets', 'data'), path.join('assets', 'arkmates-audio'));
  assert.equal(audioRoot('', 'data'), path.join('data', 'arkmates-audio'));
});

test('primary download is shared, committed atomically and reusable offline', async t => {
  const root = fixture(t);
  const calls = [];
  const cache = new AudioCache(root, async url => { calls.push(url); return mp3(); });
  const results = await Promise.all([cache.get(click), cache.get(click)]);
  assert.deepEqual(results, Array(2).fill('arkpet://audio/cache/' + click));
  assert.equal(await new AudioCache(root, () => assert.fail()).get(click), results[0]);
  assert.deepEqual(calls, ['https://torappu.prts.wiki/assets/audio/' + click]);
  assert.deepEqual(fs.readdirSync(path.dirname(cachePath(root, click))), ['c_ui_charclick.mp3']);
  assert.equal(fs.readFileSync(cachePath(root, click), 'utf8'), 'ID3 audio');
});

test('invalid content and network errors use the backup without poisoning cache', async t => {
  const calls = [];
  const cache = new AudioCache(fixture(t), async url => {
    calls.push(url);
    if (calls.length === 1) return new Response('<html>oops</html>');
    if (calls.length <= 3) throw Error('offline');
    return mp3();
  });
  assert.equal(await cache.get(click), null);
  assert.ok(await cache.get(click));
  assert.equal(calls[3], 'https://raw.githubusercontent.com/ArknightsAssets/ArknightsAssets2/voice/assets/dyn/audio/sound_beta_2/' + click);
});

test('only two Chinese 404s trigger Japanese fallback, remembered for subsequent taps', async t => {
  const calls = [];
  const cache = new AudioCache(fixture(t), async url => {
    calls.push(url);
    return url.includes('voice_cn/') ? missing() : mp3();
  });
  const options = { operatorId, channel: 'voice' };
  const result = await cache.click(audio, options);
  assert.deepEqual(result, {
    sfxUrl: null, voiceUrl: 'arkpet://audio/cache/voice/char_128_plosis/cn_034.mp3',
    clickSfxVolume: 0.65, clickVoiceVolume: 0.65,
  });
  assert.deepEqual(await cache.click(audio, options), result);
  assert.equal(calls.length, 3);
  assert.ok(calls.slice(0, 2).every(url => url.endsWith('voice_cn/char_128_plosis/cn_034.mp3')));
  const offline = new AudioCache(fixture(t), async url => url.includes('prts') ? missing() : new Response(null, { status: 500 }));
  assert.equal((await offline.click(audio, options)).voiceUrl, null);
  assert.deepEqual(await offline.alert(audio, { operatorId, soundOverride: 'operator_cn036' }), { kind: 'chime' });
});

test('legacy sound settings, partial overrides, skin/alternate inheritance and reset survive persistence', t => {
  const file = path.join(fixture(t), 'config.json');
  fs.writeFileSync(file, JSON.stringify({ soundEnabled: false, soundVolume: 0.2 }));
  const store = new ConfigStore(file);
  assert.deepEqual(store.getAll().audio, audio);
  const cfg = store.update({ audio: {
    defaults: { voiceLang: 'jp', clickVoiceEnabled: 'bad' },
    perOperator: {
      [operatorId]: { clickSfxEnabled: false }, '002_amiya': { voiceLang: 'cn' },
      bad: { clickVoiceEnabled: true }, '277_sqrrel': { voiceLang: 'xx' },
    },
    alerts: { defaultSound: 'bad', perTool: { dsh: { sound: 'bad' } } },
  } });
  assert.equal(cfg.soundEnabled, false);
  assert.equal(cfg.soundVolume, 0.2);
  assert.deepEqual(cfg.audio.alerts, audio.alerts);
  assert.deepEqual(Object.keys(cfg.audio.perOperator).sort(), ['002_amiya', operatorId]);
  assert.deepEqual(resolveClickSettings(cfg.audio, '128_plosis_epoque#3'), {
    clickVoiceEnabled: true, clickSfxEnabled: false, voiceLang: 'jp', clickSfxVolume: 0.65, clickVoiceVolume: 0.65,
  });
  assert.equal(resolveClickSettings(cfg.audio, '1001_amiya2').voiceLang, 'cn');
  assert.equal(resolveClickSettings(cfg.audio, '277_sqrrel').clickSfxEnabled, true);
  store.update({ audio: { perOperator: { [operatorId]: null } } });
  assert.equal(new ConfigStore(file).getAll().audio.perOperator[operatorId], undefined);
});

test('old click preferences gain 65% defaults independently of notification volume', t => {
  const file = path.join(fixture(t), 'config.json');
  fs.writeFileSync(file, JSON.stringify({
    soundVolume: 0.13, audio: { defaults: { voiceLang: 'jp' }, perOperator: { [operatorId]: { clickSfxEnabled: false } } },
  }));
  const cfg = new ConfigStore(file).getAll();
  assert.equal(cfg.soundVolume, 0.13);
  assert.deepEqual(resolveClickSettings(cfg.audio, operatorId), {
    clickSfxEnabled: false, clickVoiceEnabled: true, voiceLang: 'jp',
    clickSfxVolume: 0.65, clickVoiceVolume: 0.65,
  });
});

test('clip finite volumes and reject invalid defaults and overrides', t => {
  const store = new ConfigStore(path.join(fixture(t), 'config.json'));
  const cfg = store.update({ audio: {
    defaults: { clickSfxVolume: -1, clickVoiceVolume: 1.4 },
    perOperator: { [operatorId]: { clickSfxVolume: 9, clickVoiceVolume: -0.2 } },
  } });
  assert.equal(cfg.audio.defaults.clickSfxVolume, 0);
  assert.equal(cfg.audio.defaults.clickVoiceVolume, 1);
  assert.deepEqual(cfg.audio.perOperator[operatorId], { clickSfxVolume: 1, clickVoiceVolume: 0 });
  const invalid = store.update({ audio: {
    defaults: { clickSfxVolume: '0.7', clickVoiceVolume: NaN },
    perOperator: { [operatorId]: { clickSfxVolume: null, clickVoiceVolume: Infinity } },
  } });
  assert.deepEqual(invalid.audio, audio);
});

test('single-channel overrides follow a skin, inherit other changes and reset after reload', t => {
  const file = path.join(fixture(t), 'config.json');
  const store = new ConfigStore(file);
  store.update({ soundVolume: 0.22, audio: { perOperator: { [operatorId]: { clickVoiceVolume: 0.87 } } } });
  store.update({ audio: { defaults: { clickSfxVolume: 0.31, clickVoiceVolume: 0.41 } } });
  const cfg = new ConfigStore(file).getAll();
  const skin = resolveClickSettings(cfg.audio, '128_plosis_epoque#3');
  assert.equal(skin.clickVoiceVolume, 0.87);
  assert.equal(skin.clickSfxVolume, 0.31);
  assert.equal(resolveClickSettings(cfg.audio, '277_sqrrel').clickVoiceVolume, 0.41);
  assert.equal(cfg.soundVolume, 0.22);
  store.update({ audio: { perOperator: { [operatorId]: null } } });
  const reset = new ConfigStore(file).getAll();
  assert.deepEqual(resolveClickSettings(reset.audio, operatorId), cfg.audio.defaults);
});

test('click resolution returns effective volumes and skips muted preview downloads', async t => {
  const calls = [];
  const cache = new AudioCache(fixture(t), async url => { calls.push(url); return mp3(); });
  const settings = { ...audio, perOperator: { [operatorId]: { clickSfxVolume: 0.4, clickVoiceVolume: 0 } } };
  const result = await cache.click(settings, { operatorId });
  assert.equal(result.clickSfxVolume, 0.4);
  assert.equal(result.clickVoiceVolume, 0);
  assert.equal(result.voiceUrl, null);
  assert.equal(calls.length, 1);
  const previewOverride = { clickSfxVolume: 0, clickVoiceVolume: 0.91 };
  const preview = await cache.click(settings, { operatorId, previewOverride });
  assert.equal(preview.sfxUrl, null);
  assert.ok(preview.voiceUrl);
  assert.equal(preview.clickVoiceVolume, 0.91);
  assert.equal(calls.length, 2);
});

test('preview overrides and enemy clicks never request disabled audio', async t => {
  const calls = [];
  const cache = new AudioCache(fixture(t), async url => { calls.push(url); return mp3(); });
  const enemy = await cache.click(audio, { operatorId }, 'Enemy');
  assert.equal(enemy.voiceUrl, null);
  assert.ok(enemy.sfxUrl);
  const previewOverride = { clickSfxEnabled: false, clickVoiceEnabled: false };
  assert.deepEqual(await cache.click(audio, { operatorId, previewOverride }), {
    sfxUrl: null, voiceUrl: null, clickSfxVolume: 0.65, clickVoiceVolume: 0.65,
  });
  assert.equal(calls.length, 1);
});

test('alerts inherit or override independently and trust voice uses selected language even with tap voice off', async t => {
  const dir = fixture(t);
  const file = path.join(dir, 'a & #音.WAV');
  fs.writeFileSync(file, 'sample');
  const { audio: settings } = new ConfigStore(path.join(dir, 'cfg')).update({ audio: {
    perOperator: { [operatorId]: { voiceLang: 'jp', clickVoiceEnabled: false } },
    alerts: { defaultSound: 'custom', defaultCustomPath: file, perTool: {
      codex: { sound: 'operator_cn036' }, dsh: { sound: 'none' },
    } },
  } });
  const cache = new AudioCache(dir, async () => mp3());
  const alert = toolId => cache.alert(settings, { operatorId, toolId });
  assert.deepEqual(await alert('dsh'), { kind: 'none' });
  assert.deepEqual(await alert('codex'), { kind: 'url', url: 'arkpet://audio/cache/voice/char_128_plosis/cn_036.mp3' });
  assert.deepEqual(await alert('antigravity'), await alert());
  assert.equal(new URL((await alert()).url).searchParams.get('path'), fs.realpathSync(file));
  assert.equal(resolveAlertSettings(settings.alerts, { toolId: 'codex', soundOverride: 'inherit' }).sound, 'custom');
  fs.unlinkSync(file);
  assert.deepEqual(await alert(), { kind: 'chime' });
});

test('reject non-audio, relative, missing, directory, traversal and junction paths', t => {
  const dir = fixture(t);
  for (const ext of ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'exe']) {
    const file = path.join(dir, 'sound.' + ext);
    fs.writeFileSync(file, 'a');
    assert.equal(Boolean(customAudioPath(file)), ext !== 'exe');
  }
  const folder = path.join(dir, 'folder.mp3');
  fs.mkdirSync(folder);
  for (const file of [folder, 'sound.mp3', path.join(dir, 'absent.mp3'), null]) assert.equal(customAudioPath(file), null);
  for (const rel of ['../sound.mp3', '..\\sound.mp3', '/foo.mp3', '%2e%2e/sound.mp3', 'voice/../../sound.mp3']) {
    assert.equal(cachePath(dir, rel), null);
  }
  fs.symlinkSync(folder, path.join(dir, 'construction'), 'junction');
  assert.equal(cachePath(dir, click), null);
});

test('rapid taps stop previous playback and double-click invalidates a late voice response', async t => {
  const played = [];
  class FakeAudio {
    constructor(url) { this.url = url; }
    play() { played.push(this); }
    pause() { this.paused = true; }
  }
  const original = global.Audio;
  global.Audio = FakeAudio;
  t.after(() => { if (original) global.Audio = original; else delete global.Audio; });
  const timers = [];
  t.mock.method(global, 'setTimeout', callback => timers.push(callback));
  let resolveVoice;
  const player = createAudioPlayer({
    resolveClickAudio: ({ channel }) => channel === 'voice'
      ? new Promise(resolve => { resolveVoice = resolve; }) : { sfxUrl: 'sfx', clickSfxVolume: 0.12 },
  }, () => ({ ...DEFAULT_CONFIG, soundVolume: 0 }));
  player.click();
  timers.shift()();
  resolveVoice({ voiceUrl: 'first', clickVoiceVolume: 0.83 });
  await Promise.resolve();
  assert.deepEqual(played.map(a => a.url), ['sfx', 'first']);
  assert.deepEqual(played.map(a => a.volume), [0.12, 0.83]);
  player.click();
  assert.ok(played.every(a => a.paused));
  timers.shift()();
  player.cancelClick();
  resolveVoice({ voiceUrl: 'late' });
  await Promise.resolve();
  assert.equal(played.length, 2);
  player.click();
  player.cancelClick();
  timers.shift()();
  await Promise.resolve();
  assert.equal(played.length, 2);
});

function clickFixture(t) {
  const sources = [], primers = [], media = [];
  const cfg = { operatorId, arkPetsRoot: 'one' };
  const ctx = {
    state: 'running', currentTime: 5, decodes: 0,
    resume() { this.state = 'running'; },
    decodeAudioData() { this.decodes++; return { duration: 0.125 }; },
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; },
    createConstantSource() {
      const primer = { offset: {}, connect() {}, start() {}, stop(at) { this.end = at; } };
      primers.push(primer);
      return primer;
    },
    createBufferSource() {
      const source = {
        connect(gain) { this.volume = gain.gain.value; },
        start(at) { this.startTime = at; },
        stop() { this.stopped = true; this.onended(); },
      };
      sources.push(source);
      return source;
    },
  };
  const original = { AudioContext: global.AudioContext, Audio: global.Audio };
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  global.AudioContext = class { constructor() { return ctx; } };
  global.Audio = class {
    constructor(url) { this.url = url; }
    play() { media.push(this.url); }
    pause() {}
  };
  t.mock.method(global, 'fetch', async () => mp3());
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  async function tick(ms) {
    now += ms;
    t.mock.timers.tick(ms);
    await flush();
  }
  const player = createAudioPlayer({
    resolveClickAudio: ({ channel }) => channel === 'sfx'
      ? { sfxUrl: 'click', clickSfxVolume: 0.42 } : { voiceUrl: 'voice', clickVoiceVolume: 0.5 },
  }, () => cfg);
  return { player, cfg, ctx, sources, primers, media, tick, flush };
}

test('cold clicks wait for the device and actual clip end, warm clicks reuse decoded audio', async t => {
  const { player, cfg, ctx, sources, primers, media, tick, flush } = clickFixture(t);
  player.click();
  await flush();
  assert.equal(sources[0].startTime, 5.2);
  assert.equal(primers[0].end, 5.2);
  assert.equal(sources[0].volume, 0.42);
  await tick(700); // Simulate the output clock lagging behind wall time.
  assert.deepEqual(media, []);
  sources[0].onended();
  await flush();
  await tick(54);
  assert.deepEqual(media, []);
  await tick(1);
  assert.deepEqual(media, ['voice']);
  player.click();
  await flush();
  assert.equal(sources[1].startTime, 5);
  assert.equal(primers.length, 1);
  await tick(15000);
  player.click();
  await flush();
  assert.equal(sources[2].startTime, 5.2);
  assert.equal(ctx.decodes, 1);
  await tick(500);
  ctx.state = 'suspended';
  cfg.arkPetsRoot = 'two';
  player.click();
  await flush();
  assert.equal(ctx.state, 'running');
  assert.equal(sources[3].startTime, 5.2);
  assert.equal(ctx.decodes, 2);
  player.cancelClick();
  assert.ok(sources[3].stopped);
  const count = media.length;
  await tick(2000);
  assert.equal(media.length, count);
});

test('a stalled click cannot block voice or play after it', async t => {
  const { player, ctx, sources, media, tick, flush } = clickFixture(t);
  let finish;
  ctx.decodeAudioData = () => new Promise(resolve => { finish = resolve; });
  player.click();
  await flush();
  await tick(1500);
  assert.deepEqual(media, ['voice']);
  finish({ duration: 0.125 });
  await flush();
  assert.equal(sources.length, 0);
  assert.deepEqual(media, ['voice']);
});

test('failed click decodes fall back to media playback and retry next time', async t => {
  const { player, ctx, sources, media, flush } = clickFixture(t);
  ctx.decodeAudioData = () => { throw Error('decode failed'); };
  player.click();
  await flush();
  assert.deepEqual(media, ['click']);
  ctx.decodeAudioData = () => ({ duration: 0.125 });
  player.click();
  await flush();
  assert.equal(sources.length, 1);
});

test('disabled alerts, explicit silence and failed playback respect preview and fallback semantics', async t => {
  const config = { ...DEFAULT_CONFIG, soundEnabled: false };
  let calls = 0;
  const notes = [];
  const player = createAudioPlayer({
    resolveAlertAudio: () => ++calls === 1 ? { kind: 'none' } : { kind: 'url', url: 'broken' },
  }, () => config);
  const originals = { Audio: global.Audio, AudioContext: global.AudioContext };
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  global.Audio = class { play() { return Promise.reject(Error('bad audio')); } pause() {} };
  global.AudioContext = class {
    currentTime = 0;
    createGain() { return { connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }; }
    createOscillator() {
      return { frequency: {}, connect() {}, start() { notes.push(this.frequency.value); }, stop() {} };
    }
    resume() {}
  };
  await player.alert('codex');
  assert.equal(calls, 0);
  await player.alert(null, true);
  assert.deepEqual(notes, []);
  config.soundEnabled = true;
  await player.alert('dsh');
  assert.deepEqual(notes, [659.25, 880]);
});
