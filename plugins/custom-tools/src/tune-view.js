import {icon} from './view.js';
import {actionName} from './animation-names.js';
import {eventView} from './event-view.js';
import {motionEditor} from './tune-service.js';
import {renderTuneMatrix} from './tune-matrix.js';
import styles from './tune.css' with {type:'text'};
import matrix from './tune-matrix.css' with {type:'text'};

const node=(tag,text,cls)=>{
  const element=document.createElement(tag);
  if(text)element.textContent=text;
  if(cls)element.className=cls;
  return element;
};
const option=(sel,text,value)=>sel.add(new Option(text,String(value)));
const number=(value,min,title)=>{
  const input=node('input');
  input.type='number';input.min=String(min);input.step='any';input.value=value??'';
  input.title=title;input.setAttribute('aria-label',title);return input;
};
const markup=`
<header data-tune="handle">
  <span class="ct-logo">${icon('film')}</span>
  <div class="grow"><h1>数字人动画微调</h1><div class="ct-context ell" data-tune="context"></div></div>
  <button class="ct-close" data-tune="close" title="关闭 (Esc)" aria-label="关闭动画微调">${icon('close')}</button>
</header>
<div class="ct-tune-body" data-tune="body">
  <div class="ct-tune-picker">
    <select data-tune="target" aria-label="要微调的数字人"></select>
    <button data-tune="use" class="ct-soft" title="读取选中的数字人根节点、Model 或模板">使用选中项</button>
    <button data-tune="reload" class="ct-link" title="从场景与资源重新读取">${icon('refresh')}重新读取</button>
  </div>
  <div data-tune="summary" class="ct-tune-summary">
    <span class="muted" data-tune="counts"></span>
    <label data-tune="syncBox"><input type="checkbox" data-tune="sync"><span data-tune="syncLabel"></span></label>
  </div>
  <div class="ct-tune-tabs" data-tune="tabs">
    <button data-section="actions">动作列表</button><button data-section="rules">播放规则</button><button data-section="matrix">动作过渡</button>
  </div>
  <div class="ct-content" data-tune="content">
    <div class="ct-tune-empty" data-tune="empty"></div>
    <div data-tune="actions" hidden></div>
    <div data-tune="rules" hidden>
      <div class="ct-group ct-variant-box">
        <div class="ct-variant-status">
          <label class="ct-switch">自定义动作播放<input type="checkbox" data-tune="enabled"></label>
          <label>多段动画<select data-tune="order"><option value="sequence">顺序轮换</option><option value="random">随机轮换</option></select></label>
        </div>
        <div data-tune="facingFields" class="ct-events"></div>
        <div data-tune="events">
          <section class="ct-event-section"><h3>导航动作</h3><div data-tune="navRows" class="ct-nav-rows"></div></section>
          <section class="ct-event-section"><h3>动作点播</h3><div data-tune="eventSources" class="ct-events"></div></section>
          <section class="ct-event-section"><h3>互动动作</h3><div data-tune="customFields" class="ct-events"></div></section>
        </div>
        <label class="ct-switch">有语音时自动讲解<input type="checkbox" data-tune="autoExplain"></label>
        <div data-tune="speechFields" class="ct-events"></div>
      </div>
    </div>
    <div data-tune="matrix" hidden></div>
  </div>
</div>
<div data-tune="review" class="review" hidden>
  <h2 data-tune="title"></h2><div data-tune="scope" class="report"></div>
  <div data-tune="changes" class="report"></div>
</div>
<footer>
  <div class="progress grow" data-tune="status" role="status"></div>
  <button data-tune="back">关闭</button>
  <button class="primary" data-tune="save">核对并保存</button>
</footer>`;

// This window has its own draft. It never invokes the generation wizard,
// including when launched from the wizard's animation page.
export function mountTune(host,editor,runtime,api,wizard,viewport) {
  const service=motionEditor(editor,runtime,api),panel=node('section',null,'panel ct-tune');
  panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label','数字人动画微调');
  panel.innerHTML=markup;
  host.append(node('style',styles+'\n'+matrix),panel);
  const el=Object.fromEntries([...panel.querySelectorAll('[data-tune]')].map(o=>[o.dataset.tune,o]));
  let session,draft,section='actions',busy=false,pending,restore=false,controller,drag,initialAdd;
  const eventFields=eventView(el,option,changed);
  const dirty=()=>!!session && (JSON.stringify(session.initial)!==JSON.stringify(draft)||!!initialAdd?.value);
  function note(text,kind=''){
    el.status.textContent=text;el.status.title=text;el.status.className='progress grow '+kind;
  }
  function place(x,y){
    const maxX=Math.max(0,viewport.clientWidth-panel.offsetWidth),maxY=Math.max(0,viewport.clientHeight-panel.offsetHeight);
    panel.style.left=Math.max(0,Math.min(maxX,x??maxX/2))+'px';
    panel.style.top=Math.max(0,Math.min(maxY,y??maxY/2))+'px';
  }
  el.handle.onpointerdown=e=>{
    if(e.target.closest('button'))return;
    drag=[e.clientX-panel.offsetLeft,e.clientY-panel.offsetTop];el.handle.setPointerCapture(e.pointerId);
  };
  el.handle.onpointermove=e=>{if(drag)place(e.clientX-drag[0],e.clientY-drag[1]);};
  el.handle.onlostpointercapture=()=>drag=null;
  const resize=new ResizeObserver(()=>{if(!panel.hidden)place(panel.offsetLeft,panel.offsetTop);});
  resize.observe(viewport);
  function changed(){
    if(!session)return;
    const writable=!!editor.call('permissions:write')&&api.same(session);
    el.counts.textContent='状态机 #'+session.id+' · '+draft.rows.length+' 个动作 · '+draft.pairs.length+' 条定向过渡';
    el.save.disabled=!writable||!dirty();
    if(section==='rules'){
      el.events.hidden=el.order.disabled=!el.enabled.checked;
      eventFields.update(draft);
    }
    if(!writable)note('只读，请检查当前场景和编辑权限','warn');
    else if(dirty())note('修改尚未保存，核对后才会写入。','warn');
    else note(section==='matrix'&&!session.hasTiming?'旧图按现有时长推断默认值，可单独固定每格。':'已读取现有配置，修改后可直接保存。');
  }
  function renderActions(){
    const pendingName=initialAdd?.value,selectedClip=initialAdd?.nextElementSibling?.value;
    const table=node('div',null,'ct-tune-actions');
    const missing=draft.rows.filter(r=>!session.clips.has(r.id));
    const notice=node('div',null,'ct-tune-missing');
    notice.hidden=!missing.length;
    if(missing.length){
      notice.append(node('span','缺少有效动画 · '+missing.map(r=>actionName(r.key)).join('、'),'warn'));
      const choices=session.suggestions.filter(item=>session.clips.get(item.id)?.verified&&missing.some(r=>r.key===item.key));
      if(choices.length){
        const fill=node('button','从模板补齐 '+choices.length+' 项','ct-soft');
        fill.dataset.tuneRestore='';
        fill.title=choices.map(c=>actionName(c.key)+' → #'+c.id).join('、');
        fill.onclick=()=>{
          for(const item of choices){
            const row=draft.rows.find(r=>r.key===item.key);
            if(row&&!session.clips.has(row.id)&&session.clips.get(item.id)?.verified)row.id=item.id;
          }
          renderActions();changed();
        };
        notice.append(fill);
      }
    }
    const head=node('div',null,'ct-tune-row muted');
    for(const title of ['动作','动画资源','循环','速度 ×','切入（秒）'])head.append(node('span',title));
    table.append(head);
    function selectClip(id){
      const select=node('select');
      option(select,'选择动画…',0);
      const repairs=[];
      for(const clip of session.clips.values()){
        const original=/^CTAnimationFix_(\d+)_/.exec(clip.name)?.[1];
        const label=original?(session.clips.get(+original)?.name||'动画')+' · 道具修复':clip.name;
        option(select,label+'  #'+clip.id,clip.id);
        if(clip.propCopy)repairs.push([clip,select.lastElementChild]);
      }
      if(id&&!session.clips.has(id))option(select,'已丢失 #'+id,id);
      select.value=String(id||0);
      // A model can be reimported while the draft is open. Show a stale
      // selection in its current slot only, never in the list of new choices.
      select.onfocus=()=>{
        for(const [clip,item] of repairs){
          if(clip.verified)continue;
          if(!item.selected){item.remove();continue;}
          item.textContent='道具副本需重新验证 #'+clip.id;
          item.disabled=true;
        }
      };
      select.onfocus();
      return select;
    }
    for(const row of draft.rows){
      const line=node('div',null,'ct-tune-row'),name=actionName(row.key),caption=node('div');
      line.dataset.tuneRow=row.key;
      caption.append(node('b',name));
      if(name!==row.key)caption.append(node('small',row.key));
      const sel=selectClip(row.id),loop=node('input'),speed=number(row.speed,0,name+' 播放速度'),enter=number(row.blend,0,name+' 切入过渡秒数');
      sel.setAttribute('aria-label',name+' 动画');sel.title=session.clips.get(row.id)?.name||'';
      loop.type='checkbox';loop.checked=!!row.loop;loop.setAttribute('aria-label',name+' 循环');
      speed.dataset.speed='';enter.dataset.enter='';speed.required=true;
      enter.placeholder=String(draft.blend);enter.title='留空跟随默认过渡，填 0 直接切换';
      sel.setAttribute('aria-invalid',String(!session.clips.has(row.id)));
      sel.onchange=()=>{
        const wasMissing=!session.clips.has(row.id);
        row.id=Number(sel.value);
        const old=session.initial.rows.find(r=>r.key===row.key);
        if(old?.fallback&&row.id===old.id)row.fallback=true;else delete row.fallback;
        sel.title=session.clips.get(row.id)?.name||'';
        const isMissing=!session.clips.has(row.id);
        if(wasMissing!==isMissing)renderActions();
        changed();
      };
      loop.onchange=()=>{row.loop=loop.checked;changed();};
      speed.oninput=()=>{row.speed=speed.valueAsNumber;changed();};
      enter.oninput=()=>{if(!enter.value&&!enter.validity.badInput)delete row.blend;else row.blend=enter.valueAsNumber;changed();};
      line.append(caption,sel,loop,speed,enter);
      if(!session.initial.rows.some(r=>r.key===row.key)){
        const del=node('button','移除','ct-link');
        del.onclick=()=>{
          draft.rows=draft.rows.filter(r=>r!==row);
          draft.pairs=draft.pairs.filter(p=>p.from!==row.key&&p.to!==row.key);
          renderActions();changed();
        };
        caption.append(del);
      }
      table.append(line);
    }
    const add=node('div',null,'ct-tune-add'),key=initialAdd=node('input'),clip=selectClip(0),btn=node('button','＋ 添加动作','ct-soft');
    if(pendingName)key.value=pendingName;
    if(selectedClip)clip.value=selectedClip;
    key.placeholder='新动作名';key.setAttribute('aria-label','新动作名');key.dataset.newAction='';
    clip.setAttribute('aria-label','新动作动画');clip.dataset.newClip='';
    key.oninput=changed;
    btn.onclick=()=>{
      const name=key.value.trim();
      if(!/^[\p{L}\p{N}_-]+$/u.test(name)||['START','ANY','END','__proto__','constructor','prototype'].includes(name)||draft.rows.some(r=>r.key===name)){
        note('请填写有效且不重复的动作名。','bad');key.focus();return;
      }
      if(!Number(clip.value)){note('请选择新动作要播放的动画。','bad');clip.focus();return;}
      draft.rows.push({key:name,id:Number(clip.value),custom:true,loop:false,speed:1});
      initialAdd=null;
      renderActions();changed();el.actions.querySelector('.ct-tune-add').scrollIntoView({block:'nearest'});
    };
    add.append(key,clip,btn);
    const hint=node('p','切入时间留空跟随默认值，填 0 直接切换。新增动作后可在「动作过渡」补齐缺少的方向。','muted');
    el.actions.replaceChildren(notice,table,add,hint);
  }
  function show(key){
    if(!session)return;
    if(section==='actions'&&initialAdd?.value&&key!=='actions'){
      note('请先添加新动作，或清空尚未添加的动作名。','warn');initialAdd.focus();return;
    }
    section=key;
    for(const b of el.tabs.children){
      const active=b.dataset.section===key;
      b.setAttribute('aria-pressed',String(active));el[b.dataset.section].hidden=!active;
    }
    if(key==='actions')renderActions();
    if(key==='rules'){
      el.enabled.checked=draft.variantMode==='on';el.order.value=draft.variantOrder;
      el.autoExplain.checked=draft.autoExplain;eventFields.render(draft);
    }
    if(key==='matrix')renderTuneMatrix(el.matrix,draft,changed);
    el.content.scrollTop=0;changed();
  }
  for(const b of el.tabs.children)b.onclick=()=>{if(b.dataset.section!==section)show(b.dataset.section);};
  el.enabled.onchange=()=>{draft.variantMode=el.enabled.checked?'on':'off';changed();};
  el.order.onchange=()=>{draft.variantOrder=el.order.value;changed();};
  el.autoExplain.onchange=()=>{draft.autoExplain=el.autoExplain.checked;changed();};
  function load(key,keep=false){
    session=draft=pending=initialAdd=null;
    el.target.replaceChildren();option(el.target,'选择场景数字人或 Template…','');
    const list=service.targets();
    for(const type of [false,true]){
      const group=node('optgroup');group.label=type?'角色模板':'当前场景';
      for(const t of list.filter(o=>o.template===type)){
        const label=t.template?'模板 · '+t.name+' #'+t.id:'实例 · '+t.name+' · '+t.id.slice(0,8);
        group.append(new Option(label,t.key));
      }
      if(group.children.length)el.target.append(group);
    }
    const desired=key??service.selected(list);
    el.target.value=desired||'';
    el.context.textContent=api.destination()?.name||'等待场景';
    el.save.disabled=true;
    for(const chunk of [el.tabs,el.summary,el.actions,el.matrix,el.rules])chunk.hidden=true;
    el.empty.hidden=false;el.empty.textContent='在上方选择数字人，或在层级中选中角色、Model 后点「使用选中项」。';
    note('可直接读取已经生成的动画配置。');
    if(!desired)return;
    try{session=service.open(desired);}catch(e){el.empty.textContent=e.message;note('暂时无法读取，请检查选择。','bad');return;}
    draft=structuredClone(session.initial);
    el.context.textContent+='  /  '+session.graph.get('name')+'  #'+session.id;
    el.context.title=el.context.textContent;
    el.empty.hidden=true;el.tabs.hidden=el.summary.hidden=false;
    el.tabs.querySelector('[data-section=rules]').disabled=!session.hasScript;
    el.syncBox.hidden=!session.tpl||session.target.template;
    el.syncLabel.textContent='同步动画绑定和规则到模板 #'+(session.tpl?.id||'');
    el.syncBox.title='状态机始终共享。取消勾选仅将动画绑定和播放规则保留在当前实例。';
    if(!keep)el.sync.checked=!!session.tpl&&!session.target.template&&!session.missing.length;
    show(keep&&!(section==='rules'&&!session.hasScript)?section:'actions');
  }
  function back(){
    pending=null;el.body.hidden=false;el.review.hidden=true;
    el.save.classList.remove('danger');el.save.textContent='核对并保存';el.back.textContent='关闭';
    if(session)changed();else el.save.disabled=true;
  }
  function review(title,scope,changes,label,task,discard=false){
    pending=task;el.title.textContent=title;el.scope.textContent=scope.join('\n');el.changes.textContent=changes.join('\n');
    el.body.hidden=true;el.review.hidden=false;el.review.scrollTop=0;
    el.save.classList.toggle('danger',discard);el.save.textContent=label;el.save.disabled=false;
    el.back.textContent='返回修改';el.back.focus();note(discard?'尚有未保存的改动':'确认后在原 ID 上更新，不会重新生成角色。','warn');
  }
  function switchTo(task){
    if(busy)return;
    if(!dirty()){task();return;}
    review('放弃未保存的修改？',['重新读取、切换角色或关闭会丢弃本次修改。'],[],'放弃修改',()=>{back();task();},true);
  }
  el.target.onchange=()=>{const key=el.target.value;el.target.value=session?.target.key||'';switchTo(()=>load(key));};
  el.use.onclick=()=>{
    const key=service.selected(service.targets());
    if(!key){note('请在层级或 Assets 中选中一个角色、Model 或模板。','warn');return;}
    switchTo(()=>load(key));
  };
  el.reload.onclick=()=>switchTo(()=>load(session?.target.key,true));
  function close(){
    controller?.abort();panel.hidden=true;
    if(restore)wizard.hidden=false;
    restore=false;session=draft=pending=initialAdd=null;
    el.actions.replaceChildren();el.matrix.replaceChildren();
  }
  function cancel(){
    if(busy)return;
    if(pending)back();else switchTo(close);
  }
  el.close.onclick=el.back.onclick=cancel;
  el.save.onclick=async()=>{
    if(busy||el.save.disabled)return;
    if(pending){await pending();return;}
    if(!session)return;
    if(initialAdd?.value){note('请先完成新动作的添加。','bad');initialAdd.focus();return;}
    let plan;
    try{plan=service.plan(session,draft,el.sync.checked);}
    catch(e){note(e.message,'bad');return;}
    const key=session.target.key;
    review('核对动画修改',plan.scope,plan.changes,'确认保存',async()=>{
      busy=true;controller=new AbortController();
      el.close.disabled=el.save.disabled=el.back.disabled=true;note('正在保存并核对动画…');
      try{
        await service.save(plan,controller.signal);
        if(controller.signal.aborted)return;
        back();load(key,true);
        if(session)note('已保存并重新读取，可继续微调。','ok');
      }catch(e){
        if(!controller.signal.aborted){back();note(e.message,'bad');}
      }finally{
        busy=false;el.close.disabled=el.back.disabled=false;
      }
    });
  };
  return {
    active:()=>!panel.hidden,cancel,close,
    dispose(){controller?.abort();resize.disconnect();},
    open(key){
      if(!panel.hidden)return;
      restore=!wizard.hidden;wizard.hidden=true;panel.hidden=false;
      back();load(key);place();
    }
  };
}
