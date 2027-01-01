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
// Two 2×1 lossless WebP layers with different alpha values.
const builtinBack = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAQAAEAfQpypUq5eBiOh/AAA=', 'base64');
const builtinFront = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAQAAEAfQpyZ0q1GBiOh/AAA=', 'base64');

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

function setup(t, decodeWebP, pack) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arkmates-import-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const folder = path.join(tmp, 'source');
  const dest = path.join(tmp, 'library');
  fs.mkdirSync(folder);
  const bundle = path.join(tmp, 'assets', 'furniture');
  if (pack) {
    fs.mkdirSync(bundle, { recursive: true });
    const items = pack((name, bytes) => fs.writeFileSync(path.join(bundle, name), bytes));
    fs.writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ version: 1, items }));
  }
  const library = new FurnitureLibrary(dest, undefined, decodeWebP, pack ? bundle : undefined);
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
  return { call, write, dialog, library, folder, dest, store, win, bundle };
}

const selected = review => review.rows.filter(row => row.selected).map(row => row.key);
const find = (review, file) => review.rows.find(row => row.file === file);

function pack(write) {
  write(sofa + '.back.webp', builtinBack);
  write(sofa + '.front.webp', builtinFront);
  write(chair + '.back.webp', builtinBack);
  write(chair + '.front.webp', webp); // Different size.
  write(bed + '.back.webp', png()); // Wrong format, even with a leftover PNG.
  write(bed + '.back.png', png());
  return [
    { id: sofa, seat: .64, bed: .56, pillow: .31, center: .39, front: true, seats: 5, width: 666, sleep: false, name: 'invalid' },
    { id: sofa, seat: .02 },
    { id: chair, seat: -1, bed: '0.45', pillow: .05, center: .95, front: true },
    { id: bed }, { id: '../unknown' }, null,
  ];
}

test('the optional furniture pack only supplies known WebP pairs and valid contact points, without user writes', async t => {
  const decode = t.mock.fn();
  const { call, library, dest, bundle } = setup(t, decode, pack);
  const { items } = await call('list');
  assert.equal(library.records.size, 0);
  assert.deepEqual(items.filter(row => row.hasBuiltin).map(row => row.id).sort(), [chair, sofa].sort());
  const row = items.find(row => row.id === sofa);
  assert.equal(row.source, 'builtin');
  assert.deepEqual(row.suggestions, { seat: .64, bed: .56, pillow: .31, center: .39 });
  assert.equal(row.seat, .64);
  assert.equal(row.bed, .56);
  assert.equal(row.pillow, .31);
  assert.equal(row.width, Furniture.profile(row).width);
  assert.equal(row.seats, 2);
  assert.deepEqual(Furniture.slots(row), [.28, .72]);
  assert.deepEqual(Furniture.slots({ ...row, seats: 1 }), [.39]);
  assert.equal(row.sleep, true);
  assert.notEqual(row.name, 'invalid');
  assert.ok(!JSON.stringify(row).includes(bundle));
  for (const [url, bytes] of [[row.back, builtinBack], [row.front, builtinFront]]) {
    const response = await library.response(new URL(url));
    assert.equal(response.headers.get('Content-Type'), 'image/webp');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal((await library.response(new URL(url + 'x'))).status, 404);
  }
  assert.equal(decode.mock.callCount(), 0);
  const single = items.find(row => row.id === chair);
  assert.equal(single.front, '');
  assert.equal(single.sleep, false);
  assert.deepEqual(Furniture.slots(single), [.5]);
  assert.equal(single.seat, Furniture.profile(single).seat);
  assert.deepEqual(single.suggestions, {});
  assert.equal(items.find(row => row.id === bed).source, 'missing');
  await assert.rejects(call('remove', sofa, 'back'), /只读/);
  await assert.rejects(call('import', sofa, 'front'), /自定义底图/);
  await library.remove(sofa, 'back');
  assert.equal(library.items(), items);
  assert.equal(fs.existsSync(dest), false);
});

test('a custom pair shadows all bundled layers and removing it restores the pack without losing saved settings', async t => {
  const { call, write, dialog, library, dest, bundle, store } = setup(t, undefined, pack);
  const item = (lib = library) => lib.items().find(row => row.id === sofa);
  const original = item();
  const front = write(sofa + '.front.png', png(2, 23));
  await assert.rejects(library.put(sofa, 'front', front), /先导入底图/);
  const { review } = await call('folder');
  assert.match(review.rows[0].error, /缺少底图/);
  dialog.source = write('custom.png');
  const back = (await call('import', sofa, 'back')).review;
  await call('confirm', back.token, selected(back));
  assert.equal(item().source, 'custom');
  assert.equal(item().hasBuiltin, true);
  assert.equal(item().front, '');
  assert.equal(item().seat, Furniture.profile(original).seat);
  assert.equal(item().suggestions, undefined);
  assert.deepEqual(Furniture.slots({ ...item(), seats: 1 }), [.5]);
  assert.equal((await library.response(new URL(original.front))).status, 404);
  assert.equal((await library.response(new URL(original.back))).status, 404);
  dialog.source = front;
  const pending = (await call('import', sofa, 'front')).review;
  await call('confirm', pending.token, selected(pending));
  const custom = item();
  assert.ok(custom.front);
  const customResponse = await library.response(new URL(custom.front));
  assert.equal(customResponse.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await customResponse.arrayBuffer()), png(2, 23));
  const restarted = new FurnitureLibrary(dest, undefined, undefined, bundle);
  assert.equal(item(restarted).source, 'custom');
  assert.ok(item(restarted).front);
  await call('remove', sofa, 'front');
  assert.equal(item().front, '');
  await library.put(sofa, 'front', front);
  store.update({ furnitureDefaults: { sit: sofa }, furnitureRoom: {
    favorites: [sofa], placements: [{ id: sofa, key: 'one' }], tuning: [{ id: sofa, seat: .79, verified: true }],
  } });
  const result = await call('remove', sofa, 'back');
  assert.match(result.message, /已恢复内置图/);
  assert.match(dialog.options.detail, /全局.*\n桌面有 1.*\n将恢复内置图片/);
  assert.deepEqual(item(), original);
  assert.equal((await library.response(new URL(custom.back))).status, 404);
  assert.equal((await library.response(new URL(original.front))).status, 200);
  const room = store.data.furnitureRoom;
  assert.deepEqual(room.tuning, [{ id: sofa, seat: .79, verified: false }]);
  assert.equal(Furniture.item(item(), room).seat, .79);
  assert.deepEqual(room.favorites, [sofa]);
  assert.equal(room.placements[0].key, 'one');
  assert.equal(store.data.furnitureDefaults.sit, sofa);
  assert.deepEqual(fs.readdirSync(dest), []);
  assert.deepEqual(fs.readFileSync(path.join(bundle, sofa + '.front.webp')), builtinFront);
  assert.deepEqual(fs.readFileSync(front), png(2, 23));
});

test('restoration checks both bundled images before touching custom files or verification flags', async t => {
  const { call, write, library, store, bundle, dest } = setup(t, undefined, pack);
  const back = path.join(bundle, sofa + '.back.webp');
  const front = path.join(bundle, sofa + '.front.webp');
  const damaged = Buffer.from(builtinBack);
  damaged.writeUInt32LE(16, 16); // Trailing data invisible to the startup header probe.
  fs.writeFileSync(back, damaged);
  library.scan();
  assert.equal(library.items().find(row => row.id === sofa).source, 'builtin');
  await library.put(sofa, 'back', write('own.png'));
  await library.put(sofa, 'front', write('own-front.png', png(2, 71)));
  store.update({ furnitureRoom: { tuning: [{ id: sofa, verified: true }] } });
  const check = async reason => {
    const before = library.items();
    await assert.rejects(call('remove', sofa, 'back'), reason);
    assert.equal(library.items(), before);
    assert.deepEqual(fs.readFileSync(path.join(dest, sofa + '.back')), png());
    assert.deepEqual(fs.readFileSync(path.join(dest, sofa + '.front')), png(2, 71));
    assert.equal(store.data.furnitureRoom.tuning[0].verified, true);
  };
  await check(/内置底图缺失或损坏.*已保留/);
  fs.writeFileSync(back, builtinBack);
  fs.unlinkSync(front);
  await check(/内置前层缺失或损坏.*已保留/);
  library.scan();
  await check(/内置前层缺失或损坏.*已保留/);
  fs.writeFileSync(front, webp);
  library.scan();
  await check(/内置前层缺失或损坏.*已保留/);
  fs.writeFileSync(front, builtinFront);
  library.scan();
  library.decodePng = () => { throw new Error('WebP passed to PNG decoder'); };
  library.decodeWebP = async bytes => !bytes.equals(builtinFront);
  await check(/内置前层缺失或损坏.*已保留/);
  const decoded = [];
  library.decodeWebP = async (bytes, info) => {
    assert.deepEqual(info, { type: 'image/webp', w: 2, h: 1 });
    decoded.push(bytes);
    return true;
  };
  assert.equal((await call('remove', sofa, 'back')).message, '已恢复内置图');
  assert.deepEqual(decoded, [builtinBack, builtinFront]);
  assert.equal(store.data.furnitureRoom.tuning[0].verified, false);
});

test('a locked custom layer rolls back removal of the whole pair and leaves the same URLs usable', async t => {
  const { call, write, library, dest } = setup(t, undefined, pack);
  await library.put(sofa, 'back', write('own.png'));
  await library.put(sofa, 'front', write('own-front.png', png(2, 72)));
  const before = library.items();
  const row = before.find(item => item.id === sofa);
  const files = ['back', 'front'].map(layer => path.join(dest, sofa + '.' + layer));
  const { rename, rm } = fs.promises;
  let locked;
  const denyLock = file => {
    if (locked === file) throw Object.assign(new Error('locked'), { code: 'EPERM' });
  };
  t.mock.method(fs.promises, 'rename', (from, to) => { denyLock(from); return rename(from, to); });
  t.mock.method(fs.promises, 'rm', (file, opts) => { denyLock(file); return rm(file, opts); });
  for (locked of files) {
    await assert.rejects(call('remove', sofa, 'back'), /权限/);
    assert.equal(library.items(), before);
    assert.deepEqual(fs.readdirSync(dest).sort(), files.map(file => path.basename(file)));
    assert.deepEqual(fs.readFileSync(files[0]), png());
    assert.deepEqual(fs.readFileSync(files[1]), png(2, 72));
    assert.equal((await library.response(new URL(row.back))).status, 200);
    assert.equal((await library.response(new URL(row.front))).status, 200);
  }
  locked = undefined;
  assert.equal((await call('remove', sofa, 'back')).message, '已恢复内置图');
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('missing or unreadable pack metadata keeps preexisting custom files available', async t => {
  const { library, bundle, write, dest } = setup(t, undefined, pack);
  await library.put(chair, 'back', write('own.png'));
  const manifest = path.join(bundle, 'manifest.json');
  for (const text of ['{', '{"version":2,"items":[]}', null]) {
    if (text) fs.writeFileSync(manifest, text);
    else fs.unlinkSync(manifest);
    library.scan();
    assert.equal(library.items().some(row => row.hasBuiltin), false);
    assert.equal(library.items().find(row => row.id === chair).source, 'custom');
    assert.deepEqual(fs.readFileSync(path.join(dest, chair + '.back')), png());
  }
});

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
