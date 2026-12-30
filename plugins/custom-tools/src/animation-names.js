import source from '../runtime/ctAnimVariants.js' with {type:'text'};

// Use the packaged script's literal attributes for the wizard and older Inspector panels.
// Never execute a project's script to obtain labels.
export const captions=Object.fromEntries([...source.matchAll(/CtAnimVariants\.attributes\.add\('(\w+)',(\{.*\})\);/g)]
  .map(([,key,definition])=>[key,JSON.parse(definition)]));

const labels={start:'入场',idle:'待机',walk:'行走',run:'跑步',explain:'讲解',stop:'到达',think:'思考',listen:'倾听',
  wave:'挥手',huishou:'挥手',bixin:'比心',bow:'鞠躬',clap:'鼓掌',dance:'跳舞',greet:'打招呼',nod:'点头'};
export function actionName(key){
  const match=/^([a-z]+)(?:_?(\d+))?$/i.exec(key);
  if(!match||!Object.hasOwn(labels,match[1].toLowerCase()))return key;
  return labels[match[1].toLowerCase()]+(match[2]?' '+match[2]:'');
}
export function actionLabel(key,groups={},clip=''){
  const name=actionName(key);
  const group=Object.hasOwn(groups,key)&&groups[key]?.length>1;
  const parts=[name+(group?'（整组）':'')];
  if(!group&&clip&&!/^CTJawFree_/i.test(clip)&&clip!==name&&clip.toLowerCase()!==key.toLowerCase())parts.push(clip);
  if(name!==key)parts.push(key);
  return parts.join(' · ');
}

export const reservedInteraction=name=>/^(navigator|assistant)_/.test(name) ||
  /^(destroy|enable|disable|initialize|postinitialize|start|update|postupdate|prerender|postrender|frameend)$/.test(name);
export function interactionHint(attrs){
  if(!attrs.customEnabled)return '';
  const event=attrs.customEvent?.trim();
  const scope=attrs.customEntity===false?'只响应全场通知':'只响应单独发给这个角色的通知';
  if(!event)return scope+'。请复制项目已有的互动名称，大小写要一致。';
  if(reservedInteraction(event))return '这是系统保留的名称，请换一个互动名称。';
  if(!attrs.customTarget)return scope+'。请选择互动时要播放的动作。';
  return scope+'。收到「'+event+'」时播放「'+actionName(attrs.customTarget)+'」。';
}
