import {helpButton} from './anim-help.js';
import {NAV,eventDefaults,variantPlan} from './variants.js';

import {actionLabel,captions} from './animation-names.js';

const navigation={
  navigator_start:'入场时',navigator_wait:'等待游客时',navigator_walk:'走路时',navigator_run:'跑步时',
  navigator_stop:'到达点位时',navigator_over:'路线结束时'
};
const placeholders={explainTarget:'沿用讲解动作',customEvent:'例如 guide:wave',customTarget:'请选择互动动作',speechSlot:'assistant'};
const fields=Object.keys(eventDefaults).map(key=>[key,captions[key].title,captions[key].description,placeholders[key]]);

export function eventView(el,option,refresh) {
  const controls=new Map();
  for(const [key,box] of [['receiveStart',el.navRows],['receiveAssistant',el.eventSources],['customEnabled',el.customFields]]) {
    const heading=box.parentElement.querySelector('h3'),help=helpButton(key,heading.textContent);
    heading.append(help.button);
    box.before(help.guide);
  }
  function selectState(sel,rows,current,display) {
    for(const r of rows)if(r.key)option(sel,display(r.key),r.key);
    if(current && !rows.some(r=>r.key===current))option(sel,'已移除 · '+current,current);
    sel.value=current;
  }
  function render(s) {
    controls.clear();
    for(const box of [el.facingFields,el.eventSources,el.customFields,el.speechFields,el.navRows])box.replaceChildren();
    const values=s.eventOptions;
    const {groups}=variantPlan(s);
    const display=name=>actionLabel(name,groups);
    for(const [key,title,hint,placeholder] of fields) {
      const custom=key.startsWith('custom'),speech=key==='speechSlot'||key==='releaseDelay';
      const section=key==='faceCamera'?el.facingFields:speech?el.speechFields:custom?el.customFields:el.eventSources;
      if(key==='assistantActions') {
        const box=document.createElement('fieldset'),legend=document.createElement('legend'),help=document.createElement('small');
        box.className='ct-action-filter';legend.textContent=title;help.textContent=hint;
        box.append(legend,help);
        const names=new Set(s.rows.map(r=>r.key).filter(Boolean));
        const selected=new Set(values[key].split(/[\s,，、]+/).filter(Boolean));
        for(const name of new Set([...names,...selected])) {
          const label=document.createElement('label'),check=document.createElement('input');
          check.type='checkbox';check.checked=selected.has(name);
          check.onchange=()=>{
            if(check.checked)selected.add(name);else selected.delete(name);
            values[key]=[...selected].join(',');refresh();
          };
          label.append(check,names.has(name)?display(name):name+' · 已移除');box.append(label);
        }
        section.append(box);controls.set(key,box);continue;
      }
      const label=document.createElement('label'),caption=document.createElement('span');
      const select=key.endsWith('Target'),input=document.createElement(select?'select':'input');
      const desc=document.createElement('small');
      caption.textContent=title;desc.textContent=hint;
      input.dataset.eventOption=key;input.setAttribute('aria-label',title);input.title=hint;
      const type=typeof eventDefaults[key];
      if(select) {
        option(input,placeholder,'');
        selectState(input,s.rows,values[key],display);
      } else if(type==='boolean') {
        input.type='checkbox';input.checked=values[key];label.className='ct-switch';
      } else {
        input.type=type==='number'?'number':'text';
        if(type==='number'){input.min='0';input.step='any';input.required=true;}
        input.value=values[key];input.placeholder=placeholder||'';
      }
      input[select||type==='boolean'?'onchange':'oninput']=()=>{
        values[key]=type==='boolean'?input.checked:type==='number'?input.valueAsNumber:input.value.trim();
        refresh();
      };
      label.append(caption,input,desc);section.append(label);
      controls.set(key,label);
    }
    for(const [event,base] of Object.entries(NAV)) {
      const label=document.createElement('label'),sel=document.createElement('select'),text=document.createElement('span');
      const hint=document.createElement('small');
      text.textContent=navigation[event];hint.textContent='播放的动作';text.append(hint);
      sel.setAttribute('aria-label',navigation[event]+'播放的动作');sel.title=navigation[event]+'播放所选动画。选择「沿用原动作」可恢复原有安排。';
      option(sel,'默认 · '+display(base),'*');option(sel,'沿用原动作','');
      const target=s.navTargets[event]??'*';
      selectState(sel,s.rows,target==='*'?'':target,display);
      sel.value=target;
      sel.onchange=()=>{
        if(sel.value==='*')delete s.navTargets[event];else s.navTargets[event]=sel.value;
        refresh();
      };
      label.append(text,sel);el.navRows.append(label);
    }
  }
  function update(s) {
    const options=s.eventOptions;
    el.speechFields.hidden=!el.autoExplain.checked;
    for(const [key,label] of controls) {
      if(key.startsWith('custom'))label.hidden=key!=='customEnabled'&&!options.customEnabled;
      else if(label.parentElement===el.eventSources)label.hidden=key!=='receiveAssistant'&&!options.receiveAssistant;
    }
    const plan=variantPlan(s);
    const facing=controls.get('faceCamera');
    if(facing){
      const input=facing.querySelector('input'),hint=facing.querySelector('small');
      input.disabled=!plan.enabled;
      const activate=el.variantMode?'选择「手动设置」或启用多段轮换':'开启「自定义动作播放」';
      hint.textContent=plan.enabled?input.title:activate+'后可设置。行走和跑步时保持移动方向。';
    }
    for(const [i,event] of Object.keys(NAV).entries()) {
      const sel=el.navRows.children[i]?.querySelector('select');
      if(sel)sel.options[0].textContent='默认 · '+(s.variantMode==='auto'&&!plan.groups[NAV[event]]?'沿用原动作':actionLabel(NAV[event],plan.groups));
    }
  }
  return {render,update};
}
