const test = require('node:test');
const assert = require('node:assert/strict');
const { matchingFurniture, furnitureChoices, furniturePosition, furnitureRange, furnitureGap } = require('../src/renderer/furnitureSettings');
const Furniture = require('../src/furniture');
const catalog = require('../src/main/furnitureCatalog.json');

const rows = catalog.map((row, index) => Furniture.item({ ...row, back: index < 3 ? 'local' : '' }));
const [chair, bed, sofa, leather] = rows;
const filter = (criteria, favorites = []) => matchingFurniture(rows, { query:'', ...criteria }, favorites);
const ids = entries => entries.map(row => row.id);

test('furniture search matches ID, theme and name together without changing ID case or source order', () => {
  assert.deepEqual(ids(filter({ query:'  裁缝店  furni_TAILORshop  皮 ' })), ['furni_tailorShop_sofa_01']);
  assert.deepEqual(ids(filter({ theme:bed.theme, filter:'imported' })), [chair.id, bed.id, sofa.id]);
  assert.deepEqual(filter({ kind:'chair', query:'瓷色大床' }), []);
  assert.deepEqual(filter({ query:'', kind:'sofa', theme:bed.theme }), [sofa]);
});

test('favorites include missing art and the original bedding classification of the leather sofa', () => {
  const favorites = [leather.id, sofa.id, chair.id];
  assert.deepEqual(filter({ filter:'favorites' }, favorites), [chair, sofa, leather]);
  assert.deepEqual(filter({ kind:'bed', filter:'favorites' }, favorites), [leather]);
  assert.deepEqual(filter({ filter:'missing', query:'皮沙发' }).includes(leather), true);
  assert.equal(filter({ filter:'favorites' }).length, 0);
});

test('follow choices require a usable layer and the correct posture, preserving a stale selection for repair', () => {
  const choices = (state, selected) => new Map(furnitureChoices(rows, state, selected, false));
  assert.equal(choices('sit', 'random').get(chair.id), chair.name);
  assert.equal(choices('sleep', 'random').has(chair.id), false);
  assert.equal(choices('sleep', 'random').get(sofa.id), sofa.name);
  assert.equal(choices('sleep', 'random').has(leather.id), false);
  assert.match(choices('sleep', leather.id).get(leather.id), /待导入/);
  const edited = Furniture.item(bed, { tuning:[{ id:bed.id, sleep:false }] });
  const corrected = new Map(furnitureChoices([edited], 'sleep', bed.id, false));
  assert.match(corrected.get(bed.id), /未适配/);
  assert.deepEqual([...corrected.keys()], ['random', 'favorites', 'none', bed.id]);
});

test('fixed posture selectors offer nearby or disabled, never a specific follow item', () => {
  for (const phase of ['sit', 'sleep']) {
    const options = furnitureChoices(rows, phase, bed.id, true);
    assert.deepEqual(options.map(([key]) => key), ['random', 'none']);
  }
});

test('new instances prefer the largest gap regardless of insertion order, keeping saved positions intact', () => {
  const occupied = [{ x:0.8 }, { x:0.2 }];
  assert.equal(furnitureGap([]), 0.5);
  assert.equal(furnitureGap([{ x:0.5 }]), 0.25);
  assert.equal(furnitureGap(occupied), 0.5);
  assert.deepEqual(occupied, [{ x:0.8 }, { x:0.2 }]);
});

test('dragging clamps the furniture footprint on both edges of each work area', () => {
  assert.equal(furniturePosition(-0.3, 240, 1200), 0.1);
  assert.equal(furniturePosition(1.6, 240, 1200), 0.9);
  assert.equal(furniturePosition(0.65, 240, 1200), 0.65);
  assert.equal(furniturePosition(1, 240, 1920), 0.9375);
  assert.equal(furniturePosition(0, 240, 200), 0.5);
});

test('position slider and first key press start at the visible center after resizing', () => {
  assert.deepEqual(furnitureRange(240, 1200), { min:10, max:90 });
  assert.deepEqual(furnitureRange(330, 1920), { min:9, max:91 });
  assert.deepEqual(furnitureRange(240, 210), { min:50, max:50 });
  assert.equal(furniturePosition(0, 240, 1200, .01), .11);
  assert.equal(furniturePosition(1, 240, 1200, -.01), .89);
  assert.equal(furniturePosition(.05, 240, 1200, -.01), .1);
  assert.equal(furniturePosition(.9, 360, 1200), .85);
});

test('complete themes and ability filters cover real catalog metadata and intersect with status', () => {
  const { completeThemes } = require('../src/renderer/furnitureSettings');
  assert.equal(completeThemes(rows).size, 6);
  assert.equal(filter({ ability:'sleep' }).length, 64);
  assert.equal(filter({ ability:'double' }).length, 15);
  assert.deepEqual(filter({ theme:'complete', ability:'double', filter:'imported' }), [sofa]);
  assert.equal(filter({ theme:'未分主题' }).length, 13);
  const checked = [{ ...chair, verified:true }, bed, leather];
  assert.deepEqual(matchingFurniture(checked, { query:'', filter:'review' }, []), [bed]);
  assert.deepEqual(matchingFurniture(checked, { query:'', filter:'verified' }, []), checked.slice(0, 1));
});

test('layout measures actual footprints, merges overlaps and handles a display edge', () => {
  const { overlaps } = require('../src/renderer/furnitureLayout');
  const edge = { x:0, fraction:.4 };
  const adjacent = { x:.5, fraction:.2 };
  assert.equal(furnitureGap([edge, adjacent]), .8);
  assert.equal(overlaps([edge, adjacent]), false);
  assert.equal(overlaps([edge, { ...adjacent, x:.45 }]), true);
  assert.equal(furnitureGap([edge, { x:.1, fraction:.1 }]), .7);
});

test('single-item preview drafts never replace library URLs or the catalog source', () => {
  const { values, changed } = require('../src/renderer/furnitureCalibration');
  const draft = values(sofa);
  assert.equal(changed(sofa, draft), false);
  assert.equal('back' in draft, false);
  draft.pillow = .36;
  draft.bed = .55;
  assert.equal(changed(sofa, draft), true);
  assert.equal(sofa.pillow, .22);
  assert.equal(changed(sofa, values(sofa)), false);
});

test('gallery source filters distinguish bundled suggestions, custom images and user-verified settings', () => {
  const { sourceLabel, calibrationStatus } = require('../src/renderer/furnitureSettings');
  const original = { ...chair, source:'builtin' };
  const changed = { ...sofa, source:'custom', hasBuiltin:true };
  const checked = { ...bed, source:'builtin', tuned:true, verified:true };
  const list = [original, changed, checked, leather];
  const matching = filter => matchingFurniture(list, { query:'', filter }, []);
  assert.deepEqual(list.map(sourceLabel), ['内置', '自定义', '内置', '缺底图']);
  assert.deepEqual(list.map(calibrationStatus), ['建议值', '待复核', '已校准', '']);
  assert.equal(calibrationStatus({ ...original, tuned:true }), '待复核');
  assert.deepEqual(matching('builtin'), [original, checked]);
  assert.deepEqual(matching('custom'), [changed]);
  assert.deepEqual(matching('review'), [changed]);
  assert.deepEqual(matching('verified'), [checked]);
  assert.deepEqual(matching('imported'), [original, changed, checked]);
});

test('reset restores pack-specific contact points only for the active bundled image', () => {
  const { suggested, values } = require('../src/renderer/furnitureCalibration');
  const suggestions = { seat:.63, bed:.52, pillow:.37 };
  const adjusted = { ...sofa, source:'builtin', seat:.75, width:100, sleep:false, center:.44,
    suggestions:{ ...suggestions, center:.44 } };
  const restored = suggested(adjusted, Furniture.profile);
  assert.deepEqual(restored, { ...values(sofa), ...suggestions });
  assert.ok(!('center' in values(adjusted)));
  assert.ok(!('center' in restored));
  assert.equal(adjusted.seat, .75);
  const custom = { ...adjusted, source:'custom', suggestions:undefined, hasBuiltin:true };
  assert.deepEqual(suggested(custom, Furniture.profile), values(sofa));
});

test('import resolves competing replacements and rechecks a front against the selected back', () => {
  const { select, conflicts } = require('../src/renderer/furnitureImport');
  const a = { key:'one', id:chair.id, layer:'back', w:100, h:120 };
  const b = { ...a, key:'two', h:180 };
  const front = { ...a, key:'three', layer:'front', back:{ w:100, h:180 } };
  const entries = [a, b, front], keys = new Set();
  assert.ok(conflicts(entries, keys).has(front.key));
  select(entries, keys, a, true);
  assert.equal(conflicts(entries, keys).size, 0);
  select(entries, keys, b, true);
  assert.deepEqual([...keys], [b.key]);
  assert.ok(conflicts(entries, keys).has(front.key));
});

test('binding and retry cannot silently recheck a skipped replacement or a new conflict', () => {
  const { selection } = require('../src/renderer/furnitureImport');
  const previous = { rows:[
    { key:'back', selected:true }, { key:'front', selected:true },
    { key:'unknown', error:'未识别' }, { key:'duplicate', selected:true }, { key:'risky' },
  ] };
  const next = [
    ...previous.rows.slice(0, 2), { key:'unknown', selected:true },
    { key:'duplicate', duplicate:true }, { key:'risky', removeFront:{ w:10,h:10 } },
  ];
  const checked = new Set(['front','duplicate','risky']);
  assert.deepEqual([...selection(next, previous, checked)], ['front','unknown']);
  assert.deepEqual([...selection(next, null)], ['back','front','unknown']);
});
