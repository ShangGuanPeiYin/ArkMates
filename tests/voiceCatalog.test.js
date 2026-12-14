const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { AudioCache, cachePath } = require('../src/main/audioCache');
const { VoiceCatalog } = require('../src/main/voiceCatalog');
const { ConfigStore, DEFAULT_CONFIG } = require('../src/main/configStore');
const { LoreStore } = require('../src/main/loreStore');
const { voiceLanguages, voiceSelection } = require('../src/voiceLanguages');
const index = require('../src/main/voiceIndex.json');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ark-voices-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const audio = DEFAULT_CONFIG.audio;
const mp3 = () => new Response(Buffer.from('ID3 sample'));
const notFound = () => new Response(null, { status: 404 });
const tap = (cache, operatorId, voiceLang) =>
  cache.click(audio, { operatorId, channel: 'voice', previewOverride: { voiceLang } });

test('current pet choices, global preferences, linked voices, empty records and enemies', () => {
  const v = new VoiceCatalog();
  const options = (id, type) => Object.keys(v.tracks(id, type));
  assert.deepEqual(options('4247_oxi'), ['cn', 'jp', 'ru']);
  assert.deepEqual(options('010_chen_sale#10'), ['cn', 'jp', 'en', 'kr', 'dialect']);
  assert.deepEqual(options('4019_ncdeer'), ['cn']);
  assert.deepEqual(options('456_ash'), ['original']);
  assert.deepEqual(options('510_amedic'), []);
  assert.deepEqual(options('4247_oxi', 'Enemy'), []);
  assert.deepEqual(options('../4247_oxi'), []);
  assert.equal(voiceSelection(options('4247_oxi'), 'ru', false).value, 'ru');
  assert.equal(voiceSelection(options('4247_oxi'), 'en', false).value, 'cn');
  assert.equal(voiceSelection(options('4247_oxi'), 'en', true).value, 'en');
  assert.equal(voiceSelection([], 'en', true).choices.length, 11);
  assert.match(voiceSelection(['original'], 'jp', false).hint, /仅有联动原声/);
});

test('random is offered for two or more voices and never changes the actual track list', () => {
  for (const list of Object.values(index)) {
    const before = [...list];
    const selection = voiceSelection(list, 'random', false);
    assert.equal(selection.choices.includes('random'), before.length >= 2);
    assert.equal(selection.value, before.length >= 2 ? 'random' : before[0]);
    assert.deepEqual(list, before);
  }
  assert.ok(voiceSelection([], 'random', true).choices.includes('random'));
});

test('random persists, rolls on every tap, preview and trust alert, and skips single-voice rolls', async t => {
  const root = temp(t);
  const file = path.join(root, 'cfg.json');
  const store = new ConfigStore(file);
  const id = store.getAll().activePetId;
  store.update({ audio: { defaults: { voiceLang: 'random' } } });
  store.updatePet(id, { audio: { voiceLang: 'random' } });
  const cfg = new ConfigStore(file).getAll();
  assert.equal(cfg.audio.defaults.voiceLang, 'random');
  assert.equal(cfg.pets[0].audio.voiceLang, 'random');
  const cache = new AudioCache(root, async () => mp3());
  const rolls = [0, 0.5, 0.999, 0];
  t.mock.method(Math, 'random', () => rolls.shift());
  const operatorId = '4247_oxi';
  const click = () => cache.click(cfg.audio, { operatorId, channel: 'voice' });
  assert.match((await click()).voiceUrl, /voice_cn\//);
  assert.match((await tap(cache, operatorId, 'random')).voiceUrl, /voice\/char_/);
  const alert = await cache.alert(cfg.audio, { operatorId, soundOverride: 'operator_cn036' });
  assert.match(alert.url, /voice_custom\/char_4247_oxi\/cn_036/);
  assert.match((await tap(cache, '456_ash', 'random')).voiceUrl, /voice\/char_456_ash/);
  assert.equal(rolls.length, 1);
  assert.match((await click()).voiceUrl, /voice_cn\//);
  assert.equal(rolls.length, 0);
});

test('every indexed voice resolves to a permitted click and trust path, with no arbitrary folders', t => {
  const root = temp(t);
  const v = new VoiceCatalog();
  assert.ok(Object.keys(index).length > 400);
  for (const [id, codes] of Object.entries(index)) {
    const tracks = v.tracks(id);
    for (const lang of codes) {
      assert.ok(Object.hasOwn(voiceLanguages, lang));
      for (const line of ['cn_034', 'cn_036']) {
        const rel = tracks[lang][0] + '/' + line + '.mp3';
        assert.equal(cachePath(root, rel), path.join(root, rel));
      }
    }
  }
  for (const rel of ['voice_ru/char_4247_oxi/cn_034.mp3', 'voice_custom/char_4247_oxi/cn_001.mp3',
    'voice_kr/char_4247_oxi/../cn_034.mp3', 'voice_en/char_010_chen%23/cn_034.mp3']) {
    assert.equal(cachePath(root, rel), null);
  }
});

test('new language codes persist per pet and globally and route both taps and alerts offline', async t => {
  const root = temp(t);
  const file = path.join(root, 'cfg.json');
  const store = new ConfigStore(file);
  const cache = new AudioCache(root, async () => mp3());
  const id = store.getAll().activePetId;
  for (const [operatorId, voiceLang, dir] of [
    ['128_plosis', 'en', 'voice_en/char_128_plosis'], ['002_amiya', 'kr', 'voice_kr/char_002_amiya'],
    ['010_chen', 'dialect', 'voice_custom/char_010_chen_cn_topolect'],
    ['102_texas', 'it', 'voice_custom/char_102_texas_ita'], ['4247_oxi', 'ru', 'voice_custom/char_4247_oxi'],
    ['4046_ebnhlz', 'de', 'voice_custom/char_4046_ebnhlz'], ['250_phatom', 'fr', 'voice_custom/char_250_phatom'],
    ['293_thorns', 'es', 'voice_custom/char_293_thorns'],
  ]) {
    store.update({ audio: { defaults: { voiceLang } } });
    store.updatePet(id, { operatorId, audio: { voiceLang } });
    const cfg = new ConfigStore(file).getAll();
    assert.equal(cfg.audio.defaults.voiceLang, voiceLang);
    assert.equal(cfg.pets[0].audio.voiceLang, voiceLang);
    const settings = { ...audio, defaults: cfg.pets[0].audio };
    const prefix = 'arkpet://audio/cache/' + dir;
    assert.equal((await cache.click(settings, { operatorId, channel: 'voice' })).voiceUrl, prefix + '/cn_034.mp3');
    const opts = { operatorId, soundOverride: 'operator_cn036' };
    assert.equal((await cache.alert(settings, opts)).url, prefix + '/cn_036.mp3');
    const offline = new AudioCache(root, () => { throw Error('offline'); });
    assert.equal((await tap(offline, operatorId, voiceLang)).voiceUrl, prefix + '/cn_034.mp3');
    assert.equal((await offline.alert(settings, opts)).url, prefix + '/cn_036.mp3');
  }
  store.update({ audio: { defaults: { voiceLang: 'kr' } } });
  assert.equal(store.getAll().pets[0].audio.voiceLang, 'es');
  assert.equal(store.updatePet(id, { audio: { followGlobal: true } }).pets[0].audio.voiceLang, 'kr');
});

test('known unavailable languages are skipped, two 404s fall back, transient errors keep the preference', async t => {
  const calls = [];
  const cache = new AudioCache(temp(t), async url => {
    calls.push(url);
    if (url.includes('voice_custom/')) return notFound();
    if (url.includes('voice_kr/')) throw Error('offline');
    return mp3();
  });
  assert.match((await tap(cache, '4247_oxi', 'en')).voiceUrl, /voice_cn/);
  assert.equal(calls.length, 1);
  assert.match((await tap(cache, '4247_oxi', 'ru')).voiceUrl, /voice_cn/);
  assert.equal(calls.length, 3);
  assert.equal((await tap(cache, '128_plosis', 'kr')).voiceUrl, null);
  assert.equal(calls.length, 5);
  assert.match((await tap(cache, '456_ash', 'cn')).voiceUrl, /voice\/char_456_ash/);
  assert.match((await tap(cache, '4019_ncdeer', 'jp')).voiceUrl, /voice_cn\/char_4019_ncdeer/);
});

test('costume URLs escape # on disk cache hits and downloads, then reuse same-language base tracks', async t => {
  const root = temp(t);
  const calls = [];
  const cache = new AudioCache(root, async url => {
    calls.push(url);
    return url.includes('voice_kr/') && url.includes('%23') ? notFound() : mp3();
  });
  for (let i = 0; i < 2; ++i) {
    const { voiceUrl } = await tap(cache, '4064_mlynar_epoque#28', 'en');
    assert.match(voiceUrl, /voice_en\/char_4064_mlynar_epoque%2328\/cn_034/);
    assert.ok(fs.existsSync(cachePath(root, decodeURIComponent(new URL(voiceUrl).pathname.slice(7)))));
  }
  assert.equal(calls.length, 1);
  assert.match(calls[0], /epoque%2328/);
  assert.match((await tap(cache, '4064_mlynar_epoque#28', 'kr')).voiceUrl, /voice_kr\/char_4064_mlynar\//);
  assert.match((await tap(cache, '2024_chyue_cfa#1', 'dialect')).voiceUrl, /char_2024_chyue_cn_topolect/);
});

test('lore sync supplements bundled voices for new operators and retains them across restarts', async t => {
  const root = temp(t);
  const file = path.join(root, 'index.json');
  const v = new VoiceCatalog(file);
  const id = 'char_9999_test';
  const words = { voiceLangDict: { [id]: { dict: { EN: { voicePath: '../bad' }, KR: {}, UNKNOWN: {} } } },
    charWords: { [id + '_CN_034']: { charId: id, wordKey: id, voiceTitle: '戳一下', voiceText: 'hi' } } };
  const store = new LoreStore(path.join(root, 'lore.json'), async url =>
    Response.json(url.includes('charword') ? words : { handbookDict: { [id]: {} } }), v);
  await store.sync('github');
  for (const catalog of [v, new VoiceCatalog(file)]) {
    assert.deepEqual(catalog.tracks('9999_test'), { en: ['voice_en/' + id], kr: ['voice_kr/' + id] });
    assert.ok(catalog.tracks('4247_oxi').ru);
  }
});
