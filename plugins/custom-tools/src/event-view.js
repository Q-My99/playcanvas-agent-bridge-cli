import {helpButton} from './anim-help.js';
import {NAV,eventDefaults,variantPlan} from './variants.js';

const navigation={
  navigator_start:'入场',navigator_wait:'等待游客',navigator_walk:'开始行走',navigator_run:'开始跑步',
  navigator_stop:'到达点位',navigator_over:'导航结束'
};
const fields=[
  ['receiveAssistant','接收助手动作','按 assistant_playAnim 的动作名处理。关闭后原助手照常播放，导航接管仍生效。'],
  ['listenController','助手控制器','已有点位脚本通常用此项。接收控制器转发的指令和直接调用的 sdsAssistant.playAnim。'],
  ['listenApp','全局动作消息','app.fire 发给全局。多个角色可能同时响应，独立控制时建议关闭。'],
  ['listenEntity','本模型动作消息','model.fire 只发给当前 Model。父节点不会自动转发。'],
  ['assistantActions','只接收这些动作','全部取消表示接收全部。只勾 idle 即可轮换待机组。未选指令交还原控制器，额外广播忽略。'],
  ['explainTarget','讲解指令目标','仅替换收到的 explain 指令。留空使用讲解组，选具体变体固定播放。语音联动独立生效。','沿用 explain'],
  ['customEnabled','接收自定义事件','用一条业务消息播放指定动作，消息参数不会改变选择。'],
  ['customEvent','业务事件名','名称须完全匹配，不能以 navigator_ 或 assistant_ 开头。','guide:wave'],
  ['customEntity','仅监听本模型','开启时监听 Model.fire，关闭时监听 app.fire 全局广播。'],
  ['customTarget','业务事件目标','收到自定义消息后立即播放此动作或动作组。','请选择动作'],
  ['speechSlot','监听音槽','填写 sdsAudioPlayer 的音槽名，留空使用 assistant。外部音频不会触发。','assistant'],
  ['releaseDelay','停音等待（秒）','短暂停顿时保持讲解，0 表示立即返回待机。暂停播放时立即退出。']
];

export function eventView(el,option,refresh) {
  const controls=new Map();
  for(const [key,box] of [['receiveStart',el.navRows],['receiveAssistant',el.eventSources],['customEnabled',el.customFields]]) {
    const heading=box.parentElement.querySelector('h3'),help=helpButton(key,heading.textContent);
    heading.append(help.button);
    box.before(help.guide);
  }
  function selectState(sel,rows,current) {
    for(const r of rows)if(r.key)option(sel,r.key,r.key);
    if(current && !rows.some(r=>r.key===current))option(sel,'已移除 · '+current,current);
    sel.value=current;
  }
  function render(s) {
    controls.clear();
    for(const box of [el.eventSources,el.customFields,el.speechFields,el.navRows])box.replaceChildren();
    const values=s.eventOptions;
    for(const [key,title,hint,placeholder] of fields) {
      const custom=key.startsWith('custom'),speech=key==='speechSlot'||key==='releaseDelay';
      const section=speech?el.speechFields:custom?el.customFields:el.eventSources;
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
          label.append(check,names.has(name)?name:name+' · 已移除');box.append(label);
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
        selectState(input,s.rows,values[key]);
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
      text.textContent=navigation[event];hint.textContent=event;text.append(hint);
      sel.setAttribute('aria-label',event);sel.title=event+' · '+navigation[event]+'时，下一帧播放目标动作。选择不覆盖会放行配套的 '+base+' 指令。';
      option(sel,'默认 · '+base,'*');option(sel,'不覆盖','');
      const target=s.navTargets[event]??'*';
      selectState(sel,s.rows,target==='*'?'':target);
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
    for(const [i,event] of Object.keys(NAV).entries()) {
      const sel=el.navRows.children[i]?.querySelector('select');
      if(sel)sel.options[0].textContent='默认 · '+(s.variantMode==='auto'&&!plan.groups[NAV[event]]?'不覆盖':NAV[event]);
    }
  }
  return {render,update};
}
