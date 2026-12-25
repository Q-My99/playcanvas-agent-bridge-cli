import {NAV,navSuffix} from './variants.js';

// The same examples appear in the generator and in the selected Model.
// Inline code is rendered as text, never as markup.
const guides={
  overrideEnabled:[
    ['导航动作','按导航状态选动作，例如等待游客、开始行走、到达点位。'],
    ['助手指令','按业务发来的动作名播放，例如点位脚本发送 `explain`。'],
    ['动作选择','主状态 `idle` 会按组轮换，选 `idle_2` 则固定播放。每次指令只选一段。'],
    ['关闭覆盖','原助手继续工作。语音自动讲解和手动点播仍可用。']
  ],
  receiveStart:[
    ['同帧配对','`navigator_wait` 后紧跟默认 `idle` 时，只选择一次动作。'],
    ['接管等待','下一帧播放等待目标。新动作在此之前到达，可取消待播请求。'],
    ['不接管','配套的 `idle` 交给原助手。业务单独发送 `idle` 时，按下方助手设置处理。'],
    ['到达与结束','`navigator_stop` 表示到达点位，`navigator_over` 表示路线结束。两者可分别指定动画。']
  ],
  receiveAssistant:[
    ['助手控制器','原有点位脚本通常走这里，也接收 `sdsAssistant.playAnim`。','controller.fire("assistant_playAnim", "explain")'],
    ['全局消息','同一 app 内多个角色都可能响应。','app.fire("assistant_playAnim", "idle")'],
    ['本模型消息','只发给挂载脚本的 Model，父节点不会转发。','model.fire("assistant_playAnim", "wave")'],
    ['动作筛选','全部取消勾选表示接收全部。未选的控制器指令由原助手播放，额外广播则忽略。'],
    ['只改讲解','保留控制器来源，只选 `explain`。目标留空使用讲解组，指定 `explain_2` 固定播放。'],
    ['与导航重叠','同帧配套指令按导航开关处理。关闭助手接收仍可单独接管导航。']
  ],
  customEnabled:[
    ['单角色','开启「仅监听本模型」，事件名填 `guide:wave`，再选已绑定的动作。','model.fire("guide:wave")'],
    ['全局广播','关闭「仅监听本模型」后改由 app 发送。多个角色可能同时响应。','app.fire("guide:wave")'],
    ['命名规则','名称区分大小写，请避开 `navigator_` 和 `assistant_` 前缀。']
  ],
  autoExplain:[
    ['只播语音','业务只发送 `assistant_say` 时可开启联动。角色待机时自动进入 `explain`。'],
    ['已有指令','业务已经发送 `explain` 和 `idle` 时建议关闭，避免重复驱动。'],
    ['独立生效','不受事件覆盖、动作筛选或讲解指令目标影响。只退出自己触发的讲解。'],
    ['停音等待','默认等 0.12 秒，减少短句间的切换。暂停时立即退出。']
  ]
};

export function sectionSummary(key,attrs) {
  switch(key) {
    case 'overrideEnabled':return attrs.overrideEnabled?(attrs.randomize?'随机不连播':'顺序轮换'):'沿用原助手';
    case 'receiveStart': {
      const count=Object.keys(NAV).filter(k=>attrs['receive'+navSuffix(k)]!==false).length;
      return '按导航状态 · 接管 '+count+' / '+Object.keys(NAV).length;
    }
    case 'receiveAssistant': {
      if(attrs.receiveAssistant===false)return '沿用原助手';
      const n=['listenController','listenApp','listenEntity'].filter(k=>attrs[k]!==false).length;
      const actions=new Set((attrs.assistantActions||'').split(/[\s,，、]+/).filter(Boolean));
      return '按动作名 · '+n+' 个来源 · '+(actions.size?actions.size+' 个动作':'全部动作');
    }
    case 'customEnabled':return attrs.customEnabled?(attrs.customEvent||'待填写事件名'):'未开启';
    case 'autoExplain':return attrs.autoExplain?'监听 '+(attrs.speechSlot||'assistant'):'未开启';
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
  for(const [label,body,sample] of guides[key]) {
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=label;
    body.split('`').forEach((part,i)=>{
      if(i%2===0)dd.append(part);
      else {const code=document.createElement('code');code.textContent=part;dd.append(code);}
    });
    if(sample) {
      const example=document.createElement('code');
      example.className='custom-tools-anim-example';example.textContent=sample;dd.append(example);
    }
    guide.append(dt,dd);
  }
  function toggle(open) {
    guide.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
  }
  button.onclick=()=>toggle(guide.hidden);
  button.onkeydown=e=>{if(e.key==='Escape'&&!guide.hidden){e.stopPropagation();toggle(false);}};
  return {button,guide,toggle};
}
