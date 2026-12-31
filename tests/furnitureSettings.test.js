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
