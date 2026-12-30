import {reservedInteraction} from './animation-names.js';
export const BASE = ['start','idle','walk','run','explain','stop'];
export const NAV = {
  navigator_start:'start',navigator_wait:'idle',navigator_walk:'walk',navigator_run:'run',
  navigator_stop:'stop',navigator_over:'stop'
};
const aliases = {
  start:['入场','出场'],idle:['待机','站立','idel'],walk:['走路','行走'],run:['跑步'],
  explain:['talk','讲解','说话'],stop:['到达','庆祝'],
  think:['思考'],listen:['倾听']
};
const names=new Map(Object.entries(aliases).flatMap(([key,list])=>[key,...list].map(name=>[name,key])));
function match(value) {
  const name=String(value||'').normalize('NFKC').trim().replace(/^[“"']+|[”"']+$/g,'').replace(/\.(glb|fbx|gltf)$/i,'').trim();
  const parts=/^([^\d_\s-]+)(?:([_\s-]*)(\d+))?$/.exec(name);
  const stem=parts?.[1].toLowerCase(),key=names.get(stem);
  if(!key)return null;
  const suffix=parts[3]?(parts[2]?'_':'')+parts[3]:'';
  return {key,suffix,rank:stem!==key?2:parts[1]===key?0:1};
}

// An imported take can have a generic name. Only use FBX evidence when the
// take itself is unrecognized, or its source supplies the missing number.
export function mapping(clips) {
  const groups=new Map();
  for(const clip of clips) {
    const take=match(clip.name),file=match(clip.fbx);
    const fromFile=!take || (file?.key===take.key && file.suffix && !take.suffix);
    const hit=fromFile?file:take;
    if(!hit)continue;
    const {key,suffix,rank}=hit;
    if(!groups.has(key))groups.set(key,new Map());
    const slots=groups.get(key);
    const priority=(fromFile?3:0)+rank;
    const old=slots.get(suffix);
    if(!old || priority<old.priority)
      slots.set(suffix,{priority,id:clip.id,alias:rank===2,fromFile:!!fromFile});
    else if(priority===old.priority && old.id!==clip.id)Object.assign(old,{ambiguous:true,id:0});
  }
  const rows=[],extras=[];
  for(const key of [...BASE,'think','listen']) {
    const slots=groups.get(key);
    if(!slots && !BASE.includes(key))continue;
    const suffixes=[...(slots?.keys()||[])].sort((a,b)=>Number(a.replace('_',''))-Number(b.replace('_',''))||a.localeCompare(b,'en'));
    const row=(name,slot)=>({key:name,loop:key!=='start',id:slot?.id||0,
      ambiguous:!!slot?.ambiguous,fallback:!slot && key!=='idle',fromFile:!!slot?.fromFile,alias:!!slot?.alias});
    rows.push(row(key,slots?.get(suffixes.shift())));
    for(const suffix of suffixes)extras.push({...row(key+suffix,slots.get(suffix)),group:key});
  }
  return rows.concat(extras);
}

export function addVariant(rows,base) {
  let n=1;
  while(rows.some(r=>r.key===base.key+'_'+n))n++;
  const row={key:base.key+'_'+n,group:base.key,loop:base.loop,id:0};
  const last=rows.findLastIndex(r=>r.group===base.key||r===base);
  rows.splice(last+1,0,row);
  return row;
}

// Also accept rows typed with “添加动画”, including custom groups such as wave_1.
export function groupOf(row,rows) {
  if(row.group)return row.group;
  if(!row.custom)return;
  const base=/^(.+)_\d+$/.exec(row.key)?.[1];
  return base && rows.some(r=>r.key===base && !r.group)?base:undefined;
}

export function variantPlan(s) {
  const groups=Object.create(null);
  for(const row of s.rows||[]) {
    const key=groupOf(row,s.rows);
    if(key)(groups[key]??=[key]).push(row.key);
  }
  const enabled=s.variantMode==='on'||(s.variantMode!=='off' && Object.keys(groups).length>0);
  const events={};
  for(const [event,key] of Object.entries(NAV)) {
    const target=s.navTargets?.[event];
    if(target!==undefined)events[event]=target;
    else if(groups[key] || s.variantMode==='on')events[event]=key;
  }
  return {enabled,groups,events};
}

export const eventDefaults={
  faceCamera:false,
  receiveAssistant:true,listenController:true,listenApp:true,listenEntity:true,
  assistantActions:'',explainTarget:'',customEnabled:false,customEvent:'',customEntity:true,customTarget:'',
  speechSlot:'assistant',releaseDelay:0.12
};
export const navSuffix=event=>event.slice(10,11).toUpperCase()+event.slice(11);

export function eventErrors(s) {
  const options=s.eventOptions||{},issues=[];
  const keyExists=name=>s.rows.some(r=>r.key===name);
  if(variantPlan(s).enabled) {
    if(options.receiveAssistant!==false && options.explainTarget && !keyExists(options.explainTarget))
      issues.push('原来的讲解动作已移除，请重新选择');
    if(options.customEnabled) {
      const event=options.customEvent?.trim();
      if(!event || reservedInteraction(event))issues.push('请填写项目已有的互动名称，避免引擎生命周期事件及 navigator_ 或 assistant_ 前缀');
      if(!options.customTarget || !keyExists(options.customTarget))issues.push('请选择互动时要播放的动作');
    }
  }
  if(s.autoExplain && options.releaseDelay!==undefined &&
      (!Number.isFinite(options.releaseDelay)||options.releaseDelay<0))issues.push('播完后的等待时间不能小于 0 秒');
  return issues;
}

export function variantAttributes(s,timing) {
  const {groups,events,enabled}=variantPlan(s);
  const startTime=s.rows.find(row=>row.key==='start')?.blend??s.blend??0;
  const options={...eventDefaults,...s.eventOptions};
  if(!Number.isFinite(options.releaseDelay)||options.releaseDelay<0)options.releaseDelay=eventDefaults.releaseDelay;
  for(const [event,base] of Object.entries(NAV)) {
    const suffix=navSuffix(event);
    options['receive'+suffix]=events[event]!=='' && (!enabled || !!events[event]);
    options['target'+suffix]=events[event]||base;
  }
  return {...options,overrideEnabled:enabled,randomize:s.variantOrder==='random',rulesV1:JSON.stringify({groups,events,startTime,timing})};
}
