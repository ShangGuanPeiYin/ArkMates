import { RotateTimeline, TranslateTimeline, ScaleTimeline, ShearTimeline,
  ColorTimeline, TwoColorTimeline, AttachmentTimeline, DeformTimeline, DrawOrderTimeline }
  from '../node_modules/@pixi-spine/runtime-3.8/lib/core/Animation.mjs';

// Limit the compact evaluator to the locked 3.8 timeline layout and the
// animation state's full-weight, unmixed first-track path.
const kinds=[RotateTimeline,TranslateTimeline,ScaleTimeline,ShearTimeline];
const plans=new WeakMap();
// This host never edits skins, attachment bindings or slot colors mid-track.
// After the first unmixed application, a sole constant slot writer is stable.
// Keep all writers for animated attachments or ambiguous deform chains.
const previous=new WeakMap();
// Repeated keys are common in exported clips. Compare the values once
// when compiling the animation. Keep curved deforms on the original path.
function sameRows(rows) {
  const first=rows[0];
  for(let i=1;i<rows.length;i++) {
    const row=rows[i];
    if(!first || !row) {
      if(first!==row) return false;
      continue;
    }
    if(first.length!==row.length) return false;
    for(let j=0;j<row.length;j++) if(!Object.is(row[j],first[j])) return false;
  }
  return true;
}
function constantDeform(t) {
  const {frames,curves,frameVertices}=t;
  if(frames.length===1) return true;
  if(frames.length!==frameVertices.length || curves.length!==19*(frames.length-1)) return false;
  for(let i=1;i<frames.length;i++) {
    const kind=curves[(i-1)*19];
    if((kind!==0 && kind!==1) || !(frames[i]>frames[i-1])) return false;
  }
  const first=frameVertices[0];
  return first && first.every(v=>Number.isFinite(v) && !Object.is(v,-0)) && sameRows(frameVertices);
}
function steadySlots(other) {
  const attachments=[], colors=[], deforms=[], current=[];
  for(const t of other) {
    const i=t.slotIndex;
    if(t instanceof AttachmentTimeline) attachments[i]=(attachments[i]||0)+1;
    if(t instanceof ColorTimeline || t instanceof TwoColorTimeline) colors[i]=(colors[i]||0)+1;
    if(t instanceof DeformTimeline) deforms[i]=(deforms[i]||0)+1;
  }
  const fixed=new Set();
  const singleOrder=other.filter(t=>t instanceof DrawOrderTimeline).length===1;
  for(const t of other) {
    if(t instanceof AttachmentTimeline && t.frames[0]<=0 && attachments[t.slotIndex]===1 &&
       t.attachmentNames.length===t.frames.length && t.attachmentNames.every(name=>name===t.attachmentNames[0]))
      fixed.add(t.slotIndex);
  }
  const dynamic=other.filter(t=>{
    const i=t.slotIndex;
    if(t instanceof AttachmentTimeline && fixed.has(i)) { current.push(i); return false; }
    if(t instanceof ColorTimeline && colors[i]===1 && t.frames.length===5 && t.frames[0]<=0) return false;
    if(t instanceof DeformTimeline && deforms[i]===1 && fixed.has(i) &&
       t.frames[0]<=0 && constantDeform(t)) return false;
    if(t instanceof DrawOrderTimeline && singleOrder && t.frames[0]<=0 &&
       t.drawOrders.length===t.frames.length && sameRows(t.drawOrders)) return false;
    return true;
  });
  return {current,dynamic};
}
function compile(animation,bones) {
  const other=[], batch=[];
  let length=0;
  for(const timeline of animation.timelines) {
    const kind=kinds.indexOf(timeline.constructor);
    if(kind<0) { other.push(timeline); continue; }
    const {frames,curves,boneIndex}=timeline;
    const count=frames.length/(kind===0?2:3);
    if(!Number.isInteger(count) || count<1 || curves.length!==19*(count-1) ||
       !(frames instanceof Float32Array && curves instanceof Float32Array) ||
       !Number.isInteger(boneIndex) || !bones[boneIndex]) return null;
    batch.push({kind,boneIndex,frames,curves,count});
    length+=3+frames.length+curves.length;
  }
  if(!length || length>8388608) return null;
  const keys=new Float32Array(length), locals=new Float64Array(15*bones.length);
  let j=0;
  for(const {kind,boneIndex,frames,curves,count} of batch) {
    keys[j++]=boneIndex; keys[j++]=kind; keys[j++]=count;
    keys.set(frames,j); j+=frames.length;
    keys.set(curves,j); j+=curves.length;
  }
  for(let i=0,k=0;i<bones.length;i++,k+=15) {
    const b=bones[i].data;
    locals[k]=b.rotation; locals[k+1]=b.x; locals[k+2]=b.y;
    locals[k+3]=b.scaleX; locals[k+4]=b.scaleY;
    locals[k+5]=b.shearX; locals[k+6]=b.shearY;
  }
  return {keys,locals,other,...steadySlots(other)};
}
let evaluate;
export function bindTracks(callback) { evaluate=callback; }
export function applyTracks(state,skeleton) {
  const entry=state.tracks[0];
  const last=previous.get(state);
  previous.set(state,null);
  if(!evaluate || state.tracks.length!==1 || !entry || entry.mixingFrom ||
     state.animationsChanged || entry.alpha!==1 || entry.delay>0 ||
     entry.trackTime>=entry.trackEnd) return state.apply(skeleton);
  const animation=entry.animation, bones=skeleton.bones;
  let plan=plans.get(animation);
  if(plan===undefined) {
    plan=compile(animation,bones);
    plans.set(animation,plan);
  }
  if(!plan) return state.apply(skeleton);
  const {keys,locals,other}=plan;
  // Only the seven local bone fields are cached. Non-bone timelines and
  // constraints in the locked runtime modify the applied fields, world
  // matrices or other objects. Refresh after any mix or change of track.
  if(last!==plan) for(let i=0,k=7;i<bones.length;i++,k+=15) {
    const b=bones[i];
    locals[k]=b.rotation; locals[k+1]=b.x; locals[k+2]=b.y;
    locals[k+3]=b.scaleX; locals[k+4]=b.scaleY;
    locals[k+5]=b.shearX; locals[k+6]=b.shearY;
    locals[k+7]=b.active?1:0;
  }
  if(!evaluate(keys,locals,entry.getAnimationTime())) return state.apply(skeleton);
  for(let i=0,k=7;i<bones.length;i++,k+=15) {
    const b=bones[i];
    b.rotation=locals[k]; b.x=locals[k+1]; b.y=locals[k+2];
    b.scaleX=locals[k+3]; b.scaleY=locals[k+4];
    b.shearX=locals[k+5]; b.shearY=locals[k+6];
  }
  // Remaining tracks target slots, constraints and events, independently
  // of the seven local bone fields. Keep their order and Spine's bookkeeping.
  const original=animation.timelines;
  const steady=last===plan && entry.getAnimationTime()>=0;
  if(steady) {
    for(let i=0;i<plan.current.length;i++) {
      const slot=skeleton.slots[plan.current[i]];
      if(slot.bone.active) slot.attachmentState=state.unkeyedState+state.constructor.CURRENT;
    }
  }
  animation.timelines=steady ? plan.dynamic : other;
  try {
    const applied=state.apply(skeleton);
    if(applied && entry.getAnimationTime()>=0) previous.set(state,plan);
    return applied;
  }
  finally { animation.timelines=original; }
}
