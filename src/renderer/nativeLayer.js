// The DOM continues to own HUD, guides, audio and mouse events. No Pixi
// renderer, model, ticker or canvas is created on this path.
function createNativePetLayer(options) {
  const bridge = window.nativePet;
  const { root, stageWrap, animating, beforeRender, onFailure } = options;
  const id = root.dataset.pet;
  let actor, active=false, disposed=false, queued=false, raf=0, x=0;
  let lastRect={x:0,y:0,width:360,height:420};
  function place() {
    queued=false;
    if (!actor || disposed) return;
    const rect=stageWrap.getBoundingClientRect();
    if (rect.width && rect.height)
      lastRect={x:rect.left,y:rect.top,width:rect.width,height:rect.height};
    bridge.place(id,actor.token,{ ...lastRect, dpi:Math.round(devicePixelRatio*96),
      scale:actor.size, opacity:actor.opacity, active:active && !root.hidden,
      sequence:actor.sequence, kind:actor.kind, speed:actor.state.timeScale });
  }
  function schedule() {
    if (!queued && !disposed) { queued=true; queueMicrotask(place); }
  }
  function tick(time) {
    raf=0;
    if (!active || disposed) return;
    beforeRender(time);
    schedule();
    if (animating() || stageWrap.classList.contains('pet-land')) animate();
  }
  function animate() {
    if (active && !disposed && !raf) raf=requestAnimationFrame(tick);
  }
  const observer=new MutationObserver(() => { schedule(); animate(); });
  observer.observe(root,{attributes:true,attributeFilter:['style','hidden']});
  observer.observe(stageWrap,{attributes:true,attributeFilter:['class']});
  const unpose=bridge.onPose((key,token,packet) => {
    if (!actor || key!==id || actor.token!==token || packet.sequence!==actor.sequence) return;
    actor.bounds=packet.bounds;
    actor.sampleScale=actor.size;
    root.dataset.nativeFrame=String(packet.frames);
    root.dataset.nativeTrack=String(packet.track);
    if (packet.track!==1 && (actor.kind===1 || actor.kind===3)) {
      const old=actor.state.tracks[0];
      actor.kind=0;
      actor.state.tracks[0]={ animation:{name:actor.animations.idle} };
      schedule();
      old.listener?.end?.();
    }
  });
  const unerror=bridge.onError((key,token,message) => {
    if (key!==id || token!==actor?.token) return;
    actor.bounds=[0,0,0,0];
    actor.state.tracks[0]?.listener?.end?.();
    onFailure(message);
  });
  async function acquire(assets) {
    const { token, bounds, animations }=await bridge.open(id,assets.id);
    const model={
      token,bounds,animations,kind:0,sequence:0,size:.75,opacity:1,sampleScale:.75,
      state:{ tracks:[], timeScale:1 },
      scale:{ set(v) { model.size=v/.62; schedule(); } },
      set alpha(v) { this.opacity=v; schedule(); },
      getBounds() {
        const [left,top,right,bottom]=this.bounds;
        if (!(right>left && bottom>top)) return {x:0,y:0,width:0,height:0};
        const dx=this.size/this.sampleScale,dy=Math.abs(dx);
        return { x:180+Math.min((left-180)*dx,(right-180)*dx),y:396+(top-396)*dy,
          width:(right-left)*dy,height:(bottom-top)*dy };
      },
      play(kind,name) {
        const old=this.state.tracks[0];
        const track={animation:{name}};
        this.state.tracks[0]=track;
        this.kind={idle:0,interact:1,move:2,special:3}[kind]??0;
        this.sequence++;
        schedule();
        old?.listener?.end?.();
        return track;
      },
      destroy() { if (actor===this) actor=null; },
    };
    return { nativeModel:model, release:()=>bridge.drop(id,token) };
  }
  return {
    acquire, animate, refresh:schedule,
    stage:{
      addChild(model) { actor=model; schedule(); },
      removeChild(model) { if (actor===model) actor=null; },
      resetBuffer:schedule,
    },
    get x() { return x; }, set x(v) { x=v; schedule(); },
    start(done) { active=true; schedule(); animate(); done?.(); },
    stop() { active=false; schedule(); },
    destroy() {
      disposed=true;
      observer.disconnect();
      cancelAnimationFrame(raf);
      unpose(); unerror();
      actor=null;
    },
  };
}
