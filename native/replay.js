// The original petScene schedules its own next frame. Substitute only the
// clock so that gl.readPixels happens in the same task as the rendered frame.
async function replay() {
  const cfg=await bench.config();
  const acquire=createModelCache(PIXI.Assets);
  const scene=createPetScene(360,420);
  const info={pma:cfg.pma,dpr:devicePixelRatio,frames:[],models:[]};
  if (devicePixelRatio!==cfg.dpr) throw Error('Unexpected device scale '+devicePixelRatio);
  let pending;
  const realRAF=window.requestAnimationFrame;
  function schedule(fn) { pending=fn; return 1; }
  async function actor(index,x,y=0) {
    const root=document.createElement('div');
    root.style.top=y+'px';
    document.body.appendChild(root);
    const layer=scene.add({root,stageWrap:root,separate:()=>false,animating:()=>false});
    layer.x=x;
    const {resource}=await acquire(cfg.urls[index]);
    renderQuality.applySpineTextureClarity(resource,PIXI);
    const model=new PIXI.spine.Spine(resource.spineData);
    model.autoUpdate=false;
    model.position.set(180,396);
    model.scale.set(cfg.scale*.62,Math.abs(cfg.scale)*.62);
    model.alpha=cfg.opacity;
    const names=resolveAnimations(model);
    model.state.setAnimation(0,names.idle,true);
    model.update(0);
    if(cfg.action) {
      model.state.setAnimation(0,cfg.action===2?names.move:names.interact,cfg.action===2);
      if(cfg.action===1) model.state.addAnimation(0,names.idle,true,0);
    }
    layer.stage.addChild(model);
    window.requestAnimationFrame=schedule;
    layer.start();
    window.requestAnimationFrame=realRAF;
    info.models.push({index,names});
    return {model,layer};
  }
  function draw(actors,dt) {
    for (const a of actors) a.model.update(dt);
    window.requestAnimationFrame=schedule;
    pending(performance.now());
    window.requestAnimationFrame=realRAF;
  }
  function context() {
    const canvas=document.querySelector('canvas');
    const gl=canvas.getContext('webgl2');
    if(!gl) throw Error('WebGL 2 required');
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    info.gpu=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
    info.msaa=gl.getParameter(gl.SAMPLES);
    if(info.msaa!==4 || /swiftshader/i.test(info.gpu)) throw Error('Incompatible GPU '+JSON.stringify(info));
    return gl;
  }
  if (!cfg.frames) {
    for(let index=0;index<cfg.urls.length;index++) {
      const a=await actor(index,0);
      for(let step=0;step<cfg.steps;step++) draw([a],cfg.seconds/cfg.steps);
      const gl=context(), w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      const src=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,src);
      const res=renderQuality.computeRenderResolution(cfg.dpr);
      const width=Math.round(360*res),height=Math.round(420*res);
      const left=Math.round((a.layer.extent.left||0)*res);
      const dst=new Uint8Array(width*height*4);
      for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
        const j=((height-1-y)*width+left+x)*4,i=(y*w+x)*4;
        dst[j]=src[i+2];dst[j+1]=src[i+1];dst[j+2]=src[i];dst[j+3]=src[i+3];
      }
      info.models[index].extent=a.layer.extent;
      await bench.save(index,dst);
      a.layer.stop();
      a.layer.root.remove();
    }
  } else {
    const actors=[];
    for(let i=0;i<cfg.count;i++) actors.push(await actor(i%cfg.urls.length,(i%6)*360,Math.floor(i/6)*420));
    draw(actors,0);
    info.first=Date.now();
    const gl=context();
    bench.first();
    const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const queries=[];
    info.gpuTimer=!!timer;
    info.scheduler="Win32 waitable timer via main process worker";

    for(let i=0;i<cfg.frames+cfg.warmup;i++) {
      if(i===cfg.warmup) bench.sample('start');
      await bench.next();
      const start=performance.now();
      const q=timer && gl.createQuery();
      if(q) gl.beginQuery(timer.TIME_ELAPSED_EXT,q);
      draw(actors,1/cfg.fps);
      if(q) gl.endQuery(timer.TIME_ELAPSED_EXT);
      gl.flush();
      const submit=performance.now()-start;
      if(q) queries.push(q);
      info.frames.push({start,submit,gpu:null});
    }
    info.end=Date.now();
    bench.sample('end');
    // The last draw is still current in this task. Read each actor cell
    // outside the timed interval so a clipped wide scene cannot pass.
    const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
    info.output=[width,height];
    const cols=Math.min(6,cfg.count);
    const top=parseFloat(gl.canvas.style.top)||0;
    if(cfg.count>1 && width!==Math.round(cols*360*cfg.dpr))
      throw Error('Clipped or non-composite scene: '+width+' for '+cfg.count+' actors');
    const pixels=new Uint8Array(width*height*4);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    info.covered=actors.map((_,i)=>{
      let count=0;
      const col=i%cols, row=Math.floor(i/cols);
      const y0=cfg.count===1?0:Math.max(0,height-Math.round(((row+1)*420-top)*cfg.dpr));
      const y1=cfg.count===1?height:Math.min(height,height-Math.round((row*420-top)*cfg.dpr));
      for(let y=y0;y<y1;y++)
        for(let x=col*width/cols;x<(col+1)*width/cols;x++)
          if(pixels[4*(y*width+x)+3]) count++;
      if (!count) throw Error('Missing output for actor '+i);
      return count;
    });
    info.extents=actors.map(a=>a.layer.extent);
    if(timer) {
      await new Promise(resolve=>setTimeout(resolve,150));
      const disjoint=gl.getParameter(timer.GPU_DISJOINT_EXT);
      queries.forEach((q,i)=>{
        if (!disjoint && gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))
          info.frames[i].gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
        gl.deleteQuery(q);
      });
    }
  }
  bench.finish(info);
}
replay().catch(e=>bench.finish({error:String(e)+' '+e.stack}));
