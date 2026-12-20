// The DOM continues to own HUD, guides, audio and mouse events. No Pixi
// renderer, model, ticker or canvas is created on this path.
// The D3D process observes Core Audio endpoint changes. If registration
// fails, restore the ordinary media device listener for this page.
const nativeDeviceWake = (() => {
  const listeners=new Set();
  let fallback=false;
  const wake=()=>{ for(const fn of listeners) fn(); };
  function configure(enabled) {
    const next=!enabled && listeners.size>0;
    if(next===fallback) return;
    fallback=next;
    if(next) navigator.mediaDevices?.addEventListener('devicechange',wake);
    else navigator.mediaDevices?.removeEventListener('devicechange',wake);
  }
  function subscribe(fn) {
    listeners.add(fn);
    return ()=>{listeners.delete(fn); if(!listeners.size) configure(true);};
  }
  return {configure,subscribe};
})();
const listenNativeLayer = (() => {
  const handlers=new Map();
  let stop;
  return (id,pose,error,status) => {
    if(!handlers.size) {
      const offPose=window.nativePet.onPoses(rows=>{
        for(const row of rows) handlers.get(row[0])?.pose(...row);
      });
      const offError=window.nativePet.onError((key,token,message)=>{
        handlers.get(key)?.error(key,token,message);
      });
      const offStatus=window.nativePet.onStatus((key,token,value)=>{
        handlers.get(key)?.status(key,token,value);
      });
      stop=()=>{offPose();offError();offStatus();};
    }
    handlers.set(id,{pose,error,status});
    return ()=>{
      handlers.delete(id);
      if(!handlers.size) {stop(); stop=null;}
    };
  };
})();
function createNativePetLayer(options) {
  const bridge = window.nativePet;
  const { root, stageWrap, animating, beforeRender, onFailure } = options;
  const id = root.dataset.pet;
  let actor, active=false, disposed=false, queued=false, raf=0, x=0;
  let lastPlacement;
  let lastRect={x:0,y:0,width:360,height:420};
  function place() {
    queued=false;
    if (!actor || disposed) return;
    const rect=stageWrap.getBoundingClientRect();
    if (rect.width && rect.height)
      lastRect={x:rect.left,y:rect.top,width:rect.width,height:rect.height};
    const next={ ...lastRect, dpi:Math.round(devicePixelRatio*96),
      scale:actor.size, opacity:actor.opacity, active:active && !root.hidden,
      sequence:actor.sequence, kind:actor.kind, speed:actor.state.timeScale };
    if(lastPlacement?.token===actor.token && Object.keys(next).every(key=>next[key]===lastPlacement[key])) return;
    lastPlacement={token:actor.token,...next};
    bridge.place(id,actor.token,next);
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
  const unlisten=listenNativeLayer(id,(key,token,packet) => {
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
  },(key,token,message) => {
    if (key!==id || token!==actor?.token) return;
    nativeDeviceWake.configure(false);
    actor.bounds=[0,0,0,0];
    actor.state.tracks[0]?.listener?.end?.();
    onFailure(message);
  },(key,token,status)=>{
    if(key!==id || token!==actor?.token) return;
    nativeDeviceWake.configure(status.audioWatch);
    if(!status.online) {
      actor.bounds=[0,0,0,0];
      delete root.dataset.nativeFrame;
      delete root.dataset.nativeTrack;
    }
  });
  async function acquire(assets) {
    const { token, bounds, animations, audioWatch }=await bridge.open(id,assets.id);
    nativeDeviceWake.configure(audioWatch);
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
      unlisten();
      actor=null;
    },
  };
}
