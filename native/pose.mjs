// No DOM/WebGL renderer. Reuse the locked Pixi Spine parser, slot transforms,
// atlas rotation, mesh deformation and animation state in Windows JSRT.
import { Spine } from '../node_modules/@pixi-spine/loader-uni/lib/Spine.mjs';
import { SpineLoader } from '../node_modules/@pixi-spine/loader-uni/lib/SpineLoader.mjs';
import { TextureAtlas } from '@pixi-spine/base';
import { BaseTexture, Texture, TextureMatrix, utils } from '@pixi/core';

Object.defineProperty(Texture, 'WHITE', { value: new Texture(new BaseTexture(null, {width: 1, height: 1})) });
const actors = [];
// Match AssetCatalog.defaultPma and its per-page override for ArkUnpacker.
export function libraryPma(index) {
  try {
    const raw = JSON.parse(index.replace(/^\uFEFF/, ''));
    const desc = String(raw.gameDataVersionDescription || '').replace(/\s+/g,' ');
    const date = /\bDate:\s*(\d{4}-\d{2}-\d{2})\b/i.exec(desc);
    return Array.isArray(raw.arkPetsCompatibility) && /\bProducer:\s*ArkUnpacker\b/i.test(desc)
      && date && date[1] >= '2025-03-01' ? 1 : 0;
  } catch (_) { return 0; }
}
export function load(text, data, defaultPma) {
  if (defaultPma) {
    text = text.replace(/\r\n/g,'\n').replace(/^([^\n:]+\.png)\n((?:[ \t]*[\w-]+:[^\n]*\n)*)/gim,
      (all, name, headers) => /^[ \t]*pma:/im.test(headers) ? all : name+'\npma: true\n'+headers);
  }
  const atlas = new TextureAtlas(text, (_, ready) => ready(new BaseTexture()));
  atlas.pages.forEach((page, i) => {
    if (!page.baseTexture.valid) throw Error('Missing atlas dimensions');
    page.baseTexture.pageIndex = i;
  });
  const loader = new SpineLoader();
  const json = typeof data === 'string';
  const parser = json ? loader.createJsonParser() : loader.createBinaryParser();
  const model = new Spine(parser.readSkeletonData(atlas, json ? JSON.parse(data) : new Uint8Array(data)));
  model.autoUpdate = false;
  model.position.set(180, 396);
  const names = model.spineData.animations.map(a => a.name);
  function find(list) {
    for (const partial of [false, true]) {
      for (const key of list) {
        const name = names.find(n => partial ? n.toLowerCase().includes(key) : n.toLowerCase() === key);
        if (name) return name;
      }
    }
    return names[0];
  }
  const idle = find(['relax', 'idle', 'default', 'stand']);
  const move = find(['move', 'walk', 'run']);
  const interact = find(['interact', 'special', 'attack', 'skill']);
  model.state.setAnimation(0, idle, true);
  model.update(0);
  actors.push({model, atlas, idle, interact, move});
  return atlas.pages.length;
}
export function release() {
  actors.length = 0;
}
export function page(id, index) {
  const p = actors[id].atlas.pages[index];
  return (p.pma ? '1' : '0') + p.name;
}
export function action(id, kind, walking) {
  const a = actors[id];
  const once = kind === 1;
  a.model.state.setAnimation(0, once ? a.interact : kind === 2 ? a.move : a.idle, !once);
  if (once) a.model.state.addAnimation(0, walking ? a.move : a.idle, true, 0);
}

export function track(id) {
  const actor = actors[id], entry = actor.model.state.tracks[0];
  return !entry.loop ? 1 : entry.animation.name === actor.move ? 2 : 0;
}

// Each packet has a fixed 12-float header followed by position pairs,
// cached UVs (except masks), and indices. Native code expands triangles.
let buffer = new Float32Array(32768);
let cursor;
function packet(page, mode, xy, uv, indices, tint, alpha, m) {
  const count = xy ? xy.length : 0, n = indices ? indices.length : 0;
  if (uv && uv.length !== count) throw Error('Invalid texture coordinates');
  const need = cursor + 12 + count + (uv ? count : 0) + n;
  if (need > buffer.length) {
    if (need > 8388608) throw Error('Pose too large');
    const next = new Float32Array(need * 2);
    next.set(buffer);
    buffer = next;
  }
  const p = buffer;
  let k = cursor;
  p[k++] = page; p[k++] = mode;
  p[k++] = count; p[k++] = n;
  p[k++] = tint; p[k++] = alpha;
  p[k++] = m.a; p[k++] = m.b; p[k++] = m.c;
  p[k++] = m.d; p[k++] = m.tx; p[k++] = m.ty;
  if (count) {
    p.set(xy,k);
    if (uv) p.set(uv,k+count);
    p.set(indices,need-n);
  }
  cursor = need;
}
// Keep Spine timeline evaluation, IK, mesh skinning and clipping in the
// original runtime. Skip rebuilding a Pixi display tree just to export it.
const quad = new Uint16Array([0,1,2,0,2,3]);
const geometries = new WeakMap();
function geometry(model, att) {
  const region = att.region;
  let entry = geometries.get(att);
  if (entry && entry.region === region) return entry;
  const texture = region.texture;
  const page = texture.baseTexture.pageIndex;
  if (att.type === 0) {
    // Use Pixi's actual anchor, trim and atlas rotation implementation once
    // in bone-local coordinates; only the bone matrix varies between frames.
    const sprite = model.newSprite(texture);
    sprite.anchor.set(.5);
    model.setSpriteRegion(att, sprite, region);
    const parent = sprite.enableTempParent();
    sprite.updateTransform();
    sprite.disableTempParent(parent);
    sprite.calculateVertices();
    entry = {region, page, xy:sprite.vertexData, uv:sprite.uvs, indices:quad};
    sprite.destroy();
  } else {
    const matrix = new TextureMatrix(texture);
    matrix.update();
    const uv = matrix.multiplyUvs(att.regionUVs, new Float32Array(att.regionUVs.length));
    entry = {region, page, xy:new Float32Array(uv.length), uv, indices:att.triangles};
  }
  geometries.set(att,entry);
  return entry;
}
const matrix = {a:0,b:0,c:0,d:0,tx:0,ty:0};
function slots(model, scale, opacity) {
  const order = model.skeleton.drawOrder;
  const sx = scale*.62, sy = Math.abs(sx);
  let clip = null;
  for (let i=0; i<order.length; ++i) {
    const slot = order[i], att = slot.getAttachment();
    if (att && att.sequence) att.sequence.apply(slot,att);
    if (att && att.type === 6) {
      clip = att;
      const points = new Array(att.worldVerticesLength);
      att.computeWorldVertices(slot, 0, points.length, points, 0, 2);
      const triangles = utils.earcut(points);
      matrix.a=sx; matrix.b=matrix.c=0; matrix.d=sy; matrix.tx=180; matrix.ty=396;
      packet(0,4,points,null,triangles,0,0,matrix);
      continue;
    }
    if (att && (att.type===0 || att.type===2) && att.region && slot.color.a*att.color.a>0) {
      const part = geometry(model,att);
      if (att.type===0) {
        const m=slot.bone.matrix;
        matrix.a=m.a*sx; matrix.c=m.c*sx; matrix.tx=m.tx*sx+180;
        matrix.b=m.b*sy; matrix.d=m.d*sy; matrix.ty=m.ty*sy+396;
      } else {
        att.computeWorldVerticesOld(slot,part.xy);
        matrix.a=sx; matrix.b=matrix.c=0; matrix.d=sy; matrix.tx=180; matrix.ty=396;
      }
      const c=slot.color, a=att.color;
      const tint=(Math.fround(c.r*a.r)*255<<16) | (Math.fround(c.g*a.g)*255<<8) | (Math.fround(c.b*a.b)*255|0);
      if (slot.blendMode>3) throw Error('Unknown Spine blend mode');
      packet(part.page,slot.blendMode,part.xy,part.uv,part.indices,tint,c.a*a.a*opacity,matrix);
    }
    if (clip && clip.endSlot===slot.data) {
      clip=null;
      packet(0,5,null,null,null,0,0,matrix);
    }
  }
  if (clip) packet(0,5,null,null,null,0,0,matrix);
}
let mark;
export function instrument(callback) { mark = callback; }
export function advance(id, dt) {
  const model = actors[id].model;
  model.state.update(dt);
  model.state.apply(model.skeleton);
  if (mark) mark();
  model.skeleton.updateWorldTransform();
  if (mark) mark();
  return model;
}
export function frame(id, dt, scale, opacity) {
  const model = advance(id,dt);
  cursor = 1;
  slots(model,scale,opacity);
  buffer[0] = cursor;
  return buffer;
}
