const test=require('node:test');
const assert=require('node:assert/strict');

async function exercise(changes={}) {
  const spine=await import('../node_modules/@pixi-spine/runtime-3.8/lib/index.mjs');
  const {applyTracks,bindTracks}=await import('../native/timelines.mjs');
  // The only bone timeline has zero rotation, so all seven local values
  // stay at setup. The real native evaluator is tested in verify.cjs.
  bindTracks(()=>true);
  const data=new spine.SkeletonData();
  const root=new spine.BoneData(0,'root',null);
  data.bones.push(root);
  const skin=data.defaultSkin=new spine.Skin('base');
  const mesh=new spine.MeshAttachment('mesh');
  mesh.vertices=new Float32Array([0,0]);
  mesh.worldVerticesLength=2;
  skin.setAttachment(0,'mesh',mesh);
  data.skins.push(skin);
  data.slots.push(new spine.SlotData(0,'slot',root),new spine.SlotData(1,'other',root));
  data.slots[0].attachmentName='mesh';
  const rotation=new spine.RotateTimeline(1);
  rotation.boneIndex=0;
  rotation.setFrame(0,0,0);
  const attach=new spine.AttachmentTimeline(2);
  attach.slotIndex=0;
  attach.setFrame(0,0,'mesh');
  attach.setFrame(1,.5,changes.detach?null:'mesh');
  const deform=new spine.DeformTimeline(2);
  deform.slotIndex=0;
  deform.attachment=mesh;
  deform.setFrame(0,0,new Float32Array([2,3]));
  deform.setFrame(1,.5,new Float32Array([2,changes.delta?4:3]));
  if(changes.curve) deform.setCurve(0,.2,.1,.7,.9);
  const order=new spine.DrawOrderTimeline(2);
  order.setFrame(0,0,[1,0]);
  order.setFrame(1,.5,changes.order?[0,1]:[1,0]);
  const entries=[rotation,attach,deform,order];
  if(changes.duplicate) entries.push(attach);
  data.animations.push(new spine.Animation('idle',entries,1),
    new spine.Animation('reset',[rotation],1));
  const make=()=>({skeleton:new spine.Skeleton(data),state:new spine.AnimationState(new spine.AnimationStateData(data))});
  const fast=make(),ref=make();
  const snapshot=({state,skeleton})=>({
    order:skeleton.drawOrder.map(slot=>slot.data.name),
    mesh:skeleton.slots[0].getAttachment()?.name,
    deform:[...skeleton.slots[0].deform],
    marker:skeleton.slots[0].attachmentState,
    current:state.unkeyedState,
  });
  let used;
  const apply=fast.state.apply.bind(fast.state);
  fast.state.apply=skeleton=>{
    used=fast.state.tracks[0].animation.timelines.slice();
    return apply(skeleton);
  };
  let steady;
  for(const action of ['idle','reset','idle']) {
    for(const actor of [fast,ref]) actor.state.setAnimation(0,action,true);
    for(const dt of [0,0,.125,.25,.125,0,.375,.125,.25]) {
      fast.state.update(dt);
      ref.state.update(dt);
      applyTracks(fast.state,fast.skeleton);
      assert.equal(data.animations[0].timelines,entries);
      ref.state.apply(ref.skeleton);
      assert.deepEqual(snapshot(fast),snapshot(ref),action+' '+fast.state.tracks[0].trackTime);
      if(action==='idle' && fast.state.tracks[0].trackTime===.875) steady=used;
    }
  }
  return {attached:steady.includes(attach),deformed:steady.includes(deform),ordered:steady.includes(order)};
}

test('unmixed repeated slot keys reuse output across loops and refresh after changing track',async ()=>{
  assert.deepEqual(await exercise(),{attached:false,deformed:false,ordered:false});
});
test('changing attachment, deformation and draw order stay on the runtime path',async ()=>{
  assert.deepEqual(await exercise({detach:true,order:true}),{attached:true,deformed:true,ordered:true});
  assert((await exercise({delta:true})).deformed);
  assert((await exercise({curve:true})).deformed);
  assert((await exercise({duplicate:true})).attached);
});
