import {helpButton,sectionSummary} from './anim-help.js';
import {actionLabel,captions,interactionHint} from './animation-names.js';
import {BASE,NAV,navSuffix} from './variants.js';
import css from './anim-inspector.css' with {type:'text'};

const path='components.script.scripts.ctAnimVariants.attributes.';
const sections=[
  ['播放设置',['overrideEnabled','randomize']],
  ['导航动作',Object.keys(NAV).flatMap(event=>['receive'+navSuffix(event),'target'+navSuffix(event)])],
  ['动作点播',['receiveAssistant','listenController','listenApp','listenEntity','assistantActions','explainTarget']],
  ['互动动作',['customEnabled','customEvent','customEntity','customTarget']],
  ['语音联动',['autoExplain','speechSlot','releaseDelay']]
];

// Graph states are per model, while classic script metadata is project-wide.
// Keep the original attribute and binding so overrides and history still work.
export function graphOptions(graph,bindings={}) {
  const bound=Object.keys(bindings).filter(k=>k.startsWith('Base:') && bindings[k]?.asset).map(k=>k.slice(5));
  const base=Object.values(graph?.layers||{}).find(l=>l.name==='Base');
  const states=base?Object.values(base.states||{}).map(id=>graph.states?.[id]?.name):graph?[]:bound;
  const names=new Set(states.filter(name=>name && !['START','END','ANY'].includes(name) &&
    bindings['Base:'+name]?.asset));
  const rank=name=>{
    const i=BASE.indexOf(name.replace(/_?\d+$/,''));
    return i<0?BASE.length:i;
  };
  return [...names].sort((a,b)=>rank(a)-rank(b) || a.localeCompare(b,'en',{numeric:true}));
}

function controlFor(field,key,title) {
  const multi=key==='assistantActions';
  const control=document.createElement(multi?'details':'select');
  control.className='custom-tools-anim-choice';
  control.dataset.target=key;
  control.setAttribute('aria-label',title);
  const writable=()=>field.enabled!==false && !field.readOnly && !field.destroyed;
  const commit=value=>{
    if(writable() && value!==field.value)field.value=value;
  };
  if(!multi)control.onchange=()=>commit(control.value);
  control.addEventListener('keydown',e=>e.stopPropagation());
  const blank=key==='customTarget'?'请选择互动动作':key==='explainTarget'?'沿用讲解动作':'沿用创建时的设置';
  let signature;
  function refresh(names,labels) {
    const display=name=>labels.get(name)||actionLabel(name);
    const value=field.value||'';
    const next=JSON.stringify([[...labels],value,writable()]);
    if(signature===next)return;
    signature=next;
    control.replaceChildren();
    if(!multi) {
      for(const name of names)control.add(new Option(display(name),name));
      if(value && !names.includes(value)) {
        const missing=new Option(value+' · 未绑定',value);
        missing.disabled=true;
        control.add(missing);
      }
      control.add(new Option(blank,''));
      control.value=value;
      control.disabled=!writable() || !names.length;
      control.classList.toggle('custom-tools-unbound',!!value&&!names.includes(value));
      control.title=names.length?captions[key].description:'请先为当前角色添加动画';
      return;
    }
    const summary=document.createElement('summary');
    const selected=new Set(value.split(/[\s,，、]+/).filter(Boolean));
    summary.textContent=selected.size?[...selected].map(display).join('、'):'全部动作';
    summary.title=captions[key].description;
    control.append(summary);
    for(const name of new Set([...names,...selected])) {
      const row=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';check.checked=selected.has(name);check.disabled=!writable();
      check.onchange=()=>{
        if(check.checked)selected.add(name);else selected.delete(name);
        commit([...selected].join(','));
      };
      row.append(check,names.includes(name)?display(name):name+' · 未绑定');
      control.append(row);
    }
  }
  field.dom.classList.add('custom-tools-anim-original');
  field.dom.after(control);
  return {refresh,dispose(){
    control.remove();
    field.dom?.classList.remove('custom-tools-anim-original');
  }};
}

function decorate(panel,entity,assets) {
  const inspector=panel._attributesInspector,controls=[],summaries=[],cleanup=[],graphListeners=[];
  let graph,disposed=false,queued=false;
  const tracked=[];
  const listen=(emitter,event,fn,list=cleanup)=>{
    const handle=emitter?.on?.(event,fn);
    if(handle?.unbind)list.push(()=>handle.unbind());
    else if(emitter?.off)list.push(()=>emitter.off(event,fn));
  };
  const clear=list=>list.splice(0).forEach(dispose=>dispose());
  const schedule=()=>{
    if(queued||disposed)return;
    queued=true;
    queueMicrotask(()=>{queued=false;if(!disposed)refresh();});
  };
  function refresh() {
    const id=entity.get('components.anim.stateGraphAsset');
    const asset=id!=null?assets.get(Number(id)):null;
    if(graph!==asset){
      clear(graphListeners);
      graph=asset;
      for(const type of ['set','unset','insert','remove','move'])listen(graph?.observer||graph,'*:'+type,schedule,graphListeners);
    }
    const bindings=entity.get('components.anim.animationAssets')||{};
    const names=graphOptions(graph?.get('data'),bindings);
    const attrs=inspector.value||entity.get(path.slice(0,-1))||{};
    let groups={};
    try{groups=JSON.parse(attrs.rulesV1||'{}')?.groups||{};}catch{}
    const labels=new Map(names.map(name=>{
      const item=assets.get(Number(bindings['Base:'+name].asset));
      const clip=item?.get('type')==='animation'?item.get('name'):'';
      return [name,actionLabel(name,groups,clip)];
    }));
    for(const c of controls)c.refresh(names,labels);
    const delayRow=inspector.getField(path+'releaseDelay')?.parent.dom;
    delayRow?.classList.toggle('custom-tools-anim-inactive',attrs.autoExplain===false);
    for(const {key,caption,tip} of summaries) {
      const text=sectionSummary(key,attrs);
      if(caption.textContent!==text)caption.textContent=text;
      if(tip){
        const hint=attrs.overrideEnabled===false?'':interactionHint(attrs);
        if(tip.textContent!==hint)tip.textContent=hint;
        tip.hidden=!hint;
      }
    }
  }
  let order=1;
  for(const [title,keys] of sections) {
    const fields=keys.map(key=>[key,inspector.getField(path+key)])
      .filter(([,field])=>field?.dom && field.dom.parentNode===field.parent?.dom);
    if(!fields.length)continue;
    const first=fields[0][1].parent.dom;
    const bar=document.createElement('div'),header=document.createElement('button'),caption=document.createElement('span');
    bar.className='custom-tools-anim-bar';bar.style.order=String(order++);
    header.type='button';header.className='custom-tools-anim-section';
    header.append(title,caption);header.setAttribute('aria-expanded','true');
    const help=helpButton(keys[0],title);
    const tip=keys[0]==='customEnabled'?document.createElement('div'):null;
    summaries.push({key:keys[0],caption,tip});
    bar.append(header,help.button,help.guide);first.before(bar);
    const rows=[];
    for(const [key,field] of fields) {
      tracked.push([key,field.dom]);
      const row=field.parent.dom,prior=row.style.order;
      const meta=captions[key];
      // Preserve the native PCUI label, clipboard buttons, history and original field bindings.
      const label=field.parent.label?.dom;
      const node=label&&[...label.childNodes].find(n=>n.nodeType===3);
      if(node&&meta){
        const old=node.nodeValue,priorTitle=label.getAttribute('title');
        node.nodeValue=meta.title;label.title=meta.description;
        cleanup.push(()=>{node.nodeValue=old;if(priorTitle==null)label.removeAttribute('title');else label.title=priorTitle;});
      }
      if(key==='customEvent'){
        const input=field.dom.querySelector('input');
        if(input){
          const old=input.placeholder;input.placeholder='例如 guide:wave';
          cleanup.push(()=>{input.placeholder=old;});
        }
      }
      rows.push(row);row.style.order=String(order++);
      cleanup.push(()=>{row.style.order=prior;row.classList.remove('custom-tools-anim-folded','custom-tools-anim-inactive');});
      if(/^target[A-Z]|Target$/.test(key)||key==='assistantActions') {
        const c=controlFor(field,key,meta?.title||key);
        controls.push(c);cleanup.push(c.dispose);
        for(const event of ['change','enable','disable','readOnly'])listen(field,event,schedule);
      }
    }
    if(tip){
      tip.className='custom-tools-interaction-tip';tip.style.order=String(order++);
      rows.at(-1).after(tip);rows.push(tip);cleanup.push(()=>tip.remove());
    }
    header.onclick=()=>{
      const fold=header.getAttribute('aria-expanded')==='true';
      header.setAttribute('aria-expanded',String(!fold));
      if(fold)help.toggle(false);
      for(const row of rows)row.classList.toggle('custom-tools-anim-folded',fold);
    };
    cleanup.push(()=>bar.remove());
  }
  listen(inspector,'change',schedule);
  const changed=key=>{
    if(typeof key==='string' && (key==='components'||key.startsWith('components.anim')||
       key.startsWith('components.script.scripts.ctAnimVariants')))schedule();
  };
  for(const type of ['set','unset','insert','remove'])listen(entity,'*:'+type,changed);
  for(const type of ['add','remove'])listen(assets,type,schedule);
  refresh();
  // Script re-parsing can replace the native fields without recreating the Inspector object.
  return {inspector,entity,current:()=>tracked.every(([key,dom])=>
    dom.isConnected&&inspector.getField(path+key)?.dom===dom),
    dispose(){disposed=true;clear(graphListeners);clear(cleanup);}};
}

export function mountAnimInspector(editor,plugin) {
  const root=editor.call('layout.attributes')?.dom;
  if(!root || !globalThis.MutationObserver)return;
  const style=document.createElement('style');style.textContent=css;document.head.append(style);
  const active=new Map();
  function scan() {
    const panels=new Set();
    for(const node of root.querySelectorAll('.script-component-inspector-script')) {
      const panel=node.ui;
      if(panel?._scriptName!=='ctAnimVariants'||!panel._attributesInspector?.getField||panel._entities?.length!==1)continue;
      const entity=panel._entities[0],inspector=panel._attributesInspector;
      if(!entity?.get || !inspector.getField(path+'overrideEnabled'))continue;
      panels.add(panel);
      const old=active.get(panel);
      if(old?.inspector===inspector && old.entity===entity && old.current())continue;
      old?.dispose();
      active.set(panel,decorate(panel,entity,editor.api.globals.assets));
    }
    for(const [panel,item] of active)if(!panels.has(panel)){item.dispose();active.delete(panel);}
  }
  const observer=new MutationObserver(scan);
  observer.observe(root,{childList:true,subtree:true});
  const selection=editor.api.globals.selection?.on?.('change',scan);
  plugin.onDispose(()=>{
    observer.disconnect();selection?.unbind?.();
    for(const item of active.values())item.dispose();
    active.clear();style.remove();
  });
  scan();
}
