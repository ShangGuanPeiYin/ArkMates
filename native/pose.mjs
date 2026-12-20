// No DOM/WebGL renderer. Reuse the locked Pixi Spine parser, slot transforms,
// atlas rotation, mesh deformation and animation state in Windows JSRT.
import resolveAnimations from '../src/renderer/resolveAnimations.js';
import { MeshAttachment } from '../node_modules/@pixi-spine/runtime-3.8/lib/core/attachments/MeshAttachment.mjs';
import { applyTracks } from './timelines.mjs';
export { bindTracks } from './timelines.mjs';
import { world } from './world.mjs';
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
export function load(text, data, defaultPma, index=-1) {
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
  // The drawing path visits slots directly. Avoid retaining a duplicate
  // Pixi Container/SimpleMesh/Graphics tree for every actor.
  const spineData=parser.readSkeletonData(atlas, json ? JSON.parse(data) : new Uint8Array(data));
  const model=Object.create(Spine.prototype);
  model.spineData=spineData;
  model.createSkeleton(spineData);
  const animation=resolveAnimations({skeleton:{data:model.spineData}});
  const idle=animation.idle, move=animation.move || idle;
  const interact=animation.interact || idle, special=animation.special;
  // Resolve against every clip before releasing animation data that cannot
  // be addressed by this host's four commands. Asset files stay untouched.
  const playable=new Set([idle,interact,move,special]);
  spineData.animations=spineData.animations.filter(clip=>playable.has(clip.name));
  if (idle) model.state.setAnimation(0, idle, true);
  model.state.update(0);
  model.state.apply(model.skeleton);
  model.skeleton.updateWorldTransform();
  const actor={model,atlas,idle,interact,move,special};
  if(index<0) actors.push(actor);
  else actors[index]=actor;
  return atlas.pages.length;
}
// Warm motion on a throwaway skeleton. It shares immutable skeleton data
// and attachment caches but does not advance the actual actor or its track.
export function warmMovement(id) {
  const actor=actors[id];
  if(!actor.move || actor.move===actor.idle || !actor.model.spineData.version.startsWith('3.8.')) return;
  const model=Object.create(Spine.prototype);
  model.spineData=actor.model.spineData;
  model.createSkeleton(model.spineData);
  const spare=actors.length;
  actors.push({model,move:actor.move,idle:actor.idle});
  try {
    if(actor.idle) model.state.setAnimation(0,actor.idle,true);
    model.state.update(0);
    model.state.apply(model.skeleton);
    model.skeleton.updateWorldTransform();
    // A live model initially has its rest track. The transition itself
    // compiles mixing and property-ID tables absent on a bare move track.
    for(const kind of [0,2,0,2]) {
      action(spare,kind,0);
      frame(spare,0,.75,1,false);
      for(let i=0;i<3;++i) frame(spare,1/165,.75,1,false);
    }
  } finally {
    actors.pop();
  }
}
export function removeActor(id) {
  actors[id]=null;
}
export function release() {
  actors.length = 0;
}
export function page(id, index) {
  const p = actors[id].atlas.pages[index];
  return (p.pma ? '1' : '0') + p.name;
}
export function describe(id) {
  const a=actors[id];
  return JSON.stringify({idle:a.idle,move:a.move,interact:a.interact,special:a.special});
}
export function action(id, kind, walking) {
  const a = actors[id];
  const once = kind === 1 || kind === 3;
  const special = kind===3 && a.special;
  const name=special || (once ? a.interact : kind === 2 ? a.move : a.idle);
  if (!name) {
    a.model.state.clearTrack(0);
    a.model.skeleton.setToSetupPose();
    return;
  }
  a.model.state.setAnimation(0,name,!once);
  if (once) {
    const next=walking ? a.move : a.idle;
    if(next) a.model.state.addAnimation(0,next,true,0);
    else a.model.state.addEmptyAnimation(0,0,0);
  }
}

export function track(id) {
  const actor = actors[id], entry = actor.model.state.tracks[0];
  if(!entry) return 0;
  return !entry.loop ? 1 : actor.move!==actor.idle && entry.animation.name === actor.move ? 2 : 0;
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
// Use the original runtime for constraints, clipping and unsupported meshes.
// Export directly instead of rebuilding a Pixi display tree.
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
    entry = {region, page, xy:new Float32Array(uv.length), uv, indices:new Float32Array(att.triangles)};
    if (att instanceof MeshAttachment && att.bones && att.vertices instanceof Float32Array &&
        att.worldVerticesLength===uv.length && att.bones.every(i=>Number.isInteger(i) && i>=0 && i<=0xffffffff)) {
      entry.bones=new Uint32Array(att.bones);
      entry.deform=null;
    }
  }
  geometries.set(att,entry);
  return entry;
}
let skin;
export function bindSkin(callback) { skin=callback; }
const empty=new Float64Array(0);
const transformBuffers=new WeakMap();
function matrices(bones) {
  let transforms=transformBuffers.get(bones);
  if (!transforms || transforms.length!==bones.length*6) {
    transforms=new Float64Array(bones.length*6);
    transformBuffers.set(bones,transforms);
  }
  for (let i=0,k=0;i<bones.length;i++,k+=6) {
    const m=bones[i].matrix;
    transforms[k]=m.a; transforms[k+1]=m.b;
    transforms[k+2]=m.c; transforms[k+3]=m.d;
    transforms[k+4]=m.tx; transforms[k+5]=m.ty;
  }
  return transforms;
}
function weighted(part,slot,att,bones) {
  let deform=empty;
  if (slot.deform.length) {
    if (!part.deform || part.deform.length!==slot.deform.length)
      part.deform=new Float64Array(slot.deform.length);
    deform=part.deform;
    deform.set(slot.deform);
  }
  return skin(bones,part.bones,att.vertices,deform,part.xy);
}
const matrix = {a:0,b:0,c:0,d:0,tx:0,ty:0};
function slots(model, scale, opacity, reference) {
  const order = model.skeleton.drawOrder;
  const sx = scale*.62, sy = Math.abs(sx);
  let clip = null, bones = null;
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
        if (mark) mark(true);
        if (reference || !skin || !part.bones ||
            !weighted(part,slot,att,bones || (bones=matrices(model.skeleton.bones))))
          att.computeWorldVerticesOld(slot,part.xy);
        if (mark) mark(false);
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
// Reuse the UV and triangle stream while draw order and attachments match.
// Rebuild through the ordinary exporter on changes, unsupported layouts,
// mask topology changes, alpha crossings or invalid influence/deform streams.
let batchSkin;
export function bindBatch(callback) { batchSkin=callback; }
function compileSlots(model) {
  const order=model.skeleton.drawOrder;
  if (!batchSkin || order.length<16 || !model.spineData.version || !model.spineData.version.startsWith('3.8.')) return null;
  let h=1, influences=0, w=0, d=0, weighted=0;
  const entries=[],ends=[];
  let clip=null,last=0;
  // A mask end packet carries the transform of the preceding emitted
  // attachment. Record where to copy the live transform on every refresh.
  function endMask() {
    if(buffer[h+1]!==5 || buffer[h+2]!==0 || buffer[h+3]!==0) return false;
    ends.push({from:last,to:h});
    h+=12;
    clip=null;
    return true;
  }
  for (let i=0;i<order.length;i++) {
    const slot=order[i],att=slot.getAttachment();
    if(att && att.sequence) return null;
    const visible=!!(att && (att.type===0 || att.type===2) && att.region && slot.color.a*att.color.a>0);
    const item={slot,att,visible,h,region:att&&att.region,part:null,d,deforms:0};
    entries.push(item);
    if(att && att.type===6) {
      if(buffer[h+1]!==4 || buffer[h+2]!==att.worldVerticesLength) return null;
      clip=att;
      last=h;
      item.points=new Array(att.worldVerticesLength);
      h+=12+att.worldVerticesLength+buffer[h+3];
      continue;
    }
    if(visible) {
      const part=geometries.get(att);
      if(!part || buffer[h+2]!==part.xy.length || buffer[h+3]!==part.indices.length) return null;
      item.part=part;
      last=h;
      h+=12+part.xy.length*2+part.indices.length;
    }
    if(clip && clip.endSlot===slot.data && !endMask()) return null;
    const part=item.part;
    if(!part || !part.bones) continue;
    ++weighted;
    influences+=5+part.bones.length;
    w+=att.vertices.length;
    item.deforms=slot.deform.length;
    d+=item.deforms;
    if(w>8388608 || d>8388608 || influences>8388608) return null;
  }
  if(clip && !endMask()) return null;
  if(h!==cursor || weighted<8) return null;
  const layout=new Uint32Array(influences),weights=new Float32Array(w),deform=new Float64Array(d);
  let k=0,j=0;
  for(const {part,att,h,deforms} of entries) {
    if(!part || !part.bones) continue;
    layout[k++]=h+12; layout[k++]=part.xy.length;
    layout[k++]=part.bones.length; layout[k++]=att.vertices.length; layout[k++]=deforms;
    layout.set(part.bones,k); k+=part.bones.length;
    weights.set(att.vertices,j); j+=att.vertices.length;
  }
  return {layout,weights,deform,entries,ends,out:buffer.slice(0,cursor)};
}
function refreshSlots(model,plan,scale,opacity) {
  const {layout,weights,deform,entries,out}=plan;
  const order=model.skeleton.drawOrder,sx=scale*.62,sy=Math.abs(sx);
  if(order.length!==entries.length) return false;
  for(let i=0;i<entries.length;i++) {
    const record=entries[i],slot=order[i],att=slot.getAttachment();
    if(slot!==record.slot || att!==record.att || (att && att.region!==record.region)) return false;
    if(att && att.type===6) {
      // Clipping is dynamic. Always recompute the polygon and triangulate
      // in the original precision, even when the packet size is unchanged.
      const points=record.points,h=record.h;
      if(points.length!==att.worldVerticesLength) return false;
      att.computeWorldVertices(slot,0,points.length,points,0,2);
      const triangles=utils.earcut(points);
      if(triangles.length!==out[h+3]) return false;
      out.set(points,h+12);
      out.set(triangles,h+12+points.length);
      out[h+6]=sx; out[h+9]=sy;
      continue;
    }
    if(!att || !att.region || (att.type!==0 && att.type!==2)) continue;
    const alpha=slot.color.a*att.color.a;
    if((alpha>0)!==record.visible) return false;
    if(!record.visible) continue;
    const h=record.h,part=record.part;
    if(att.type===0) {
      const m=slot.bone.matrix;
      out[h+6]=m.a*sx; out[h+8]=m.c*sx; out[h+10]=m.tx*sx+180;
      out[h+7]=m.b*sy; out[h+9]=m.d*sy; out[h+11]=m.ty*sy+396;
    } else {
      if(part.bones) {
        if(record.deforms!==slot.deform.length) return false;
        if(record.deforms) deform.set(slot.deform,record.d);
      } else {
        att.computeWorldVerticesOld(slot,part.xy);
        out.set(part.xy,h+12);
      }
      out[h+6]=sx; out[h+9]=sy;
    }
    const c=slot.color,a=att.color;
    out[h+4]=(Math.fround(c.r*a.r)*255<<16) | (Math.fround(c.g*a.g)*255<<8) | (Math.fround(c.b*a.b)*255|0);
    out[h+5]=alpha*opacity;
  }
  for(let i=0;i<plan.ends.length;i++) {
    const end=plan.ends[i];
    for(let j=6;j<12;j++) out[end.to+j]=out[end.from+j];
  }
  return batchSkin(matrices(model.skeleton.bones),layout,weights,deform,out);
}
let mark;
export function instrument(callback) { mark = callback; }
export function advance(id, dt, reference) {
  const model = actors[id].model;
  model.state.update(dt);
  if (reference) model.state.apply(model.skeleton);
  else applyTracks(model.state,model.skeleton);
  if (mark) mark();
  if (reference) model.skeleton.updateWorldTransform();
  else world(model.skeleton);
  if (mark) mark();
  return model;
}
export function duration(id) {
  const entry=actors[id].model.state.tracks[0];
  return entry ? entry.animation.duration : 0;
}
export function frame(id, dt, scale, opacity, reference) {
  const model = advance(id,dt,reference);
  const actor=actors[id];
  if(!reference && actor.template) {
    if(refreshSlots(model,actor.template,scale,opacity)) return actor.template.out;
    actor.template=null;
    actor.retry=8;
  }
  cursor = 1;
  slots(model,scale,opacity,reference);
  buffer[0] = cursor;
  if(!reference && actor.template!==false) {
    if(actor.retry>0) actor.retry--;
    else actor.template=compileSlots(model) || false;
  }
  return buffer;
}
