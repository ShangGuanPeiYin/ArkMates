// The 3.8 update cache interleaves bones, IK and other constraints. Preserve
// that order and the applied-transform fields consumed by subsequent entries.
import { Bone } from '../node_modules/@pixi-spine/runtime-3.8/lib/core/Bone.mjs';
import { MathUtils, TransformMode } from '@pixi-spine/base';

function applied(b) {
  b.ax=b.x; b.ay=b.y; b.arotation=b.rotation;
  b.ascaleX=b.scaleX; b.ascaleY=b.scaleY;
  b.ashearX=b.shearX; b.ashearY=b.shearY;
  b.appliedValid=true;
}
export function world(skeleton) {
  if (!(skeleton.bones[0] instanceof Bone)) return skeleton.updateWorldTransform();
  const reset=skeleton.updateCacheReset, order=skeleton._updateCache;
  for(let i=0;i<reset.length;i++) applied(reset[i]);
  const rad=MathUtils.degRad;
  for(let i=0;i<order.length;i++) {
    const b=order[i];
    if(!(b instanceof Bone) || !b.parent || b.data.transformMode!==TransformMode.Normal) {
      b.update();
      continue;
    }
    applied(b);
    const p=b.parent.matrix, m=b.matrix;
    const rx=(b.rotation+b.shearX)*rad, ry=(b.rotation+90+b.shearY)*rad;
    const ax=Math.cos(rx)*b.scaleX, ay=Math.sin(rx)*b.scaleX;
    const bx=Math.cos(ry)*b.scaleY, by=Math.sin(ry)*b.scaleY;
    m.tx=p.a*b.x+p.c*b.y+p.tx;
    m.ty=p.b*b.x+p.d*b.y+p.ty;
    m.a=p.a*ax+p.c*ay; m.b=p.b*ax+p.d*ay;
    m.c=p.a*bx+p.c*by; m.d=p.b*bx+p.d*by;
  }
}
