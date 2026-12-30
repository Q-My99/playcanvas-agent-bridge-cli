import {buildTestScene} from './test-scene.js';
import {actionName,actionLabel} from './animation-names.js';
import {writeFace} from './write-face.js';
import {dependencyPanel} from './dependency-panel.js';
import css from './panel.css' with { type:'text' };
import { view, icon } from './view.js';
import { TEMPLATE_DIR, BASE, SHAPES, mapping, resolveRows, defaults, check, graphName, templateName, validName, facePolicy, facingYaw, modelRotation } from './core.js';
import {workflows,chooseWorkflow,needsReview,canExplain} from './workflow.js';
import {boundStates,completePairs,transitionErrors} from './transitions.js';
import {mountAnimInspector} from './anim-inspector.js';
import {eventView} from './event-view.js';
import {propView} from './prop-view.js';
import {mountTune} from './tune-view.js';
import {eventDefaults,eventErrors,addVariant,variantPlan} from './variants.js';
import { bridge } from './bridge.js';
import {summary} from './conflicts.js';
import {conflictView} from './conflict-view.js';
import {advanced,MODES,KIND,mouthConfig,modeOf,sourceFor} from './mouth.js';

function mount() {
  const config=window.config;
  if (!config?.project?.id || editor.isCodeEditor===true || !editor.api.globals.entities) return;
  const api=bridge(editor,pc,runtimeApp,config);
  plugin.handle?.('writeFace',params=>writeFace(editor,params));
  mountAnimInspector(editor,plugin);
  const viewport=editor.call('layout.viewport')?.dom;
  if (!viewport) return;
  const host=document.createElement('div');
  host.className='custom-tools-host';
  // Only static markup is parsed. Resource names always use textContent or value.
  host.innerHTML=view;
  const style=document.createElement('style');
  style.textContent=css;
  host.append(style);
  viewport.append(host);
  const el=Object.fromEntries([...host.querySelectorAll('[data-ui]')].map(x=>[x.dataset.ui,x]));
  const tuner=mountTune(host,editor,runtimeApp,api,el.panel,viewport);
  const eventFields=eventView(el,addOption,refresh);
  const globalEvents=new AbortController();
  let state=null, busy=false, disposed=false, drag=null, loading, result=null;
  let trackCheck,normalCheck,navigation;
  const renderConflicts=conflictView(el.conflicts,api,locate,refresh,text=>status(text,'bad'));
  async function runPanelTask(s,work,label='正在核对工程依赖…') {
    if(busy || disposed || s!==state)return;
    busy=true;el.body.inert=true;el.generate.disabled=el.close.disabled=el.cancel.disabled=true;
    status(label);
    try{
      const text=await work({...s,cancelled:()=>disposed||state!==s||!s.context});
      return {text,tone:'ok'};
    }catch(e){return {text:e.message,tone:'bad'};}
    finally{
      busy=false;el.body.inert=false;el.close.disabled=el.cancel.disabled=false;
      if(!disposed && state===s)refresh();
    }
  }
  const deps=dependencyPanel(el,api,viewport,locate,refresh);
  const propPanel=propView(el,api,()=>state,runPanelTask,locate,s=>{
    const current=api.scan(s.catalog.folder.id);
    s.catalog.propClips=current.propClips;
    for(const clip of current.propClips)s.catalog.byId.set(clip.id,clip);
    refreshCopies(s);
  });
  const tabs=[...el.nav.querySelectorAll('[data-tab]')];
  const panes=[...el.form.querySelectorAll('[data-pane]')];
  let page='person',issueTarget=null,flashTimer,marked;
  const offsets={};
  function showPage(key,reset=false){
    clearMark();
    if(!reset)offsets[page]=el.form.scrollTop;
    page=key;
    for(const pane of panes)pane.hidden=pane.dataset.pane!==key;
    for(const tab of tabs){
      const active=tab.dataset.tab===key;
      tab.tabIndex=active?0:-1;tab.setAttribute('aria-selected',String(active));
    }
    el.form.scrollTop=reset?0:offsets[key]||0;
  }
  tabs.forEach((tab,index)=>{
    tab.onclick=()=>showPage(tab.dataset.tab);
    tab.onkeydown=e=>{
      const next={ArrowRight:index+1,ArrowDown:index+1,ArrowLeft:index-1,ArrowUp:index-1,Home:0,End:tabs.length-1}[e.key];
      if(next===undefined)return;
      e.preventDefault();
      const t=tabs[(next+tabs.length)%tabs.length];t.click();t.focus();
    };
  });
  function clearMark(){
    clearTimeout(flashTimer);marked?.classList.remove('ct-flash');marked=null;
  }
  function jump(target){
    if(!target || busy || !el.review.hidden)return;
    if(target===el.depSummary){checkProject();return;}
    const pane=target.closest('[data-pane]');
    if(!pane)return;
    showPage(pane.dataset.pane);
    const details=target.closest('details');
    if(details)details.open=true;
    target.scrollIntoView({block:'nearest',inline:'nearest'});
    marked=target;
    target.classList.add('ct-flash');
    flashTimer=setTimeout(clearMark,1350);
    if(target.matches('input,button,select')&&!target.disabled) target.focus({preventScroll:true});
  }
  el.form.addEventListener('pointerdown',clearMark);
  el.form.addEventListener('input',clearMark);
  function markIssues(s,errors,conflicts,dependencyErrors){
    const problems=[];
    function add(target,text){problems.push({target,text});}
    if(!s.role.trim())add(el.role,'填写角色名称');
    if(!validName(s.name))add(el.name,'模板名只能使用英文字母和数字');
    if(!s.modelId || !s.catalog.models.some(x=>x.id===s.modelId))add(el.model,'选择主模型');
    else if(!s.confirmed)add(el.confirmBox,'确认主模型');
    if(s.shapeError)add(el.retry,'重新检测模型表情');
    if(!s.workflow && s.evidence)add(el.flow,'选择口型工作流');
    if(needsReview(s) && !s.artChecked)add(el.artReview,'核对面部表现');
    for(const error of dependencyErrors)add(el.depSummary,'工程依赖注入 · '+error);
    if(advanced(s)&&!s.hostReady)add(el.hostReady.closest('label'),'核实小程序宿主兼容性');
    if(s.trackError)add(el.retry,'重新检测动画');
    for (const name of ['pitch','yaw','roll','mouthScale','release']) {
      const field=el[name];
      if(!field.closest('[hidden]:not([data-pane])') && (!field.value || !field.validity.valid))
        add(field,'检查数值范围');
    }
    for (const label of [...el.params.children,...el.modelParams.children]){
      if(!label.hidden && errors.includes('参数无效 '+label.title)) add(label.querySelector('input'),'检查'+label.textContent);
    }
    for(const field of [el.blend,...el.blendRows.querySelectorAll('input')])
      if(!field.validity.valid || field===el.blend && !field.value)add(field,'检查过渡时间');
    if(transitionErrors(s).length&&!problems.some(p=>p.text==='检查过渡时间'))add(el.pairs,'检查过渡方向与时间');
    if(errors.some(e=>e.startsWith('navigator_')&&e.includes('目标已移除')))add(el.navRows,'检查导航事件');
    for(const issue of eventErrors(s))add(issue.startsWith('停音')?el.speechFields:issue.startsWith('讲解')?el.eventSources:el.customFields,issue);
    const seen=new Set();
    resolveRows(s.rows).forEach((row,i)=>{
      if(!row.id || !row.key || errors.some(e=>e.startsWith(row.key+' 组内')||e===row.key+' 请指定主动画') || seen.has(row.key) || !/^[\p{L}\p{N}_-]+$/u.test(row.key))
        add(el.rows.children[i],'检查动画 '+(row.key||'名称'));
      seen.add(row.key);
    });
    if(conflicts.length && (conflicts.some(a=>!s.choices[a.id])||errors.some(e=>/副本|重名|新名称|旧模板|已占用/.test(e))))
      add(el.conflicts,'处理同名资源');
    if(errors.length&&!problems.length)add(el.report,errors[0]);
    for(const tab of tabs){
      const n=problems.filter(p=>p.target.closest('[data-pane]')?.dataset.pane===tab.dataset.tab).length;
      const badge=tab.querySelector('.ct-count');
      badge.textContent=n;badge.hidden=!n;
      tab.title=n?n+' 项待处理':'';
    }
    issueTarget=errors.length?problems[0]?.target:el.report;
    return problems[0]?.text;
  }
  const staticDrops=[], rowDrops=[];
  function release(group) { for (const handle of group.splice(0)) handle?.destroy?.(); }
  function drop(ref,type,callback,group=staticDrops) {
    if (!ref || !editor.call('editor:dropManager')) return;
    const idOf=data=>Number(data?.id || (data?.ids?.length===1 && data.ids[0]));
    const handle=editor.call('drop:target',{ref,
      filter:(kind,data)=>{
        if (busy || disposed || el.panel.hidden || !el.review.hidden || !['asset.'+type,'assets'].includes(kind)) return false;
        if (editor.api.globals.assets.get(idOf(data))?.get('type')!==type) return false;
        if (!ref.getClientRects().length || ref.closest('[hidden]')) return false;
        const a=ref.getBoundingClientRect(), b=(ref===el.folder ? el.body : el.form).getBoundingClientRect();
        return a.top>=b.top && a.bottom<=b.bottom;
      },
      drop:(_,data)=>queueMicrotask(()=>{ if (!disposed && !busy) attempt(()=>callback(idOf(data))); })
    });
    if (handle) group.push(handle);
  }
  function status(text,kind='') {
    el.status.textContent=text;
    el.status.disabled=busy||!state||!el.review.hidden;
    el.status.title=text;
    el.status.className='progress grow ell '+kind;
  }
  function attempt(fn) {
    try { fn(); } catch(error) { status(error.message,'bad'); }
  }
  function locate(id) {
    navigation?.abort();
    navigation=new AbortController();
    attempt(()=>api.locate(id,navigation.signal,msg=>status(msg,'warn')));
  }
  function menu(open) {
    el.menu.hidden=el.open.hidden=!open;
    el.toggle.setAttribute('aria-expanded',String(open));
  }
  function place(left,top) {
    const x=viewport.clientWidth-el.panel.offsetWidth,y=viewport.clientHeight-el.panel.offsetHeight;
    el.panel.style.left=Math.max(0,Math.min(left??x/2,x))+'px';
    el.panel.style.top=Math.max(0,Math.min(top??y/2,y))+'px';
  }
  function close() {
    if (busy) return;
    resetReview();
    navigation?.abort();
    clearMark();
    el.panel.hidden=true;
    menu(false);
    loading?.abort();
    normalCheck?.abort();normalCheck=null;
    trackCheck?.abort();trackCheck=null;
    loading=null;
    propPanel.reset();state=null; result=null;
    release(rowDrops); release(staticDrops);
    el.rows.replaceChildren();
    el.body.inert=false;
    issueTarget=null;
  }
  function showScene() {
    const target=api.destination();
    el.scene.textContent=el.scene.title=target?target.project+' #'+target.projectId+' / '+target.name+' #'+target.sceneId:'等待当前场景加载';
    return target;
  }
  function open() {
    menu(false);
    dismissBuild();
    if (!el.panel.hidden) { el.chosen.focus(); return; }
    showScene();
    el.panel.dataset.stage='empty';
    el.panel.hidden=false;
    place();
    el.form.hidden=true;
    el.report.hidden=true;
    el.conflicts.hidden=true;
    el.result.hidden=true;
    el.cancel.textContent='取消';
    el.path.textContent='拖入角色文件夹';
    el.path.title='';el.folder.title='';
    el.chosen.textContent='使用选中的文件夹';
    el.count.textContent='从 Assets 面板拖入目录，自动识别模型和动画。';
    el.generate.disabled=true;
    status('每次配置一个角色，扫描不会修改资源');
    drop(el.folder,'folder',scan);
    drop(el.model,'model',id=>chooseModel(id,true));
    el.panel.tabIndex=-1;el.panel.focus({preventScroll:true});
  }
  function checkProject(fromBuild=false){
    if(busy||disposed||tuner.active()||el.testScene.disabled||!el.review.hidden)return;
    menu(false);dismissBuild();
    try{deps.open(state,fromBuild?'test':'generate',fromBuild);}
    catch(error){showBuild('error','暂时无法检测工程依赖',error.message);}
  }
  el.projectCheck.onclick=()=>checkProject();
  el.open.hidden=true;
  el.toggle.onclick=()=>{if(!tuner.active()&&!deps.active())menu(el.open.hidden);};
  function tune(key){
    menu(false);
    if(busy||el.testScene.disabled||!el.review.hidden)return;
    dismissBuild();tuner.open(key);
  }
  el.tune.onclick=()=>tune();
  el.tuneExisting.onclick=()=>attempt(()=>{
    const catalog=api.scan(state.catalog.folder.id);
    const templates=[...catalog.byId.values()].filter(a=>a.type==='template' &&
      a.path.at(-1)===catalog.templateFolder?.id && a.name.toLowerCase()===state.name.toLowerCase());
    tune(templates.length===1?'t:'+templates[0].id:'');
  });
  let noticeTimer;
  function dismissBuild(){
    clearTimeout(noticeTimer);
    el.buildNotice.hidden=true;
    el.buildFix.hidden=true;
  }
  function scheduleDismiss(){
    clearTimeout(noticeTimer);
    if(el.buildNotice.dataset.state==='ready'&&!el.buildNotice.matches(':hover,:focus-within'))
      noticeTimer=setTimeout(dismissBuild,7000);
  }
  function showBuild(state,title,text,id,issue){
    if(disposed)return;
    el.buildNotice.dataset.state=state;
    el.buildMark.innerHTML=icon(({busy:'refresh',ready:'check',error:'warning',update:'warning'})[state]);
    el.buildTitle.textContent=title;
    el.buildId.hidden=id==null;
    el.buildId.textContent=id==null?'':'#'+id;
    el.buildMessage.textContent=text;
    el.buildFix.hidden=!issue;
    el.buildFix.textContent=issue?.kind==='update'?'查看测试台更新':'前往工程依赖注入';
    el.buildNotice.hidden=false;
    scheduleDismiss();
  }
  el.buildNotice.onpointerenter=()=>clearTimeout(noticeTimer);
  el.buildNotice.addEventListener('focusin',()=>clearTimeout(noticeTimer));
  el.buildNotice.onpointerleave=scheduleDismiss;
  el.buildNotice.addEventListener('focusout',scheduleDismiss);
  el.dismissBuild.onclick=dismissBuild;
  el.buildFix.onclick=()=>checkProject(true);
  el.testScene.onclick=async()=>{
    if(disposed||busy||el.testScene.disabled)return;
    if(!el.panel.hidden){menu(false);status('请先关闭配置窗口，保留需要的设置后再构建数字人测试场景','warn');return;}
    menu(false);
    let first=true;
    const message=text=>{
      if(first||!el.buildNotice.hidden)showBuild('busy','正在构建数字人测试场景',text);
      first=false;
    };
    el.testScene.disabled=el.open.disabled=true;
    try {
      const built=await buildTestScene(editor,pc,api,message,()=>!disposed);
      const hint=built.hasRole?(built.name?'已载入 '+built.name+'。':'')+'点击右上角 Launch 开始测试。':
        '将数字人模板拖到 TinyAppRoot 下，再点击 Launch。';
      showBuild('ready','TestScene 已就绪',hint,built.id);
    } catch(e){
      const issue=e?.labIssue;
      if(issue?.kind==='update'){
        showBuild('update','构建前需要更新测试台',
          '工程里的测试台与插件版本不同。更新测试台后即可重试，无需重新生成数字人。',issue.id,issue);
      }else showBuild('error','数字人测试场景构建失败',e?.message||'请检查当前场景后重试。',null,issue);
    }
    finally{el.testScene.disabled=el.open.disabled=false;}
  };
  el.open.onclick=()=>attempt(open);
  el.close.onclick=close;
  el.cancel.onclick=()=>{
    if (el.review.hidden) return close();
    resetReview();refresh();jump(el.conflicts);
  };
  const outside=e=>{ if (!host.contains(e.target)) menu(false); };
  document.addEventListener('pointerdown',outside,{capture:true,signal:globalEvents.signal});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && deps.active()){
      e.stopPropagation();deps.close();return;
    }
    if(e.key==='Escape' && tuner.active()){
      e.stopPropagation();tuner.cancel();return;
    }
    if (e.key==='Escape' && (!el.open.hidden || !el.panel.hidden)) {
      e.stopPropagation(); if (!el.open.hidden) menu(false); else el.cancel.click();
    }
  },{capture:true,signal:globalEvents.signal});
  for (const type of ['keydown','keyup','mousedown','pointerdown','click','dblclick','wheel','contextmenu'])
    host.addEventListener(type,e=>e.stopPropagation());
  el.handle.onpointerdown=e=>{
    if (e.button!==0 || e.target.closest('button')) return;
    drag=[e.clientX-el.panel.offsetLeft,e.clientY-el.panel.offsetTop];
    el.handle.setPointerCapture(e.pointerId);
  };
  el.handle.onpointermove=e=>{ if (drag) place(e.clientX-drag[0],e.clientY-drag[1]); };
  el.handle.onlostpointercapture=()=>{drag=null;};
  const resize=new ResizeObserver(()=>{ if (!el.panel.hidden) place(el.panel.offsetLeft,el.panel.offsetTop); });
  resize.observe(viewport);
  const unload=editor.on?.('scene:unload',()=>{
    if (state) state.context='';
    deps.close(true);
    if(!el.testScene.disabled)dismissBuild();
    tuner.close();
    close();
  });
  plugin.onDispose(()=>{
    tuner.dispose();
    dismissBuild();
    clearMark();navigation?.abort();
    trackCheck?.abort();
    unload?.unbind?.();
    disposed=true;deps.dispose();propPanel.reset(); loading?.abort();normalCheck?.abort(); globalEvents.abort(); resize.disconnect();
    release(rowDrops); release(staticDrops); host.remove();
  });

  function selected(type) {
    const items=editor.api.globals.selection.items;
    if (items.length===1 && items[0].get('type')===type) return Number(items[0].get('id'));
    if (type==='folder' && items.length===0) {
      const a=editor.call('assets:panel:currentFolder');
      if (a?.get('type')==='folder') return Number(a.get('id'));
    }
    throw Error(type==='folder'?'请在 Assets 选中一个文件夹':'请在 Assets 选中一个主模型');
  }
  el.chosen.onclick=()=>attempt(()=>scan(selected('folder')));
  el.replace.onclick=()=>attempt(()=>chooseModel(selected('model'),true));
  el.locate.onclick=()=>locate(state.modelId);
  el.model.onchange=()=>attempt(()=>chooseModel(Number(el.model.value),true));
  el.confirm.onchange=()=>{ state.confirmed=el.confirm.checked; refresh(); };
  function showFirstFrame(s){
    el.preloadNow.disabled=true;
    el.preloadNow.title='';
    try{
      const plan=api.firstFrame(s);
      if(!plan){el.preloadInfo.textContent='选择并确认主模型后检查首帧资源。';return;}
      s.preloadStamp=plan.stamp;
      const {label,ids,bytes,missing}=plan;
      el.preloadNow.disabled=!!missing.length||!ids.length;
      el.preloadNow.title=ids.length?'将开启 Preload 的资源 #'+ids.join('、#'):'';
      el.preloadInfo.textContent=label+' · '+(missing.length?'请核对缺失资源 #'+missing.join('、#'):
        !ids.length?'已补齐':ids.length+' 项待预加载'+(bytes?'，约 '+(bytes/1000000).toFixed(1)+' MB':''));
    }catch(e){el.preloadInfo.textContent=e.message;}
  }
  el.preloadNow.onclick=()=>{
    if(busy||!state||el.preloadNow.disabled)return;
    try{
      const plan=api.firstFrame(state,true);
      refresh();
      if(plan)status('已为 '+plan.ids.length+' 项资源开启预加载，请重新打包 TinyApp','ok');
    }catch(e){showFirstFrame(state);status(e.message,'bad');}
  };
  el.role.oninput=()=>{
    state.role=el.role.value;
    if (!state.edited) el.name.value=state.name=templateName(state.role);
    refresh();
  };
  el.name.oninput=()=>{ state.edited=true;state.name=el.name.value;refresh(); };
  el.convert.onclick=()=>{
    const s=state;
    const fromField=s.edited && !validName(el.name.value) && el.name.value;
    s.edited=!!fromField;
    el.name.value=s.name=templateName(fromField || s.role);
    refresh();
  };
  el.lip.onchange=()=>{state.lip=el.lip.checked;refresh();};
  el.blink.onchange=()=>{state.blink=el.blink.checked;refresh();};
  el.realtime.onchange=()=>{state.realtime=el.realtime.checked;refresh();};
  el.keepSound.onchange=()=>{state.keepSound=el.keepSound.checked;refresh();};
  el.facing.onchange=()=>{
    const value=el.facing.value;
    if (value!=='custom')Object.assign(state.params,{pitch:0,yaw:facingYaw[value],roll:0});
    for(const key of ['pitch','yaw','roll'])el[key].value=state.params[key];
    refresh();
  };
  for(const key of ['pitch','yaw','roll'])el[key].oninput=()=>{
    state.params[key]=el[key].valueAsNumber;refresh();
  };
  el.repair.onchange=()=>{state.repair=el.repair.checked;refresh();};
  el.checkNormals.onclick=()=>detectNormals(state);
  el.fixNormals.onchange=()=>{state.fixNormals=el.fixNormals.checked;refresh();};
  el.locateNormals.onclick=()=>locate(state.normalCopy);
  el.copyNormals.onclick=async()=>{
    const s=state;
    if(!s?.fixNormals || busy)return;
    el.normalMessage.hidden=true;
    const result=await runPanelTask(s,task=>api.copyNormals(task,status),'正在核对模型与材质…');
    if(!result || disposed || state!==s)return;
    if(result.tone==='ok')s.normalCopy=result.text;
    el.normalMessage.className=result.tone;
    el.normalMessage.textContent=result.tone==='ok'?'已验证 CTMorphNormals 中的模型副本，原有绑定不变。':result.text;
    el.normalMessage.hidden=false;
    showNormals(s);
  };
  el.mode.onchange=()=>{
    state.mouthDriveMode=el.mode.value;
    refresh();
  };
  for(const field of ['hz','mouthScale','release']) {
    el[field].oninput=()=>{state[field]=field==='hz'?Number(el.hz.value):el[field].valueAsNumber;refresh();};
  }
  for(const field of ['compensate','spectrum','hostReady'])
    el[field].onchange=()=>{state[field]=el[field].checked;refresh();};
  el.install.onclick=()=>installScript('ctMouthDriver');
  el.installBlink.onclick=()=>installScript('blinkEyes');
  el.autoExplain.onchange=()=>{state.autoExplain=el.autoExplain.checked;refresh();};
  async function installScript(name) {
    if(busy || !state)return;
    if(!api.driverStatus(name).auto){checkProject();return;}
    const original=state;
    busy=true;el.body.inert=true;el.generate.disabled=el.close.disabled=el.cancel.disabled=true;
    status('正在创建或解析 '+name+'…');
    let error;
    try{await api.installDriver({...original,cancelled:()=>disposed||state!==original},name);}catch(e){error=e.message;}
    finally{
      busy=false;el.body.inert=false;el.close.disabled=el.cancel.disabled=false;
      if (!disposed && state===original) {
        refresh();
        if(error){status(error,'bad');el.report.textContent=error;issueTarget=el.report;}
      }
    }
  };
  el.select.onchange=()=>{state.select=el.select.checked;};
  el.retry.onclick=()=>chooseModel(state.modelId,state.confirmed);
  el.add.onclick=()=>{
    state.rows.push({key:'',id:0,loop:false,custom:true});
    renderRows(); refresh();
    el.rows.lastElementChild.querySelector('input').focus();
  };
  el.rescan.onclick=()=>attempt(()=>{
    state.choices={};
    const c=api.scan(state.catalog.folder.id);
    state.catalog=c;state.rows=mapping(c.clips);state.navTargets={};state.pairs=[];
    showCatalog();
    chooseModel(c.models.some(x=>x.id===state.modelId)?state.modelId:0,state.confirmed);
  });
  el.status.onclick=()=>jump(result?el.report:issueTarget||el.report);
  el.result.onclick=()=>{ if (result) locate(result.id); };
  function addOption(select,text,value,title) {
    const option=new Option(text,String(value));
    option.title=title || text; select.add(option);
  }
  function showCatalog() {
    const c=state.catalog;
    el.path.title=c.path(c.folder);
    el.path.textContent=c.folder.name;
    el.folder.title='从 Assets 拖入新的角色目录，或选中文件夹后点击切换';
    el.chosen.textContent='切换到选中目录';
    el.count.textContent=c.models.length+' 个模型 · '+c.clips.length+' 个动画';
    el.model.replaceChildren();
    addOption(el.model,'选择主模型或从 Assets 拖入',0);
    for (const x of c.models) addOption(el.model,x.name.replace(/^[“"']+|[”"']+$/g,'')+'  ·  #'+x.id,x.id,c.path(x));
    el.confirmBox.hidden=c.models.length<=1;
    renderRows();
  }
  function scan(id) {
    const target=showScene();
    if(!target)throw Error('当前场景尚未加载，请稍后再选目录');
    const c=api.scan(id);
    result=null;
    state={context:target.key,catalog:c,role:c.role,name:templateName(c.role),edited:false,choices:{},
      workflow:'',mouthDriveMode:'passthrough',blink:false,realtime:true,keepSound:false,hz:20,mouthScale:1,release:0.12,compensate:true,spectrum:false,hostReady:false,
      variantMode:'auto',variantOrder:'sequence',eventOptions:{...eventDefaults},blend:0,pairs:[],navTargets:{},
      lip:true,repair:true,select:true,rows:mapping(c.clips),params:{...defaults}};
    el.variantMode.value='auto';el.variantOrder.value='sequence';el.blend.value='0';
    el.mode.value=state.mouthDriveMode;
    el.facing.value='+Z';
    for(const key of ['hz','mouthScale','release'])el[key].value=state[key];
    for(const key of ['compensate','spectrum','hostReady'])el[key].checked=state[key];
    const firstScan=el.panel.dataset.stage==='empty';
    el.panel.dataset.stage='loaded';
    el.form.hidden=false;
    showPage('person',true);
    for(const k of Object.keys(offsets))delete offsets[k];
    for(const details of el.form.querySelectorAll('details'))details.open=false;
    if (firstScan) place();
    el.role.value=state.role; el.name.value=state.name;
    el.lip.checked=el.repair.checked=el.select.checked=true;
    el.result.hidden=true;
    el.cancel.textContent='取消';
    el.params.replaceChildren();el.modelParams.replaceChildren();
    const labels={scale:'模型缩放',walkSpeed:'行走速度',runSpeed:'跑步速度',defaultMouthSpeed:'默认嘴速',
      blendShapeScale:'表情倍率',smoothFactor:'口型平滑',gain:'口型增益',mouthSpeed:'口型速度'};
    for (const [key,value] of Object.entries(defaults)) {
      if (!labels[key]) continue;
      const label=document.createElement('label'),input=document.createElement('input');
      label.append(labels[key],input); label.title=key;
      input.type='number';input.value=value;input.step='any';
      input.oninput=()=>{ state.params[key]=input.valueAsNumber;refresh(); };
      (['scale','walkSpeed','runSpeed'].includes(key)?el.modelParams:el.params).append(label);
    }
    showCatalog();
    chooseModel(c.model?.id || 0,c.models.length===1);
    el.form.scrollTop=0;
  }
  async function detect(s,id,controller) {
    try {
      const shapes=await api.shapes(id,controller.signal);
      if (!controller.signal.aborted) {
        s.shapes=shapes;
        if(shapes.names.some(k=>SHAPES.includes(k)))detectNormals(s);
      }
    } catch(e) { if (!controller.signal.aborted) s.shapeError='无法验证 · '+e.message; }
    finally {
      if (loading===controller && !controller.signal.aborted) { loading=null; refresh(); }
    }
  }
  async function detectNormals(s) {
    normalCheck?.abort();
    const ctrl=normalCheck=new AbortController();
    s.fixNormals=false;s.normals=null;s.normalError='';s.normalCopy=null;
    el.normalMessage.hidden=true;
    showNormals(s);
    try {
      const report=await api.inspectNormals(s.modelId,ctrl.signal);
      if(!ctrl.signal.aborted)s.normals=report;
    }catch(e){
      if(!ctrl.signal.aborted)s.normalError='无法检测表情法线，请检查 GLB 模型。'+e.message;
    }finally{
      if(!ctrl.signal.aborted && s===state){
        normalCheck=null;
        if(result || !el.review.hidden)showNormals(s);
        else refresh();
      }
    }
  }
  function showNormals(s){
    const info=s.normals,issues=info?.issues||[],skips=info?.skipped||[];
    const labels={eyeBlinkLeft:'左眼',eyeBlinkRight:'右眼',jawOpen:'张嘴'};
    el.checkNormals.disabled=!s.modelId || !!normalCheck || !!loading;
    el.fixNormals.disabled=!issues.length;
    el.fixNormals.checked=!!s.fixNormals;
    el.normalTools.hidden=!s.fixNormals;
    el.copyNormals.disabled=!s.confirmed || !api.same(s);
    el.copyNormals.title=!s.confirmed?'请先确认主模型':'保存到角色目录下的 CTMorphNormals';
    el.locateNormals.hidden=!s.normalCopy;
    if(s.normalCopy)el.locateNormals.textContent='定位副本 #'+s.normalCopy;
    const names=[...new Set(issues.map(x=>labels[x.name]))];
    const message=!s.modelId?'选择主模型后自动检查眨眼和张嘴时的全身闪白。':
      normalCheck || loading?'正在检查眼口表情法线…':
      s.normalError || (issues.length?names.join('、')+'可能引起全身闪白。开启后只移除异常通道的法线变化。':
      skips.length?'部分数据无法检查。':info?.checked?'已检查 '+info.checked+' 个眼口通道，未发现大范围法线异常。':'没有可检测的眼口表情法线。');
    el.normalReport.textContent=message+(skips.length?' 已跳过 '+skips.length+' 项。'+skips[0]:'');
    el.normalReport.classList.toggle('warn',!!(issues.length||skips.length||s.normalError));
    el.normalReport.title=[...issues.map(x=>x.name+' · '+x.affected+' / '+x.vertices+' 个顶点未移动却有异常法线变化'),...skips].join('\n');
  }
  function chooseModel(id,confirmed) {
    const s=state, c=s.catalog, m=c.models.find(x=>x.id===id);
    if (id && !m) throw Error('请使用当前角色目录内的 Model');
    trackCheck?.abort();trackCheck=null;
    s.trackKey=null;s.conflicting=[];s.analysis={};s.trackError='';
    s.evidence=null;chooseWorkflow(s,'');syncChoice(s);
    loading?.abort(); loading=null;
    normalCheck?.abort();normalCheck=null;
    s.normals=null;s.normalError='';s.fixNormals=false;s.normalCopy=null;el.normalMessage.hidden=true;
    s.modelId=id; s.shapes=null; s.shapeError='';
    propPanel.reset();refreshCopies(s);
    el.model.value=String(id);
    el.confirm.checked=s.confirmed=!!id && confirmed;
    el.confirm.disabled=el.locate.disabled=el.retry.disabled=!id;
    el.source.textContent=el.source.title=m?c.path(m)+'  ·  来源 '+(c.byId.get(Number(m.source))?.name || '直接导入'):'请选择主模型';
    if (m) {
      loading=new AbortController();
      detect(s,id,loading);
    }
    refresh();
  }
  el.allPairs.onclick=()=>{
    state.pairs=completePairs(state);
    renderPairs();refresh();
  };
  el.clearAuto.onclick=()=>{
    state.pairs=state.pairs.filter(p=>!p.automatic);
    renderPairs();refresh();
  };
  el.addPair.onclick=()=>{
    const s=state;
    const names=boundStates(s.rows),used=new Set(s.pairs.map(p=>p.from+'>'+p.to));
    for(const from of names) {
      const to=names.find(key=>key!==from && !used.has(from+'>'+key));
      if(to){s.pairs.push({from,to,time:s.blend});break;}
    }
    renderPairs();refresh();el.pairs.lastElementChild.querySelector('select').focus();
  };
  function renderPairs() {
    const s=state;
    el.pairs.replaceChildren();
    for(const p of s.pairs) {
      const box=document.createElement('div');
      box.className='ct-pair';
      function endpoint(field) {
        if(p.automatic || p.exact) {
          const name=document.createElement('span');
          name.textContent=actionName(p[field]);name.title=actionLabel(p[field]);name.className='ell';
          return name;
        }
        const sel=document.createElement('select');
        sel.setAttribute('aria-label',field==='from'?'过渡来源':'过渡目标');
        for(const r of s.rows)if(r.key)addOption(sel,actionLabel(r.key),r.key);
        if(!s.rows.some(r=>r.key===p[field]))addOption(sel,'已移除 · '+p[field],p[field]);
        sel.value=p[field];
        sel.onchange=()=>{p[field]=sel.value;refresh();};
        return sel;
      }
      const input=document.createElement('input'),del=document.createElement('button');
      input.type='number';input.min='0';input.step='any';input.required=true;input.value=p.time;
      input.setAttribute('aria-label',p.from+' 到 '+p.to+' 过渡秒数');
      if(p.automatic){input.title='跟随默认过渡，编辑后单独保存';input.className='ct-inherited';}
      input.oninput=()=>{
        if(p.automatic){delete p.automatic;p.exact=true;input.title='单独设置';input.className='';}
        p.time=input.valueAsNumber;refresh();
      };
      del.innerHTML=icon('close');del.setAttribute('aria-label','移除过渡');
      del.onclick=()=>{s.pairs.splice(s.pairs.indexOf(p),1);renderPairs();refresh();};
      box.append(endpoint('from'),'→',endpoint('to'),input,del);el.pairs.append(box);
    }
  }

  function renderMotionOptions() {
    renderPairs();
    const s=state;
    el.blendRows.replaceChildren();
    for(const row of s.rows) {
      const label=document.createElement('label'),name=document.createElement('span'),input=document.createElement('input');
      name.textContent=actionName(row.key)||'新动作';name.title=actionLabel(row.key);
      input.type='number';input.step='any';input.min='0';
      input.value=row.blend??'';input.placeholder=String(s.blend);
      input.setAttribute('aria-label',name.textContent+' 过渡秒数');
      input.oninput=()=>{
        row.blend=input.value===''&&!input.validity.badInput?undefined:input.valueAsNumber;
        refresh();
      };
      label.append(name,input);el.blendRows.append(label);
    }
    eventFields.render(s);
  }
  function motionSummary(s,report=api.dependencies.inventory()) {
    const {groups,enabled}=variantPlan(s);
    const names=Object.keys(groups).map(key=>actionName(key)+' × '+groups[key].length);
    el.variantOrder.disabled=!enabled;
    const bound=new Set(boundStates(s.rows));
    const valid=s.pairs.filter(p=>!p.automatic || (bound.has(p.from)&&bound.has(p.to)));
    if(valid.length!==s.pairs.length){s.pairs=valid;renderPairs();}
    const count=bound.size*(bound.size-1);
    el.allPairs.disabled=!count || !Number.isFinite(s.blend) || s.blend<0;
    el.allPairs.textContent='一键生成全部过渡（'+count+'）';
    el.clearAuto.hidden=!s.pairs.some(p=>p.automatic);
    el.pairCount.textContent='已设 '+s.pairs.length+' 条';
    const assigned=s.pairs.filter(p=>bound.has(p.from)&&bound.has(p.to)&&p.from!==p.to);
    el.addPair.disabled=el.allPairs.disabled || new Set(assigned.map(p=>p.from+'>'+p.to)).size>=count;
    el.navRules.hidden=!enabled;
    eventFields.update(s);
    el.installVariants.hidden=report.rows.ctAnimVariants.ready;
    el.installVariants.textContent=report.rows.ctAnimVariants.auto?'提前安装':'核对工程依赖注入';
    el.installVariants.title='在 Scripts/Tools 下创建脚本或解析已有 ctAnimVariants.js，保留已有源码';
    el.variantHint.textContent=(names.join('、')||'每个动作一段动画')+' · '+(enabled?'可自选播放时机':'沿用原动作')+
      (el.installVariants.hidden?'':report.rows.ctAnimVariants.auto?' · 生成时自动添加动作脚本':' · 需处理 ctAnimVariants');
    el.variantHint.title=enabled?'展开下方设置，选择每个环节要播放的动作':'选「手动设置」即可更换导航、点播和互动动作';
  }
  el.installVariants.onclick=()=>installScript('ctAnimVariants');
  el.variantMode.onchange=()=>{state.variantMode=el.variantMode.value;refresh();if(!el.navRules.hidden)el.navRules.open=true;};
  el.variantOrder.onchange=()=>{state.variantOrder=el.variantOrder.value;refresh();};
  el.blend.oninput=()=>{
    state.blend=el.blend.valueAsNumber;
    state.pairs.forEach((pair,i)=>{
      if(!pair.automatic)return;
      pair.time=state.blend;
      el.pairs.children[i].querySelector('input').value=el.blend.value;
    });
    for(const field of el.blendRows.querySelectorAll('input'))field.placeholder=el.blend.value;
    refresh();
  };

  function refreshCopies(s){
    const copies=s.catalog.propClips.filter(x=>x.propFor.includes(s.modelId));
    for(const [i,r] of s.rows.entries()){
      const sel=el.rows.children[i]?.children[1];
      if(!sel)continue;
      sel.querySelector('optgroup[data-prop]')?.remove();
      if(copies.length){
        const group=document.createElement('optgroup');
        group.label='道具修复副本 · 手动选用';group.dataset.prop='true';
        for(const item of copies){
          const original=Number((s.catalog.byId.get(Number(item.source))?.name||item.name).split('_')[1]);
          const name=s.catalog.byId.get(original)?.name||'动画';
          group.append(new Option(name+' · 修复副本 #'+item.id,String(item.id)));
        }
        sel.append(group);
      }
      sel.value=r.fallback?'idle':String(r.id);
    }
  }
  function renderRows() {
    release(rowDrops);
    el.rows.replaceChildren();
    const s=state,c=s.catalog;
    // Keep each numbered take next to its primary binding.
    s.rows=s.rows.filter(r=>!r.group).flatMap(r=>r.custom?[r]:[r,...s.rows.filter(v=>v.group===r.key)]);
    renderMotionOptions();
    const groups=variantPlan(s).groups;
    for (const r of s.rows) {
      const div=document.createElement('div');
      div.className=r.group?'row ct-variation':'row';
      const key=document.createElement(r.custom?'input':'span');
      if (r.custom) {
        key.placeholder='如 挥手';key.title='可填中文，如挥手。多段同类动作可命名为挥手、挥手_1、挥手_2。';key.value=r.key;
        key.oninput=()=>{r.key=key.value.trim();renderMotionOptions();refresh();};
      } else key.textContent=r.key;
      if(!r.custom){
        const label=actionName(r.key);
        if(label!==r.key){
          const english=document.createElement('small');
          english.textContent=r.key+(groups[r.key]?' × '+groups[r.key].length:'');key.textContent=label;key.append(english);
        }
      }else key.setAttribute('aria-label','新动作名称');
      const sel=document.createElement('select');
      sel.setAttribute('aria-label',r.key+' 动画');
      addOption(sel,'请选择动画',0);
      if (r.key!=='idle' && !r.custom && !r.group) addOption(sel,'借用待机动画','idle');
      for (const a of c.clips) addOption(sel,a.name+'  ·  #'+a.id,a.id,c.path(a));
      sel.value=r.fallback?'idle':String(r.id);
      // A reimport can invalidate a copy while this draft is open.
      sel.onfocus=()=>{
        if([...sel.querySelectorAll('optgroup[data-prop] option')].some(option=>
          !c.byId.get(Number(option.value))?.propFor?.includes(s.modelId)))refreshCopies(s);
      };
      function assign(v) {
        if (Number(v) && !c.clips.some(x=>x.id===Number(v)) &&
            !s.catalog.propClips.some(x=>x.id===Number(v)&&x.propFor.includes(s.modelId))){
          refreshCopies(s);
          throw Error(c.byId.get(Number(v))?.propCopy?'道具副本验证已失效，请使用原动画重新检测':'请拖入当前角色目录内的动画');
        }
        sel.value=String(v);
        Object.assign(r,{id:Number(v)||0,fallback:v==='idle',ambiguous:false,alias:false,fromFile:false,manual:true});
        refresh();
      }
      sel.onchange=()=>attempt(()=>assign(sel.value));
      const loop=document.createElement('input');
      loop.type='checkbox';loop.checked=r.loop;loop.title='循环播放';
      loop.onchange=()=>{r.loop=loop.checked;refresh();};
      const info=document.createElement('span'),loc=document.createElement('button');
      info.className='match';
      loc.innerHTML=icon('locate');loc.title='在 Assets 中定位';
      loc.setAttribute('aria-label','定位 '+(r.key||'动画'));
      loop.setAttribute('aria-label',(r.key||'自定义动画')+' 循环播放');
      loc.onclick=()=>locate(r.fallback?s.rows.find(item=>item.key==='idle')?.id:r.id);
      const strategy=document.createElement('select');
      strategy.className='strategy';strategy.title='动作口型策略';strategy.setAttribute('aria-label',(r.key||'自定义动画')+' 口型策略');
      addOption(strategy,'继承默认','');
      for(const [value,label]of Object.entries(MODES))addOption(strategy,label,value);
      strategy.value=r.mode||'';
      strategy.onchange=()=>{r.mode=strategy.value;refresh();};
      div.append(key,sel,loop,info,strategy,loc);
      if (!r.custom && !r.group) {
        const plus=document.createElement('button');
        plus.className='ct-add-variant';plus.innerHTML=icon('plus');
        plus.title='给「'+actionName(r.key)+'」再加一段动画';plus.setAttribute('aria-label',plus.title);
        plus.onclick=()=>{
          const added=addVariant(s.rows,r);
          renderRows();refresh();
          el.rows.children[s.rows.indexOf(added)].children[1].focus();
        };
        if(!BASE.includes(r.key))key.append(plus);
        else div.append(plus);
      }
      if (!BASE.includes(r.key) || r.custom) {
        const del=document.createElement('button');
        del.innerHTML=icon('close');del.title='移除这个动作';del.setAttribute('aria-label','移除 '+(r.key||'自定义动作'));
        del.onclick=()=>{
          s.rows=s.rows.filter(row=>row!==r && (r.custom || row.group!==r.key));
          renderRows();refresh();
        };
        div.append(del);
      }
      el.rows.append(div);
      drop(sel,'animation',assign,rowDrops);
    }
    refreshCopies(s);
  }
  function choose(route) {
    const s=state;
    if (!s?.evidence || (route==='voice' && !s.evidence.jaw)) return;
    if (s.workflow!==route || (s.evidence.both && !s.chosen)) {
      chooseWorkflow(s,route,true);
      syncChoice(s);
    }
    refresh();
  }
  function syncChoice(s) {
    el.mode.value=s.workflow==='voice'?s.mouthDriveMode:'standard';
    el.repair.checked=s.repair;
    el.artChecked.checked=s.artChecked;
    el.carrier.replaceChildren();
    addOption(el.carrier,'使用原模型与动画，不复制其他模板',0);
    for (const item of s.evidence?.templates||[]) {
      addOption(el.carrier,item.name+' #'+item.id+' · '+(item.scripts.join(' / ')||'材质或子节点'),item.id);
    }
    el.rows.querySelectorAll('.strategy').forEach(x=>{x.value='';});
  }
  el.voice.onclick=()=>choose('voice');
  el.art.onclick=()=>choose('art');
  el.artChecked.onchange=()=>{ state.artChecked=el.artChecked.checked;refresh(); };
  el.carrier.onchange=()=>attempt(()=>{
    const id=Number(el.carrier.value);
    state.sourceId=id;
    state.sourceStamp=id?api.stamp(id):null;
    state.artChecked=false;el.artChecked.checked=false;refresh();
  });

  function analyze(s) {
    if (!s.shapes || !s.modelId) return;
    const ids=[...new Set(resolveRows(s.rows).map(r=>r.id).filter(Boolean))].sort((a,b)=>a-b);
    const key=JSON.stringify([s.modelId,s.hz,ids]);
    if(s.trackKey===key)return;
    trackCheck?.abort();
    const ctrl=trackCheck=new AbortController();
    const previous=s.evidence;
    s.trackKey=key;s.analysis={};s.trackError='';s.conflicting=[];
    s.evidence=null;
    api.inspect(s,ctrl.signal).then(info=>{
      if (ctrl.signal.aborted || s!==state) return;
      s.evidence=info;s.analysis=info.analysis;
      s.conflicting=ids.filter(id=>s.analysis[id]?.kind!=='missing');
      if(!previous || previous.stamp!==info.stamp) {
        chooseWorkflow(s,info.automatic);
        syncChoice(s);
      }
    }).catch(e=>{if (!ctrl.signal.aborted) s.trackError=e.message;})
      .finally(()=>{if (trackCheck===ctrl && !ctrl.signal.aborted) {trackCheck=null;refresh();}});
  }
  function flowView(s) {
    const info=s.evidence;
    const art=s.workflow==='art',voice=s.workflow==='voice';
    const pending=!info||!s.workflow;
    el.voice.disabled=!info?.jaw;el.art.disabled=!info;
    el.art.setAttribute('aria-pressed',String(art && !!info));
    el.voice.setAttribute('aria-pressed',String(voice && !!info));
    el.carrierBox.hidden=!art||!info?.templates.length;
    el.artReview.hidden=!art||!info||!needsReview(s);
    el.speechOptions.hidden=!art||!info;
    if (art && !canExplain(s)) s.autoExplain=false;
    el.autoExplain.disabled=!canExplain(s);
    el.autoExplain.checked=!!s.autoExplain && canExplain(s);
    el.explainHint.textContent=!canExplain(s)?'请先为讲解绑定独立的 talk 或 explain 动画。':
      s.autoExplain?'待机时播放录音，角色自动做讲解动作，播完后回到待机。已安排好动作时建议关闭。':'只播放录音、角色没有跟着做动作时，可以开启此项。';
    el.voiceModes.hidden=!voice||pending;
    el.eyeOptions.hidden=!voice||pending;
    el.basis.classList.toggle('warn',pending||needsReview(s)&&!s.artChecked);
    el.basis.textContent=!info?'等待检测':info.both&&!s.chosen?'两种均可，请选择':needsReview(s)?s.artChecked?'已人工确认':'待人工确认':s.chosen?'已手动选择':'已自动识别';
    const messages=[];
    if(!info) messages.push(s.trackError||s.shapeError||(trackCheck?'检查已映射动画的实际关键帧…':'请先选择主模型'));
    else {
      const names=info.keyed.map(id=>s.catalog.byId.get(id)?.name||id);
      if (info.jaw && names.length) messages.push('模型有 jawOpen，'+names.join('、')+' 中也有手 K 口型。');
      else if (!info.jaw) messages.push('模型缺少 jawOpen，仅可使用美术动画。');
      else messages.push('检测到 jawOpen，动画中没有明显的嘴部开合。');
      if(info.signals.length)messages.push('动画线索：'+info.signals.join('、')+'。');
      if(info.materials.length)messages.push('相关材质：'+info.materials.join('、')+'。材质名不能证明会切帧。');
      if(info.issues.length)messages.push('动画待核实：'+info.issues.join('、')+'。可选择 B 复核原始表现。');
      else if(pending)messages[0]+='请选择这次生成时使用的方式。';
      if(art) {
        messages.push(info.jaw?'保留原动画，使用纯动画策略阻止语音改写嘴部。':'保留模型、材质和原动作，不挂嘴部驱动，不自动制作 UV 切帧。');
        if(info.templates.length)messages.push('如面部依赖现有模板的脚本或材质，请选择来源。提供不同模板名可另存。');
        if(needsReview(s))messages.push('请确认播放效果。静态贴图不会自行说话。');
      } else if(voice && names.length) messages.push('当前使用语音控制嘴部。');
    }
    el.reason.className='report '+(info?.issues?.length?'warn':'muted');
    el.reason.textContent=messages.join('\n');
  }

  function checkTracks(s,errors,warnings) {
    el.tracks.hidden=false;
    if(!s.evidence){
      el.tracks.textContent=s.trackError||(trackCheck?'正在检测动画…':'等待模型与动画');
      el.tracks.className='report '+(s.trackError?'bad':'muted');
      if(s.trackError)errors.unshift(s.trackError);
      return;
    }
    el.tracks.hidden=!s.workflow;
    if(!s.workflow || s.workflow==='art') {
      el.tracks.textContent=!s.workflow?'请先在上方选择输出流程。':
        (s.fixNormals?'使用表情法线修复副本，保留原动画。':'保留原始模型和动画。')+'不会创建 CTJawFree 副本或添加程序眨眼。';
      el.tracks.className='report muted';
      return;
    }
    const rows=resolveRows(s.rows);
    let text='动画未占用 jawOpen',kind='ok';
    if (advanced(s)) {
      const source=sourceFor(rows,s.analysis);
      const clips=Object.values(s.analysis);
      const count=clips.filter(a=>a.curve).length;
      text='已分析 '+clips.length+' 段 · '+count+' 段有效开合';
      if (source && rows.some(r=>modeOf(s,r)==='hybrid')) {
        text+=' · 通用曲线 '+source.key+' / '+s.catalog.byId.get(source.id)?.name+' · '+s.analysis[source.id].count+' B（原始采样）';
      } else if (!source && rows.some(r=>modeOf(s,r)==='hybrid')) {
        kind='warn';text+=s.compensate?' · 将使用代码补偿':' · 请绑定带开合的讲解动画';
      }
      if (rows.every(r=>r.id)) {
        try { mouthConfig(s,rows,s.analysis); } catch(e) { errors.push(e.message);kind='bad';text=e.message; }
      }
    } else if (s.conflicting.length) {
      kind='warn';
      const list=s.conflicting.map(id=>s.catalog.byId.get(id)?.name||id).join('、');
      text=list+' 共 '+s.conflicting.length+' 段动画控制 jawOpen。'+(s.repair?
        '生成时移除副本的张嘴曲线，并按需配套生成模型副本，保留眨眼和其他动作。':
        '已关闭自动处理，语音口型可能被覆盖。');
      warnings.push(s.repair?'将处理 '+s.conflicting.length+' 段口型冲突':'语音口型可能被覆盖');
    }
    el.tracks.textContent=text;el.tracks.className='report '+kind;
  }
  function resetReview() {
    el.review.hidden=true;
    el.body.hidden=false;
    el.cancel.textContent='取消';
    el.generate.textContent='生成数字人';
    el.generate.classList.remove('danger');
  }
  function refresh() {
    const s=state;
    if (!s || disposed || busy) return;
    const c=s.catalog,report=api.dependencies.inventory();
    analyze(s);flowView(s);motionSummary(s,report);showNormals(s);showFirstFrame(s);
    propPanel.update(s);
    const art=s.workflow==='art',voice=s.workflow==='voice';
    const modern=advanced(s),driver=report.rows.ctMouthDriver;
    const features=facePolicy(s);
    el.angles.hidden=el.facing.value!=='custom';
    el.orientation.textContent='子节点旋转 ('+modelRotation(s.params).join(', ')+')°，使模型面向父节点的 −Z。';
    el.lip.disabled=features.standard&&!features.mouth;
    el.lip.checked=features.lip;
    el.blink.disabled=!features.eyes;
    el.blink.checked=features.blink;
    el.blinkHint.textContent=features.eyes?'标准版依赖 Tween，首次延迟 4 秒，眨眼时长 0.1 秒，间隔 4 秒。已有手 K 眨眼时可关闭。':'标准眨眼需要首个 Morph 实例同时包含左右眼通道。';
    el.installBlink.hidden=!features.blink||report.rows.blinkEyes.ready;
    el.installBlink.textContent=report.rows.blinkEyes.auto?'提前安装眨眼脚本':'核对眨眼脚本';
    el.installBlink.title='在 Scripts/Tools 下创建脚本或解析已有 BlinkEyes.js，保留已有源码';
    el.soundOption.hidden=!features.standard;
    el.realtime.disabled=!features.lip;
    el.realtime.checked=features.realtime;
    el.keepOption.hidden=!features.standard||!features.lip;
    el.keepSound.disabled=features.realtime;
    el.keepSound.checked=features.sound;
    el.standardPreview.textContent='Model (Legacy) + Anim + Script'+(features.sound?' + Sound（Positional 关闭）':'')+'  ·  '+features.order.join(' → ');
    el.audioHint.textContent=features.realtime?'SOUND 用于口型分析，关闭空间衰减，音频兜底始终排第一。':
      features.sound?'关闭实时分析，保留非空间 SOUND，避免运行时补挂空间音频。':
      features.lip?'模板不预挂 SOUND。Tiny Runtime 0.10.6 会补挂空间 SOUND；建议安卓项目勾选「预挂非空间 SOUND」。':
      '不预挂分析用 SOUND。表情脚本按已检测到的嘴部和左右眼通道启用。';
    el.modern.hidden=!modern||!s.evidence;
    el.legacyLip.hidden=true;
    el.legacyRepair.hidden=!voice||modern;
    el.install.hidden=!modern||driver.ready;
    el.install.textContent=driver.auto?'提前安装口型脚本':'核对口型脚本';
    el.install.title='单独创建并解析 Scripts/Tools/ctMouthDriver.js，已存在的源码不会被覆盖';
    el.driverInfo.hidden=!modern;
    el.driverInfo.textContent=driver.ready?'✓ ctMouthDriver #'+driver.id:driver.auto?'生成时自动补齐 ctMouthDriver':driver.message;
    el.driverInfo.className='grow '+(driver.ready?'ok':'warn');
    if (!voice) {
      el.audioHint.textContent=art?'保留语音播放和助手。不添加实时口型 SOUND 或 blinkEyes。':'识别完成后显示脚本方案。';
      if(!art) el.standardPreview.textContent='请先选择工作流，生成前不会更改资源。';
    }
    el.modeTip.textContent=({standard:'根据模型的嘴部和眼部表情匹配脚本。',hybrid:'复用美术节奏，随语音启停',code:'优先使用单通道口型，缺失时轻量补偿',
      animation:'使用原始动画，静音时也可表演',legacy:'沿用 v1.2 口型处理，不支持动作覆盖'})[s.mouthDriveMode];
    const modes=s.rows.map(r=>modeOf(s,r));
    el.advanced.hidden=modern||!voice;
    el.motionTable.classList.toggle('ct-strategies',modern&&!art);
    el.options.hidden=el.fallbacks.hidden=art||modes.every(x=>x==='animation');
    el.hz.disabled=el.compensate.disabled=!modes.includes('hybrid');
    for(const field of el.params.querySelectorAll('label'))
      field.hidden=(modern||!voice) && !['scale','yaw','walkSpeed','runSpeed'].includes(field.title);
    result=null;el.result.hidden=true;el.cancel.textContent='取消';
    el.name.setAttribute('aria-invalid',String(!validName(s.name)));
    const target=api.destination();
    const dir=c.templateFolder?c.path(c.templateFolder):c.path(c.folder)+'/'+TEMPLATE_DIR;
    el.output.textContent=el.output.title='Assets / '+dir+'/'+s.name;
    el.instancePath.textContent=el.instancePath.title=target && target.key===s.context?
      '场景 '+target.name+' / Root / '+s.role.trim()+' / Model':'当前场景已切换，请重新选择目录';
    el.graph.textContent=el.graph.title=c.path(c.graphFolder)+'/'+graphName(s);
    const used=new Set();
    resolveRows(s.rows).forEach((r,i)=>{
      const row=el.rows.children[i],info=row.children[3];
      used.add(r.id);
      row.children[4].disabled=!modern||art;
      row.children[5].disabled=!r.id;
      info.textContent=r.ambiguous?'请选一段':r.fallback?'借用待机':!r.id?'待选择':r.fromFile?'按文件名匹配':r.alias?'按别名匹配':r.manual?'手动选择':'已匹配';
      info.className=!r.id?'bad':r.fallback||r.alias?'warn':'ok';
    });
    const unused=c.clips.filter(a=>!used.has(a.id));
    el.unused.textContent=el.unused.title='未使用的动画 '+unused.length+' 个  '+unused.map(x=>x.name).join('、');
    el.shapes.replaceChildren();
    if (s.shapes) {
      for (const k of SHAPES) {
        const tag=document.createElement('span'),found=s.shapes.names.includes(k);
        tag.className='tag '+(found?'ok':'warn');tag.textContent=(found?'✓ ':'缺少 ')+k;
        el.shapes.append(tag);
      }
      const summary=document.createElement('span');
      summary.className='muted';
      summary.textContent=s.shapes.names.length+' 种表情 · '+s.shapes.groups.length+' 个实例';
      summary.title=s.shapes.groups.map((names,i)=>'#'+(i+1)+' '+names.join(', ')).join('\n');
      el.shapes.append(summary);
    } else el.shapes.textContent=loading?'正在加载模型并检测表情…':s.shapeError || '等待模型';
    if (s.choiceName!==s.name) {s.choices={};s.choiceName=s.name;}
    const {errors,warnings,conflicts}=check(s);
    if(s.normals?.issues.length && !s.fixNormals)warnings.push('眨眼或张嘴可能引起全身闪白，可在「角色与模型」开启表情法线修复。');
    checkTracks(s,errors,warnings);
    if(art && !canExplain(s))warnings.push('缺少独立讲解动画，语音不会自动切换动作');
    if (s.evidence||trackCheck)resolveRows(s.rows).forEach((r,i)=>{
      const reading=document.createElement('small');
      reading.className='reading';
      const note=s.analysis?.[r.id];
      reading.textContent=note?.signals?.length && !note.curve?'面部线索':KIND[note?.kind]||(trackCheck?'分析中':'待检查');
      el.rows.children[i].children[3].append(reading);
    });
    renderConflicts(s,conflicts);
    const blocked=s.removalIssue?.choices===s.choices && conflicts.some(a=>s.choices[a.id]?.action==='remove');
    el.generate.textContent=blocked?'重新核对引用':conflicts.length?'核对并生成':'生成数字人';
    const dependencyErrors=features.order.map(n=>report.rows[n]).filter(r=>!r.ready&&!r.auto).map(r=>r.message);
    const pending=features.order.filter(n=>report.rows[n].auto);
    if(pending.length)warnings.push('生成时自动安装或解析 '+pending.join('、'));
    for(const r of Object.values(report.rows))if(r.code==='duplicate'&&!features.order.includes(r.name))
      warnings.push(r.message+'（本次未使用，可在工程依赖注入中核对）');
    errors.unshift(...api.environment(s,report));
    if(art && s.sourceId && conflicts.some(a=>a.type==='template'&&a.id!==s.sourceId &&
      ['overwrite','backup','remove'].includes(s.choices[a.id]?.action)))errors.unshift('使用其他面部表现来源时请填写新的模板名');
    el.report.hidden=false;
    el.checkCount.textContent=[errors.length?errors.length+' 项待处理':'',warnings.length?warnings.length+' 条提示':''].filter(Boolean).join('，');
    el.report.replaceChildren();
    for(const [items,tone] of [[errors,'bad'],[warnings,'warn']])for(const msg of items){
      const line=document.createElement('div');
      line.className='ct-note '+tone;
      line.textContent=msg;
      el.report.append(line);
    }
    if(!errors.length && !warnings.length)el.report.textContent='检查通过，可以生成。';

    el.report.className='report '+(errors.length||warnings.length?'':'ok');
    el.generate.disabled=!!errors.length || !!loading || !!trackCheck;
    const hint=markIssues(s,errors,conflicts,dependencyErrors);
    if(blocked && !el.generate.disabled){
      issueTarget=el.conflicts.querySelector('.ct-removal-note')||el.conflicts;
      if(!warnings.length)el.report.textContent='';
      const notice=document.createElement('div');
      notice.textContent='尚未写入。请调整同名资源的处理方式，或处理引用后重新核对。';
      el.report.prepend(notice);
      el.report.className='report warn';
      el.checkCount.textContent='删除受阻';
      status('查看删除受阻原因  ›','bad');
      return;
    }
    status(loading?'正在检查模型…':trackCheck?'正在检查动画…':errors.length?
      hint+'  ›':warnings.length?'检查通过，'+warnings.length+' 条提示  ›':'检查通过  ›',loading||trackCheck?'':errors.length?'warn':'ok');
  }
  el.generate.onclick=async()=>{
    if (busy || el.generate.disabled || !state) return;
    const {plan}=check(state);
    if (plan.length && el.review.hidden) {
      const removal=plan.some(p=>p.action==='remove');
      if(removal){
        const s=state,choices=s.choices;
        const scan=await runPanelTask(s,task=>api.reviewRemoval(task,plan),'正在核对其他场景引用…');
        if(!scan||disposed||s!==state||s.choices!==choices)return;
        s.removalIssue=scan.tone==='bad'?{choices,message:scan.text}:null;
        refresh();
        if(s.removalIssue){
          jump(el.conflicts.querySelector('.ct-removal-note')||el.conflicts);
          return;
        }
        if(el.generate.disabled)return;
      }
      const t=plan.find(p=>p.asset.type==='template' && p.action!=='rename');
      const n=t?api.instances(t.asset.id):0;
      el.reviewText.textContent=[el.scene.textContent,el.output.textContent,
        '将为最终绑定的模型、材质和贴图开启预加载，共享资源的设置也会改变。',
        state.fixNormals?'将绑定 CTMorphNormals 下的表情法线修复副本，保留原模型。':'',
         '将核验并挂载 '+facePolicy(state).order.join(' → ')+'，缺失的内置脚本会自动安装。',el.instancePath.textContent,workflows[state.workflow],summary(plan),
        n?'更新当前场景的关联实例，Root 下已有 '+n+' 个直属实例，不重复创建。':'在当前场景 Root 下新增一个直属实例，保留已有实例的层级。',
        removal?'删除不可撤销。将检查其他场景及资源引用，验证新资源后再删除旧 ID。':''
      ].filter(Boolean).join('\n\n');
      el.review.hidden=false;el.body.hidden=true;el.review.scrollTop=0;el.cancel.textContent='返回修改';
      el.generate.textContent=removal?'确认删除并生成':'确认并生成';
      el.generate.classList.toggle('danger',removal);
      status('请核对资源 ID 和处理方式',removal?'bad':'warn');
      el.cancel.focus();
      return;
    }
    const reviewed=!el.review.hidden;
    resetReview();
    let blockedBeforeWrite=false;
    busy=true; el.body.inert=true;el.status.disabled=true;
    showPage('output',true);
    el.generate.disabled=el.cancel.disabled=el.close.disabled=true;
    el.result.hidden=true;
    try {
      const request=state;
      result=await api.generate({...state,reviewed},status,()=>!disposed && state===request && !!request.context);
      if (disposed) return;
      status('生成成功 · '+result.name+'  #'+result.id,'ok');
      el.checkCount.textContent='';
      el.report.textContent='模板 #'+result.id+' · 状态机 #'+result.stateId+' · '+result.count+' 个动作 · '+result.scripts+' 个脚本 · 已验证挂载、顺序及引用\n'+
        (state.workflow==='art'?'美术动画，原始资源已保留':advanced(state)?MODES[state.mouthDriveMode]+'，原动画已保留':'已处理 '+result.repaired+' 段口型冲突')+'。请在 TinyApp 验证运行效果。';
      el.report.className='report ok';el.result.hidden=false;el.cancel.textContent='完成';
      if(result.firstFrame?.changed)el.report.textContent+=' 已补齐 '+result.firstFrame.changed+' 项首帧资源。';
      if(result.firstFrame?.error){
        status('模板已生成 #'+result.id+' · 预加载未完成','warn');
        el.report.textContent+=' '+result.firstFrame.error+'。请在「角色与模型」补齐预加载，无需重新生成模板。';
        el.report.className='report warn';
      }
      if(result.firstFrame?.missing.length){
        el.report.textContent+=' 首帧资源缺失，请检查 #'+result.firstFrame.missing.join('、#');
        el.report.className='report warn';
      }
      if(result.normalCopy){
        state.normalCopy=result.normalCopy;
        el.report.textContent+=' 已绑定表情法线修复副本 #'+result.normalCopy+'。';
        showNormals(state);
      }
      if (result.backups?.length) el.report.textContent+=' 已保留 '+result.backups.map(x=>x.name+' #'+x.id).join('、');
      state.catalog=api.scan(state.catalog.folder.id);
      showFirstFrame(state);
      motionSummary(state);
      state.choices={};el.conflicts.hidden=true;
    } catch(e) {
      const failure=e.message;
      if (state && api.same(state)) {
        try { state.catalog=api.scan(state.catalog.folder.id); } catch { /* Folder removed. */ }
        // Keep only choices the user reviewed against the same resource revision.
        const conflicts=check(state).conflicts;
        const prior=state.choices;
        state.choices={};
        for(const a of conflicts){
          try{
            const choice=prior[a.id];
            if(choice && choice.stamp===api.stamp(a.id))state.choices[a.id]=choice;
          }catch{ /* No longer available. Require an explicit choice on refresh. */ }
        }
        if(e.removalBlocked && conflicts.some(a=>state.choices[a.id]?.action==='remove')){
          state.removalIssue={choices:state.choices,message:failure};
          blockedBeforeWrite=true;
        }
        renderConflicts(state,conflicts);
        if(conflicts.length)el.generate.textContent='核对并生成';
      }
      el.checkCount.textContent='';status(failure,'bad'); issueTarget=el.report;el.report.textContent=failure;el.report.className='report bad';
    } finally {
      busy=false;
      el.body.inert=false;
      el.cancel.disabled=el.close.disabled=false;
      if (!disposed) {
        el.status.disabled=false;el.form.scrollTop=el.form.scrollHeight;
        if(blockedBeforeWrite){
          refresh();
          jump(el.conflicts.querySelector('.ct-removal-note')||el.conflicts);
        }
        if(result)for(const badge of el.nav.querySelectorAll('.ct-count')) badge.hidden=true;
      }
    }
  };
}
mount();
