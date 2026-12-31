const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { crc32, deflateSync } = require('node:zlib');
const Furniture = require('../src/furniture');
const { ConfigStore, normalizeConfig } = require('../src/main/configStore');
const { FurnitureLibrary } = require('../src/main/furnitureLibrary');
const { registerFurnitureIpc } = require('../src/main/furnitureIpc');

const chair = 'furni_s1_comchair_01', bed = 'furni_s1_bed_01', sofa = 'furni_s1_sofa_01';
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

// Synthetic RGBA test images. No artwork is needed to exercise replacement.
function png(width = 2, alpha = 255) {
  function chunk(type, bytes) {
    const data = Buffer.alloc(bytes.length + 12);
    data.writeUInt32BE(bytes.length);
    data.write(type, 4);
    bytes.copy(data, 8);
    data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4);
    return data;
  }
  const header = Buffer.from([0, 0, 0, width, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const row = Buffer.alloc(1 + width * 4);
  for (let i = 4; i < row.length; i += 4) row[i] = alpha;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(row)), chunk('IEND', Buffer.alloc(0))]);
}

function setup(t, decodeWebP) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-import-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const folder = path.join(tmp, 'source');
  const dest = path.join(tmp, 'library');
  fs.mkdirSync(folder);
  const library = new FurnitureLibrary(dest, undefined, decodeWebP);
  const store = new ConfigStore(path.join(tmp, 'config.json'));
  const pet = { layer: { isVisible: () => true }, send() {} };
  const manager = {
    active: pet, instances: new Map([['pet', pet]]), store, commit: patch => store.update(patch),
    furniture: { refresh() {}, status: owner => ({ active: owner === pet }) },
  };
  const win = { isDestroyed: () => false, webContents: { mainFrame: {} } };
  const display = { id: 5, workArea: { width: 1000, height: 800 } };
  const dialog = {
    source: folder,
    showOpenDialog: async () => ({ filePaths: [dialog.source] }),
    showMessageBox: async (_, options) => { dialog.options = options; return { response: 1 }; },
  };
  let handle;
  registerFurnitureIpc({ handle: (_, fn) => { handle = fn; } }, {
    manager, library, dialog, settings: () => win,
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display },
    preview: async (owner, phase) => ({ phase, requestId: 'test', message: owner === pet ? 'ok' : 'invalid' }),
  });
  const call = (...args) => handle({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
  const write = (name, contents = png()) => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, contents);
    return file;
  };
  return { call, write, dialog, library, folder, dest, store, win };
}

const selected = review => review.rows.filter(row => row.selected).map(row => row.key);
const find = (review, file) => review.rows.find(row => row.file === file);

test('legacy fixed flags migrate only explicit overrides, subsequent changes inherit independently', t => {
  const { store } = setup(t);
  const raw = {
    furnitureDefaults: { mode: 'fixed', sit: 'none', sleep: 'favorites' },
    pets: [{ id: 'a', furniture: { sit: chair, sleep: 'none' } }, { id: 'b', furniture: { mode: 'follow' } }],
    furnitureRoom: { tuning: [{ id: bed, verified: true }, { id: sofa, verified: 'yes' }] },
  };
  fs.writeFileSync(store.configPath, JSON.stringify(raw));
  const migrated = new ConfigStore(store.configPath);
  assert.deepEqual(migrated.data.pets[0].furniture, { sit: chair, sleep: 'none', fixedSit: true, fixedSleep: false });
  assert.deepEqual(migrated.data.pets[1].furniture, { mode: 'follow' });
  assert.equal(migrated.data.furnitureDefaults.fixedSit, false);
  assert.equal(migrated.data.furnitureDefaults.fixedSleep, true);
  assert.deepEqual(migrated.data.furnitureRoom.tuning, [{ id: bed, verified: true }, { id: sofa }]);
  migrated.updatePet('a', { furniture: { fixedSit: null, fixedSleep: null } });
  migrated.update({ furnitureDefaults: { sit: chair, sleep: 'none' } });
  const cfg = new ConfigStore(store.configPath).getAll();
  assert.deepEqual(cfg.furniture, { sit: chair, sleep: 'none' });
  assert.equal(Furniture.preferences(cfg).fixedSit, false);
  assert.equal(Furniture.preferences(cfg).fixedSleep, true);
  assert.equal(Furniture.fixedEnabled({ sleep: 'none' }, 'sleep'), false);
  assert.equal(Furniture.fixedEnabled({ sleep: 'none', fixedSleep: true }, 'sleep'), true);
  assert.equal(Furniture.preferences(raw, 'b').fixedSit, false);
  assert.equal(normalizeConfig({ furnitureDefaults: { fixedSit: true, sit: 'none' } }).furnitureDefaults.fixedSit, true);
});

test('single-file review reveals no paths, requires a live token from the same frame and supports cancellation', async t => {
  const { call, write, win, dest, dialog } = setup(t);
  dialog.source = write('custom.png');
  const { review } = await call('import', bed, 'back');
  assert.ok(!JSON.stringify(review).includes(path.dirname(dialog.source)));
  assert.deepEqual(selected(review), [review.rows[0].key]);
  await assert.rejects(call('confirm', 'wrong-token', selected(review)), /失效/);
  await assert.rejects(call('confirm', review.token, [dialog.source]), /失效/);
  await assert.rejects(call('confirm', review.token, [{ path: dialog.source }]), /失效/);
  await call('cancel', review.token);
  await assert.rejects(call('confirm', review.token, selected(review)), /失效/);
  const second = (await call('import', bed, 'back')).review;
  win.webContents.mainFrame = {};
  await assert.rejects(call('confirm', second.token, selected(second)), /失效/);
  assert.equal(fs.existsSync(dest), false);
  assert.deepEqual(await call('status'), { active: true });
  assert.deepEqual(await call('preview', 'pet', 'sit'), { requestId: 'test', phase: 'sit', message: 'ok' });
});

test('folder preflight lists duplicates, broken pairs, unknown IDs and binds just the selected file', async t => {
  const { call, write, folder, dest } = setup(t);
  write(chair + '.png');
  write(chair + '.back.webp', webp);
  write(chair + '.front.png');
  write(bed + '.front.webp', webp);
  write('unknown.png');
  write('bad.jpeg');
  fs.mkdirSync(path.join(folder, 'nested'));
  write('nested/' + sofa + '.png');
  const { review } = await call('folder');
  assert.equal(review.rows.length, 6);
  assert.equal(selected(review).length, 0);
  const a = find(review, chair + '.png'), b = find(review, chair + '.back.webp');
  const front = find(review, chair + '.front.png');
  assert.ok(a.duplicate && b.duplicate);
  assert.match(find(review, bed + '.front.webp').error, /缺少底图/);
  assert.match(find(review, 'bad.jpeg').error, /支持/);
  await assert.rejects(call('confirm', review.token, [a.key, b.key]), /一张/);
  await assert.rejects(call('confirm', review.token, [b.key, front.key]), /尺寸相同/);
  await assert.rejects(call('confirm', review.token, [front.key]), /尺寸相同/);
  await assert.rejects(call('confirm', review.token, [a.key, a.key]), /失效/);
  const unknown = find(review, 'unknown.png');
  assert.equal(unknown.id, '');
  const binding = { key: unknown.key, id: sofa, layer: 'back' };
  await assert.rejects(call('bind', review.token, { ...binding, id: '../invalid' }), /未知/);
  const bound = (await call('bind', review.token, binding)).review;
  assert.equal(find(bound, 'unknown.png').id, sofa);
  await assert.rejects(call('confirm', review.token, [a.key]), /失效/);
  const result = await call('confirm', bound.token, [a.key, front.key, unknown.key]);
  assert.equal(result.review.rows.length, 2);
  assert.deepEqual(fs.readdirSync(dest).sort(), [chair + '.back', chair + '.front', sofa + '.back'].sort());
});

test('only failed or invalid rows return for retry; success and explicitly unchecked files stay untouched', async t => {
  const { call, write, dest, library } = setup(t);
  write(chair + '.png');
  write(sofa + '.png');
  write(bed + '.png', Buffer.from('bad'));
  const { review } = await call('folder');
  const result = await call('confirm', review.token, [find(review, chair + '.png').key]);
  assert.deepEqual(result.review.rows.map(row => row.id), [bed]);
  const first = library.records.get(chair).back.url;
  write(bed + '.png');
  const retry = (await call('retry', result.review.token)).review;
  assert.deepEqual(retry.rows.map(row => row.id), [bed]);
  assert.equal((await call('confirm', retry.token, selected(retry))).review, undefined);
  assert.equal(library.records.get(chair).back.url, first);
  assert.deepEqual(fs.readdirSync(dest).sort(), [bed + '.back', chair + '.back'].sort());
});

test('replacing a back discloses old sizes and resets verification only for the changed item', async t => {
  const { call, write, library, store, dialog, dest } = setup(t);
  const old = write('old.png');
  await library.put(bed, 'back', old);
  await library.put(bed, 'front', old);
  store.update({ furnitureDefaults: { sleep: bed }, furnitureRoom: {
    placements: [{ id: bed, key: 'one' }], tuning: [{ id: bed, width: 210, verified: true }, { id: chair, verified: true }],
  } });
  dialog.source = write('new.webp', webp);
  const { review } = await call('import', bed, 'back');
  const row = review.rows[0];
  assert.equal(row.selected, false);
  assert.deepEqual(row.old, { w: 2, h: 1 });
  assert.deepEqual(row.removeFront, row.old);
  assert.equal(row.w, 1);
  await call('confirm', review.token, [row.key]);
  assert.deepEqual(fs.readdirSync(dest), [bed + '.back']);
  assert.deepEqual(store.data.furnitureRoom.tuning, [{ id: bed, width: 210, verified: false }, { id: chair, verified: true }]);
  assert.equal(store.data.furnitureRoom.placements[0].key, 'one');
  await call('remove', bed, 'back');
  assert.match(dialog.options.detail, /全局.*\n桌面有 1/);
  assert.deepEqual(fs.readFileSync(old), png());
  assert.deepEqual(fs.readFileSync(dialog.source), webp);
});

test('source, destination and folder changes invalidate pending replacement without exposing a path', async t => {
  const { call, write, library, folder, dest } = setup(t);
  const file = write(bed + '.png');
  const { review } = await call('folder');
  write(bed + '.png', png(2, 127));
  const changed = (await call('confirm', review.token, selected(review))).review;
  assert.match(changed.rows[0].error, /变化/);
  assert.equal(fs.existsSync(dest), false);
  const accepted = (await call('retry', changed.token)).review;
  await library.put(bed, 'back', file);
  const targetChanged = (await call('confirm', accepted.token, selected(accepted))).review;
  assert.match(targetChanged.rows[0].error, /图库副本已更改/);
  const current = (await call('retry', targetChanged.token)).review;
  fs.renameSync(folder, folder + '-previous');
  fs.mkdirSync(folder);
  write(bed + '.png');
  const relocated = (await call('confirm', current.token, selected(current))).review;
  assert.match(relocated.rows[0].error, /来源目录/);
  assert.ok(!JSON.stringify(relocated).includes(folder));
  assert.deepEqual(fs.readFileSync(path.join(dest, bed + '.back')), png(2, 127));
});

test('corruption, symlinks and decoder failures stay out of the library; true alpha is checked when available', async t => {
  const { call, write, folder, library, dest } = setup(t);
  const good = write(bed + '.png');
  const damaged = png();
  damaged[45] ^= 1;
  write(sofa + '.png', damaged);
  write(chair + '.png', png(3));
  if (process.platform !== 'win32') fs.symlinkSync(good, path.join(folder, bed + '.front.png'));
  library.decodePng = bytes => ({
    isEmpty: () => bytes.readUInt32BE(16) === 3,
    toBitmap: () => Buffer.alloc(8, 255),
  });
  const { review } = await call('folder');
  assert.match(find(review, bed + '.png').warning, /没有透明区域/);
  assert.match(find(review, sofa + '.png').error, /校验/);
  assert.match(find(review, chair + '.png').error, /解码/);
  if (process.platform !== 'win32') assert.match(find(review, bed + '.front.png').error, /链接/);
  await assert.rejects(call('confirm', review.token, [find(review, chair + '.png').key]), /未通过/);
  assert.equal(fs.existsSync(dest), false);
});

test('a mid-pair write failure rolls back the old pair and leaves both rows available for retry', async t => {
  const { call, write, library, dest } = setup(t);
  const back = write(sofa + '.png');
  const front = write(sofa + '.front.png');
  await library.put(sofa, 'back', back);
  await library.put(sofa, 'front', front);
  write(sofa + '.png', png(3));
  write(sofa + '.front.png', png(3));
  const { review } = await call('folder');
  const rename = fs.promises.rename;
  t.mock.method(fs.promises, 'rename', (from, to) => {
    if (to === path.join(dest, sofa + '.back')) throw Object.assign(new Error('no access'), { code: 'EACCES' });
    return rename(from, to);
  });
  const failed = (await call('confirm', review.token, review.rows.map(row => row.key))).review;
  assert.equal(failed.rows.length, 2);
  assert.ok(failed.rows.every(row => /权限/.test(row.error)));
  assert.deepEqual(fs.readdirSync(dest).sort(), [sofa + '.back', sofa + '.front']);
  for (const file of fs.readdirSync(dest)) assert.deepEqual(fs.readFileSync(path.join(dest, file)), png());
});

test('WebP decode is required before replacing a good copy even if a damaged frame passes header checks', async t => {
  const damaged = Buffer.from(webp);
  damaged.fill(0, 30);
  let available = true;
  const { call, write, library, dest } = setup(t, async (bytes, info) => {
    assert.deepEqual(info, { type: 'image/webp', w: 1, h: 1 });
    return available && bytes.equals(webp);
  });
  await library.put(bed, 'back', write('prior.png'));
  const old = library.records.get(bed).back.url;
  const file = bed + '.webp';
  write(file, damaged);
  const { review } = await call('folder');
  assert.match(find(review, file).error, /解码 WebP/);
  write(file, webp);
  const retried = (await call('retry', review.token)).review;
  assert.equal(find(retried, file).selected, true);
  available = false;
  const failed = (await call('confirm', retried.token, selected(retried))).review;
  assert.match(find(failed, file).error, /解码 WebP/);
  assert.equal(library.records.get(bed).back.url, old);
  assert.deepEqual(fs.readFileSync(path.join(dest, bed + '.back')), png());
});

test('a config write error after import preserves the actual file result and a working retry token', async t => {
  const { call, write, store, dest } = setup(t);
  store.update({ furnitureRoom: { tuning: [{ id: bed, verified: true }] } });
  write(bed + '.png');
  write(chair + '.png', Buffer.from('bad'));
  const { review } = await call('folder');
  t.mock.method(store, 'update', () => { throw new Error('denied'); });
  const result = await call('confirm', review.token, selected(review));
  assert.match(result.message, /已导入 1.*未能更新校准/);
  assert.deepEqual(fs.readdirSync(dest), [bed + '.back']);
  write(chair + '.png');
  const next = (await call('retry', result.review.token)).review;
  assert.deepEqual(next.rows.map(row => row.id), [chair]);
});
