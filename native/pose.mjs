// No DOM/WebGL renderer. Reuse the locked Pixi Spine parser, slot transforms,
// atlas rotation, mesh deformation and animation state in Windows JSRT.
import { Spine } from '../node_modules/@pixi-spine/loader-uni/lib/Spine.mjs';
import { SpineLoader } from '../node_modules/@pixi-spine/loader-uni/lib/SpineLoader.mjs';
import { TextureAtlas } from '@pixi-spine/base';
import { BaseTexture, Texture, utils } from '@pixi/core';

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

// Shared scratch buffer. Record layout: [used floats], then runs of
// [atlas page, blend/stencil op, vertex count, (x,y,u,v,r,g,b,a)...].
let buffer = new Float32Array(32768);
let cursor, last;
function run(page, mode, count) {
  const need = cursor + 3 + 8 * count;
  if (need > buffer.length) {
    if (need > 8388608) throw Error('Pose too large');
    const next = new Float32Array(need * 2);
    next.set(buffer);
    buffer = next;
  }
  if (last && mode < 4 && buffer[last] === page && buffer[last+1] === mode) {
    buffer[last+2] += count;
  } else {
    last = cursor;
    buffer[cursor++] = page;
    buffer[cursor++] = mode;
    buffer[cursor++] = count;
  }
}
function emit(xy, uv, indices, tint, alpha, matrix) {
  const r = ((tint >> 16) & 255) / 255 * alpha;
  const g = ((tint >> 8) & 255) / 255 * alpha;
  const b = (tint & 255) / 255 * alpha;
  for (let i = 0; i < indices.length; i++) {
    const k = indices[i] * 2, x = xy[k], y = xy[k+1];
    buffer[cursor++] = matrix ? matrix.a*x + matrix.c*y + matrix.tx : x;
    buffer[cursor++] = matrix ? matrix.b*x + matrix.d*y + matrix.ty : y;
    buffer[cursor++] = uv ? uv[k] : 0;
    buffer[cursor++] = uv ? uv[k+1] : 0;
    buffer[cursor++] = r;
    buffer[cursor++] = g;
    buffer[cursor++] = b;
    buffer[cursor++] = alpha;
  }
}
function visit(node) {
  if (!node.visible || !node.renderable || node.worldAlpha <= 0) return;
  if (node.mask) {
    const polygon = node.mask.geometry.graphicsData[0].shape.points;
    const indices = utils.earcut(polygon);
    run(0, 4, indices.length);
    emit(polygon, null, indices, 0, 0, node.mask.worldTransform);
  }
  if (node.texture && node.calculateVertices) {
    if (node.geometry) {
      node.verticesBuffer.update();
      node.shader.uvMatrix.update();
      node.calculateUvs();
    }
    node.calculateVertices();
    const indices = node.geometry ? node.geometry.indexBuffer.data : node.indices;
    if (node.blendMode > 3) throw Error('Unknown Spine blend mode');
    run(node.texture.baseTexture.pageIndex, node.blendMode, indices.length);
    emit(node.vertexData, node.uvs, indices, node.tint, node.worldAlpha, null);
  }
  if (node.children) for (const child of node.children) visit(child);
  if (node.mask) run(0, 5, 0);
}
export function frame(id, dt, scale, opacity) {
  const model = actors[id].model;
  model.scale.set(scale * 0.62, Math.abs(scale) * 0.62);
  model.alpha = opacity;
  model.update(dt);
  const parent = model.enableTempParent();
  model.updateTransform();
  model.disableTempParent(parent);
  cursor = 1;
  last = 0;
  visit(model);
  buffer[0] = cursor;
  return buffer;
}
