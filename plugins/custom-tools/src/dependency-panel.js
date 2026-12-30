import {dependencyView} from './dependency-view.js';

// The project check owns a separate session. Opening it never discards a
// character draft, and the retry action is only shown on the TestScene tab.
export function dependencyPanel(el,api,viewport,locate,restore){
  let session,previous=false,busy=false,drag;
  const panel=el.depPanel;
  const view=dependencyView(el,api,locate,()=>session,run,()=>{});
  function place(x,y){
    const w=Math.max(0,viewport.clientWidth-panel.offsetWidth),h=Math.max(0,viewport.clientHeight-panel.offsetHeight);
    panel.style.left=Math.max(0,Math.min(w,x??w/2))+'px';
    panel.style.top=Math.max(0,Math.min(h,y??h/2))+'px';
  }
  const resize=new ResizeObserver(()=>{if(!panel.hidden)place(panel.offsetLeft,panel.offsetTop);});
  resize.observe(viewport);
  el.depHandle.onpointerdown=e=>{
    if(e.target.closest('button'))return;
    drag=[e.clientX-panel.offsetLeft,e.clientY-panel.offsetTop];
    el.depHandle.setPointerCapture(e.pointerId);
  };
  el.depHandle.onpointermove=e=>{if(drag)place(e.clientX-drag[0],e.clientY-drag[1]);};
  el.depHandle.onlostpointercapture=()=>drag=null;
  async function run(s,work){
    if(busy||session!==s)return;
    busy=el.depBody.inert=el.depClose.disabled=el.depRescan.disabled=true;
    try{return {tone:'ok',text:await work({...s,cancelled:()=>session!==s})};}
    catch(e){return {tone:'bad',text:e.message};}
    finally{busy=el.depBody.inert=el.depClose.disabled=el.depRescan.disabled=false;}
  }
  function close(force=false){
    if(!session||(busy&&!force))return;
    session=null;view.reset();panel.hidden=true;
    if(previous&&!force){el.panel.hidden=false;restore();}
    previous=false;
  }
  el.depClose.onclick=()=>close();
  el.retryTest.onclick=()=>{
    if(busy||!session?.fromBuild||!api.same(session)||el.depRetry.hidden)return;
    close();el.testScene.click();
  };
  return {
    active:()=>!panel.hidden,
    open(draft,tool='generate',fromBuild=false){
      if(busy||session)return;
      const target=api.destination();
      if(!target)throw Error('请等待场景加载完成');
      previous=!el.panel.hidden;
      session={rows:[],...(previous?draft:null),context:target.key,tool,fromBuild};
      el.depContext.textContent=el.depContext.title=target.project+' #'+target.projectId+' / '+target.name+' #'+target.sceneId;
      el.panel.hidden=true;panel.hidden=false;
      place();el.depContent.scrollTop=0;
      view.scan();
    },
    close,
    dispose(){close(true);resize.disconnect();}
  };
}
