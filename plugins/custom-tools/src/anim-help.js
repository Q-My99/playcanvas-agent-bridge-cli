import {NAV,navSuffix} from './variants.js';

import {actionName} from './animation-names.js';

const guides={
  overrideEnabled:[
    ['先选时机','走路、等游客、到达点位等选「导航动作」。收到指定动作名时选「动作点播」。'],
    ['再选动画','选「待机（整组）」每次换一段。选「待机 2」就只播这一段。'],
    ['面向相机','开启后，接管站定动作时角色只水平转向相机。行走和跑步时保持移动方向。'],
    ['关闭接管','沿用角色原来的动作。语音联动和手动试播仍可用。']
  ],
  receiveStart:[
    ['怎么选','勾选要换的环节，再选要播放的动画。其余环节沿用原动作。'],
    ['等游客','例如勾选「自选等待动作」，选择挥手。走路速度和方向不变。'],
    ['到达和结束','到达点位指每次停靠。路线结束是整段导览完成，可以单独选告别动作。'],
    ['同时触发','导航和配套的点播同时到达时，只按导航设置选一次。']
  ],
  receiveAssistant:[
    ['怎么选','点播时按动作名选择动画。项目没有特殊要求时，保留原有来源即可。'],
    ['导览助手','点位讲解通常通过助手点播。关闭后助手仍可按原方式播放。','controller.fire("assistant_playAnim", "explain")'],
    ['全场统一','多个角色可能同时做动作。','app.fire("assistant_playAnim", "idle")'],
    ['单独点播','只响应发给这个角色模型的通知。','model.fire("assistant_playAnim", "wave")'],
    ['只改讲解','在「哪些动作可替换」中只勾讲解，再选要播的讲解动画。全部取消表示允许全部动作。'],
    ['同时触发','导航和配套点播同时到达时，以导航设置为准。']
  ],
  customEnabled:[
    ['例如点按挥手','先确认项目已设置点击互动，再复制对应的互动名称。只填写名称不会新增点击功能。'],
    ['选动画','在「互动时播放」里选挥手。找不到时，先到「动画设置」添加动作并生成。'],
    ['单独通知','勾选「只收本角色的通知」，只响应发给这个角色的互动。','model.fire("guide:wave")'],
    ['全场通知','取消勾选后只响应全场通知，使用相同名称的角色可能一起挥手。','app.fire("guide:wave")']
  ],
  autoExplain:[
    ['何时开启','只播放录音、角色没有跟着做讲解动作时开启。已安排好讲解和待机动作时建议关闭。'],
    ['播放效果','待机时开始播放讲解录音，角色切到讲解动作。只会自动结束由语音触发的讲解。'],
    ['结束等待','默认等待 0.12 秒，减少短句间的反复切换。暂停时立即退出。'],
    ['单独生效','关闭自定义动作播放后仍有效。点播讲解的设置不会改变这里的动画。']
  ]
};

export function sectionSummary(key,attrs) {
  switch(key) {
    case 'overrideEnabled':return attrs.overrideEnabled?
      (attrs.randomize?'随机轮换':'顺序轮换')+(attrs.faceCamera?' · 面向相机':''):'沿用原助手';
    case 'receiveStart': {
      const count=Object.keys(NAV).filter(k=>attrs['receive'+navSuffix(k)]!==false).length;
      return '已自选 '+count+' / '+Object.keys(NAV).length;
    }
    case 'receiveAssistant': {
      if(attrs.receiveAssistant===false)return '沿用原助手';
      const n=['listenController','listenApp','listenEntity'].filter(k=>attrs[k]!==false).length;
      const actions=new Set((attrs.assistantActions||'').split(/[\s,，、]+/).filter(Boolean));
      return '按动作名 · '+n+' 个来源 · '+(actions.size?actions.size+' 个动作':'全部动作');
    }
    case 'customEnabled':return !attrs.customEnabled?'未开启':!attrs.customEvent?.trim()?'请填写互动名称':
      !attrs.customTarget?'请选择动作':attrs.customEvent+' → '+actionName(attrs.customTarget);
    case 'autoExplain':return attrs.autoExplain?'语音通道 · '+(attrs.speechSlot||'assistant'):'未开启';
    default:return '';
  }
}

export function helpButton(key,title) {
  const button=document.createElement('button'),guide=document.createElement('dl');
  button.type='button';button.textContent='说明';
  button.className='custom-tools-help-toggle';
  button.setAttribute('aria-label',title+'说明');
  button.setAttribute('aria-expanded','false');
  guide.className='custom-tools-anim-guide';
  guide.hidden=true;
  const examples=document.createElement('details'),titleEl=document.createElement('summary');
  examples.className='custom-tools-call-examples';
  titleEl.textContent='开发示例';examples.append(titleEl);
  for(const [label,body,sample] of guides[key]) {
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=label;
    body.split('`').forEach((part,i)=>{
      if(i%2===0)dd.append(part);
      else {const code=document.createElement('code');code.textContent=part;dd.append(code);}
    });
    if(sample) {
      const example=document.createElement('code');
      example.className='custom-tools-anim-example';example.textContent=sample;examples.append(example);
    }
    guide.append(dt,dd);
  }
  if(examples.childElementCount>1){
    const extra=document.createElement('dd');extra.className='custom-tools-guide-extra';
    extra.append(examples);guide.append(extra);
  }
  function toggle(open) {
    guide.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
  }
  button.onclick=()=>toggle(guide.hidden);
  button.onkeydown=e=>{if(e.key==='Escape'&&!guide.hidden){e.stopPropagation();toggle(false);}};
  return {button,guide,toggle};
}
