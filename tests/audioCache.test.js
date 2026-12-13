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
  assert.deepEqual(result, { sfxUrl: null, voiceUrl: 'arkpet://audio/cache/voice/char_128_plosis/cn_034.mp3' });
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
    clickVoiceEnabled: true, clickSfxEnabled: false, voiceLang: 'jp',
  });
  assert.equal(resolveClickSettings(cfg.audio, '1001_amiya2').voiceLang, 'cn');
  assert.equal(resolveClickSettings(cfg.audio, '277_sqrrel').clickSfxEnabled, true);
  store.update({ audio: { perOperator: { [operatorId]: null } } });
  assert.equal(new ConfigStore(file).getAll().audio.perOperator[operatorId], undefined);
});

test('preview overrides and enemy clicks never request disabled audio', async t => {
  const calls = [];
  const cache = new AudioCache(fixture(t), async url => { calls.push(url); return mp3(); });
  const enemy = await cache.click(audio, { operatorId }, 'Enemy');
  assert.equal(enemy.voiceUrl, null);
  assert.ok(enemy.sfxUrl);
  const previewOverride = { clickSfxEnabled: false, clickVoiceEnabled: false };
  assert.deepEqual(await cache.click(audio, { operatorId, previewOverride }), { sfxUrl: null, voiceUrl: null });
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
      ? new Promise(resolve => { resolveVoice = resolve; }) : { sfxUrl: 'sfx' },
  }, () => DEFAULT_CONFIG);
  player.click();
  timers.shift()();
  resolveVoice({ voiceUrl: 'first' });
  await Promise.resolve();
  assert.deepEqual(played.map(a => a.url), ['sfx', 'first']);
  assert.equal(played[0].volume, 0.65);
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
