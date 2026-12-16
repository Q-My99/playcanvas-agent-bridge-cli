// Include only in an internal test build. Call before loading a role, then
// pass its Model entity to attach(). No uploads or persistence.
module.exports=function beginMouthProbe(app,options={}){
  const now=options.now||Date.now;
  const start=now();
  const samples=new Float32Array(options.limit||18000);
  let model,first=null,last=null,n=0,active=0,activeTime=0,scriptTime=0;
  let driver,update,measured;
  const memory=()=>options.readMemory?options.readMemory():null;
  const before=memory();
  function frame(){
    if (!model || !model.enabled || !model.model?.meshInstances?.length) return;
    const time=now();
    if (first===null)first=time;
    if (last!==null && n<samples.length)samples[n++]=time-last;
    last=time;
  }
  function attach(entity){
    if (driver)throw Error('Already measuring');
    driver=entity.script?.ctMouthDriver;
    if (!driver?.bound || typeof driver.postUpdate!=='function')throw Error('ctMouthDriver not active');
    model=entity;
    update=driver.postUpdate;
    measured=function(dt){
      const a=now();
      update.call(this,dt);
      const elapsed=now()-a;
      scriptTime+=elapsed;
      if(this.slot?.isPlaying){active++;activeTime+=elapsed;}
    };
    driver.postUpdate=measured;
    app.on('frameend',frame);
  }
  function finish(){
    app.off('frameend',frame);
    if(driver?.postUpdate===measured)driver.postUpdate=update;
    const frames=Array.from(samples.subarray(0,n)).sort((a,b)=>a-b);
    const q=v=>n?frames[Math.floor((n-1)*v)]:null;
    return {mode:driver?.mouthDriveMode,hz:driver?.profile.hz,frames:n,
      firstReadyFrameMs:first===null?null:first-start,frameP50Ms:q(.5),frameP95Ms:q(.95),
      totalDriverMs:scriptTime,talkingFrames:active,driverMsPerTalkingFrame:active?activeTime/active:null,
      memoryBefore:before,memoryAfter:memory(),sampleLimitReached:n===samples.length};
  }
  return {attach,finish};
};
