const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { AssetCatalog } = require('../src/main/assetCatalog');
const selection = require('../src/renderer/skinSelection');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-groups-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const assetList = { '.skel': 'a.skel', '.atlas': 'a.atlas', '.png': 'a.png' };
  const op = { type: 'Operator', name: '阿米娅', appellation: 'Amiya', sortTags: ['Rarity_5'], assetList };
  const outfit = { ...op, sortTags: ['Rarity_5', 'Skinned'] };
  const enemy = { type: 'Enemy', name: '士兵', skinGroupName: '普通敌人', assetList };
  const data = {
    texas: { ...op, name: '德克萨斯', appellation: 'Texas' },
    alter: { ...op, name: '缄默德克萨斯', appellation: 'Texas the Omertosa', sortTags: ['Rarity_6'] },
    'winter#1': { ...outfit, skinGroupName: '冬日' },
    '1037_amiya3': { ...outfit, skinGroupName: '默认服装', skinGroupId: 'ILLUST_2' },
    '002_amiya': { ...op, skinGroupId: 'DEFAULT', style: 'BuildingDefault' },
    single: { ...outfit, name: '单款', appellation: 'Single', skinGroupName: '夏日' },
    unitA: enemy, unitB: enemy, empty: { ...enemy, assetList: {} },
  };
  fs.writeFileSync(path.join(root, 'models_data.json'), JSON.stringify({ data }));
  const catalog = new AssetCatalog(root);
  function download(id, content = id) {
    const dir = catalog.getEntry(id).modelDir;
    fs.mkdirSync(dir, { recursive: true });
    for (const file of Object.values(assetList)) {
      fs.writeFileSync(path.join(dir, file), file.endsWith('.png') ? fs.readFileSync(path.join(__dirname, '../assets/icon.png')) : content);
    }
    catalog.refreshEntryStatus(id);
  }
  return { catalog, download };
}

test('group index keeps default first and disambiguates alternate defaults, without changing legacy search', t => {
  const { catalog } = fixture(t);
  const group = catalog.getOperatorGroup('1037_amiya3');
  assert.deepEqual(group.skins.map(s => s.id), ['002_amiya', 'winter#1', '1037_amiya3']);
  assert.deepEqual(group.skins.map(s => s.skinLabel), ['默认服装', '冬日', '默认服装 · 升变']);
  assert.equal(catalog.searchGroups('阿米娅').length, 1);
  assert.equal(catalog.search('阿米娅').length, 3);
  assert.equal(catalog.getCatalogMeta().operatorCount, 4);
  assert.equal(catalog.getOperatorGroup('unknown'), null);
});

test('alternate operators and enemies with shared names remain separate, missing files stay outside downloads', t => {
  const { catalog } = fixture(t);
  assert.deepEqual(catalog.searchGroups('德克萨斯').map(g => g.id), ['texas', 'alter']);
  assert.deepEqual(catalog.searchGroups('', 20, 'Enemy').map(g => g.id), ['unitA', 'unitB', 'empty']);
  assert.equal(catalog.getOperatorGroup('empty').skins[0].unavailable, true);
  assert.equal(catalog.getEntry('empty'), null);
  assert.equal(catalog.searchGroups('', 1, 'Rarity_6')[0].id, 'alter');
  assert.equal(catalog.searchGroups('', 20, 'Operator').length, 4);
  assert.equal(catalog.searchGroups('', 20, 'Rarity_5').length, 3);
});

test('groups match labels, IDs and appellations, with live local status and filtered ordering', t => {
  const { catalog, download } = fixture(t);
  assert.equal(catalog.searchGroups('AMIYA')[0].matchedSkinId, undefined);
  assert.equal(catalog.searchGroups('冬日')[0].matchedSkinId, 'winter#1');
  assert.equal(catalog.searchGroups('升变')[0].matchedSkinId, '1037_amiya3');
  assert.equal(catalog.searchGroups('WINTER#1')[0].matchedSkinId, 'winter#1');
  assert.deepEqual(catalog.searchGroups('', 20, 'Skinned').map(g => g.id), ['002_amiya', 'single']);
  assert.equal(catalog.searchGroups('', 20, 'Downloaded').length, 0);
  download('winter#1');
  assert.equal(catalog.searchGroups('', 1)[0].id, '002_amiya');
  assert.equal(catalog.searchGroups('', 20, 'Downloaded')[0].downloadedCount, 1);
  catalog.setRoot('');
  assert.deepEqual(catalog.searchGroups(), []);
  assert.equal(catalog.getOperatorGroup('winter#1'), null);
});

test('identical assets share one card, preserving aliases, current deployment and original files', async t => {
  const { catalog, download } = fixture(t);
  download('unitA', 'same');
  assert.deepEqual(catalog.searchGroups('士兵').map(g => g.id), ['unitA', 'unitB', 'empty']);
  download('unitB', 'same');
  await Promise.all([catalog.prepareModels(), catalog.prepareModels()]);
  const [card] = catalog.searchGroups('士兵');
  assert.deepEqual(card.aliases, [{ id: 'unitB', name: '士兵' }]);
  assert.deepEqual(catalog.searchGroups('', 2, 'Enemy').map(g => g.id), ['unitA', 'empty']);
  assert.equal(catalog.search('', 20, 'Downloaded').length, 1);
  assert.equal(catalog.searchGroups('unitB')[0].id, 'unitB');
  assert.equal(catalog.searchGroups('', 20, 'Downloaded', 'unitB')[0].id, 'unitB');
  assert.equal(catalog.getOperatorAssets('unitB').id, 'unitB');
  assert.equal(catalog.getCatalogMeta().downloadedCount, 2);
  const second = catalog.getEntry('unitB');
  fs.writeFileSync(second.skelPath, 'diff');
  catalog.refreshEntryStatus('unitB');
  assert.deepEqual(catalog.searchGroups('士兵').map(g => g.id), ['unitA', 'unitB', 'empty']);
  fs.unlinkSync(second.skelPath);
  assert.equal(catalog.refreshEntryStatus('unitB'), false);
  assert.deepEqual(catalog.searchGroups('士兵').map(g => g.id), ['unitA', 'unitB', 'empty']);
});

test('deduplicated outfits retain an exact query or the active outfit and reset on root change', async t => {
  const { catalog, download } = fixture(t);
  download('winter#1', 'same');
  download('002_amiya', 'same');
  assert.deepEqual(catalog.searchGroups('阿米娅')[0].skins.map(s => s.id), ['002_amiya', '1037_amiya3']);
  assert.equal(catalog.getOperatorGroup('winter#1').skins.some(s => s.id === 'winter#1'), true);
  assert.equal(selection.choose(catalog.searchGroups('冬日')[0]).id, 'winter#1');
  catalog.load();
  const scan = catalog.prepareModels();
  catalog.setRoot('');
  await scan;
  assert.deepEqual(catalog.searchGroups(), []);
});

test('card choice prioritizes skin hits, current outfit, local default, other local skin and cloud default', t => {
  const { catalog, download } = fixture(t);
  const choose = (current, q = '阿米娅') => selection.choose(catalog.searchGroups(q)[0], current).id;
  assert.equal(choose('other'), '002_amiya');
  download('winter#1');
  assert.equal(choose('other'), 'winter#1');
  download('002_amiya');
  assert.equal(choose('other'), '002_amiya');
  assert.equal(choose('winter#1'), 'winter#1');
  assert.equal(choose('winter#1', '升变'), '1037_amiya3');
  const { skins } = catalog.getOperatorGroup('winter#1');
  assert.equal(selection.adjacent(skins, '002_amiya', -1).id, '1037_amiya3');
  assert.equal(selection.adjacent(skins, '1037_amiya3', 1).id, '002_amiya');
});

test('switching local and remote skins persists only the concrete ID after a successful download', async () => {
  const calls = [];
  const api = {
    downloadOperator: async id => { calls.push(id); return { ok: true }; },
    updateConfig: async patch => calls.push(patch),
  };
  await selection.deploy({ id: 'local', downloaded: true }, api);
  await selection.deploy({ id: 'cloud', downloaded: false }, api);
  assert.deepEqual(calls, [{ operatorId: 'local' }, 'cloud', { operatorId: 'cloud' }]);
});

test('failed or unavailable skin cannot replace the deployed operator', async () => {
  const api = { downloadOperator: async () => ({ ok: false, error: '网络异常' }), updateConfig: assert.fail };
  await assert.rejects(selection.deploy({ id: 'cloud' }, api), /网络异常/);
  await assert.rejects(selection.deploy({ id: 'empty', unavailable: true }, api), /暂无可用素材/);
});
