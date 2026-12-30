import {BASE} from './variants.js';
import {transitionErrors} from './transitions.js';

const special=new Set(['START','ANY','END']);
const standard=new Set([...BASE,'think','listen']);
const validKey=key=>typeof key==='string' && /^[\p{L}\p{N}_-]+$/u.test(key) &&
  !special.has(key) && !['constructor','prototype','__proto__'].includes(key);
const seconds=value=>Number.isFinite(value) && value>=0;
const direction=(from,to)=>from+'>'+to;
function unsupported(reason){throw Error('暂不支持微调此状态机 · '+reason);}

// Work on the existing IDs and layer order. A trigger to idle and a clip's
// automatic return to idle are different transitions, even with equal endpoints.
function indexGraph(data){
  const layers=Object.values(data?.layers||{}),layer=layers[0];
  if(layers.length!==1 || layer?.name!=='Base' || !Array.isArray(layer.states) || !Array.isArray(layer.transitions))
    unsupported('请选择只有一个 Base 层的标品数字人');
  const states=new Map(),triggers=new Map(),returns=new Map(),edges=new Map(),params=new Map();
  for(const id of layer.states){
    const state=data.states?.[id],key=state?.name;
    if(!state || state.id!==id || states.has(key) || (!special.has(key) && !validKey(key)))
      unsupported('状态缺失、重名或名称异常 '+(key||id));
    if(!special.has(key) && (state.blendTree || typeof state.loop!=='boolean' || !Number.isFinite(state.speed??1)))
      unsupported('动作 '+key+' 的类型、循环或速度异常');
    states.set(key,state);
  }
  for(const key of [...special,'start','idle'])if(!states.has(key))unsupported('缺少 '+key+' 状态');
  for(const p of Object.values(data.parameters||{})){
    if(!p?.name || params.has(p.name))unsupported('状态机参数缺失或重名');
    params.set(p.name,p);
  }
  let entry=false;
  for(const id of layer.transitions){
    const edge=data.transitions?.[id];
    const from=data.states?.[edge?.from]?.name,to=data.states?.[edge?.to]?.name;
    if(!edge || !states.has(from) || !states.has(to) || from===to || special.has(to) || !seconds(edge.time??0))
      unsupported('过渡 #'+id+' 缺少有效的两端或时间');
    const conditions=Object.values(edge.conditions||{}),condition=conditions[0];
    if(edge.defaultTransition && !entry && from==='START' && to==='start' && !conditions.length){
      entry=true;continue;
    }
    if(!conditions.length && !special.has(from) && to==='idle' && edge.exitTime===1 && edge.edgeType===1){
      if(returns.has(from))unsupported(from+' 的自动回待机过渡重复');
      returns.set(from,id);continue;
    }
    if((special.has(from) && from!=='ANY') || edge.edgeType!==(from==='ANY'?3:1) ||
       (edge.exitTime??0)!==0 || conditions.length!==1 || condition?.parameterName!==to ||
       condition.predicate!=='EQUAL_TO' || condition.value!==true || params.get(to)?.type!=='TRIGGER')
      unsupported(from+' → '+to+' 包含非标准过渡条件');
    const map=from==='ANY'?triggers:edges,key=from==='ANY'?to:direction(from,to);
    if(map.has(key))unsupported(from+' → '+to+' 存在多条触发过渡');
    map.set(key,id);
  }
  if(!entry)unsupported('缺少 START → start 默认过渡');
  const any=states.get('ANY').id;
  for(const key of special)states.delete(key);
  for(const key of states.keys())if(key!=='start'&&!triggers.has(key))unsupported('缺少 ANY → '+key+' 过渡');
  return {layer,states,triggers,returns,edges,params,any};
}

function readRules(attributes,states){
  let rules={};
  if(attributes?.rulesV1){
    try{rules=JSON.parse(attributes.rulesV1);}catch{unsupported('无法读取 ctAnimVariants 分组规则');}
    if(!rules || typeof rules!=='object' || Array.isArray(rules))unsupported('ctAnimVariants 分组规则无效');
  }
  const groups=new Map();
  for(const [key,names] of Object.entries(rules.groups||{})){
    if(!Array.isArray(names)||names[0]!==key||!states.has(key))unsupported('动作分组无效 '+key);
    for(const name of names.slice(1)){
      if(!states.has(name)||groups.has(name)||Object.hasOwn(rules.groups,name))unsupported('分组成员缺失或重复 '+name);
      groups.set(name,key);
    }
  }
  if(!attributes?.rulesV1)for(const name of states.keys()){
    const key=/^(start|idle|walk|run|explain|stop|think|listen)_?\d+$/.exec(name)?.[1];
    if(key && states.has(key))groups.set(name,key);
  }
  return {groups,startTime:rules.startTime};
}

export function readMotionGraph(data,bindings,attributes={},timing,{allowUnbound=false}={}){
  const {states,triggers,edges}=indexGraph(data);
  const {groups,startTime}=readRules(attributes,states);
  // The exported graph stores expanded durations but no "inherit" marker.
  // Infer the common value only from ANY, never from authored directions.
  const times=new Map(),counts=new Map();
  for(const [key,id] of triggers){
    const time=data.transitions[id].time??0;
    times.set(key,time);counts.set(time,(counts.get(time)||0)+1);
  }
  const pinnedRows=new Set(timing?.rows||[]),pinnedPairs=new Set(timing?.pairs||[]);
  const blend=seconds(timing?.blend)?timing.blend:[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a) ||
    Number(b===startTime)-Number(a===startTime))[0]??0;
  if(!times.has('start') && seconds(startTime))times.set('start',startTime);
  const pairs=[],directed=new Set();
  for(const [key,id] of edges){
    const [from,to]=key.split('>'),time=data.transitions[id].time??0;
    pairs.push({from,to,time,...(time===blend&&!pinnedPairs.has(key)?{automatic:true}:{exact:true})});
    directed.add(from);directed.add(to);
  }
  const rows=[],parents=new Set(groups.values());
  for(const [key,state] of states){
    const id=Number(bindings?.['Base:'+key]?.asset??0);
    if(!Number.isSafeInteger(id)||id<1&&!(allowUnbound&&id===0))throw Error('请先为 '+key+' 绑定有效的动画资源');
    const row={key,id,loop:state.loop,speed:state.speed??1};
    if(times.has(key) && (times.get(key)!==blend||pinnedRows.has(key)))row.blend=times.get(key);
    if(groups.has(key))row.group=groups.get(key);
    else if(!standard.has(key))row.custom=true;
    if(id && (key==='start'||key==='stop') && id===Number(bindings['Base:idle']?.asset) &&
       !directed.has(key)&&!parents.has(key)&&!groups.has(key))row.fallback=true;
    rows.push(row);
  }
  return {rows,blend,pairs};
}

// Real editor IDs need not be contiguous. Allocate fresh numbers without
// renumbering existing records, including any unlisted ones.
function allocator(records){
  let next=Object.keys(records).length;
  return ()=>{while(Object.hasOwn(records,next))next++;return next++;};
}
function setTime(edge,value,triggeredPair=false){
  if((edge.time??0)===value)return;
  if(!triggeredPair && edge.interruptionSource===(edge.time?'NEXT_STATE':'NONE'))
    edge.interruptionSource=value?'NEXT_STATE':'NONE';
  edge.time=value;
}

// Bindings live on the Anim component. Changing only a clip ID should leave
// the entire shared graph untouched, including layout and hand-edited fields.
export function patchMotionGraph(data,initial,edited){
  const copy=structuredClone(data);
  const {layer,states,triggers,returns,edges,params,any}=indexGraph(copy);
  const {rows,blend,pairs=[]}=edited;
  const before=new Map(initial.rows.map(r=>[r.key,r])),updated=new Map(rows.map(r=>[r.key,r]));
  if(before.size!==states.size || [...states.keys()].some(k=>!before.has(k)||!updated.has(k)))
    throw Error('状态机已变化，不能移除或改名已有动作');
  if(!seconds(blend))throw Error('默认过渡时间须为非负秒数');
  if(updated.size!==rows.length || rows.some(r=>!validKey(r.key)))throw Error('请检查动作名称是否重复或无效');
  const errors=transitionErrors(edited);
  if(errors.length)throw Error(errors[0]);
  const oldPairs=new Map(initial.pairs.map(p=>[direction(p.from,p.to),p.time]));
  const times=new Map();
  for(const p of pairs){
    const key=direction(p.from,p.to);
    times.set(key,p.automatic && !p.exact && (!oldPairs.has(key)||p.time===oldPairs.get(key))?blend:p.time);
  }
  const stateId=allocator(copy.states),edgeId=allocator(copy.transitions),paramId=allocator(copy.parameters);
  const add=edge=>{
    const id=edgeId();
    copy.transitions[id]=edge;layer.transitions.push(id);
    return id;
  };
  const removed=new Set();
  const link=(from,to,time,exit=false)=>({
    from:from==='ANY'?any:states.get(from).id,
    to:states.get(to).id,time,edgeType:from==='ANY'?3:1,exitTime:exit?1:0,
    interruptionSource:(from!=='ANY'&&!exit)||time?'NEXT_STATE':'NONE',
    conditions:exit?{}:{0:{parameterName:to,predicate:'EQUAL_TO',value:true}}
  });
  const startTrigger=pairs.some(p=>p.to==='start');
  const x=Math.max(0,...[...states.values()].map(s=>s.posX||0))+210;
  let y=60;
  for(const row of rows){
    const {key,loop,speed=1}=row,prior=before.get(key);
    if(typeof loop!=='boolean'||!Number.isFinite(speed)||(speed<=0 && speed!==prior?.speed))
      throw Error('请检查 '+key+' 的循环或播放速度');
    if(!prior){
      if(params.has(key))throw Error('状态机已有同名参数 '+key);
      const id=stateId(),state={id,name:key,loop,speed,nodeType:0,posX:x,posY:y};
      states.set(key,state);copy.states[id]=state;layer.states.push(id);y+=100;
    }else{
      const state=states.get(key);
      if(loop!==prior.loop)state.loop=loop;
      if(speed!==prior.speed)state.speed=speed;
    }
    const time=row.blend??blend;
    if(triggers.has(key))setTime(copy.transitions[triggers.get(key)],time);
    else if(!prior || startTrigger){
      if(params.has(key)&&params.get(key).type!=='TRIGGER')throw Error('状态机已有同名参数 '+key);
      if(!params.has(key))copy.parameters[paramId()]={name:key,type:'TRIGGER',value:false};
      triggers.set(key,add(link('ANY',key,time)));
    }
  }
  for(const [key,id] of edges){
    if(times.has(key))setTime(copy.transitions[id],times.get(key),true);
    else removed.add(id);
  }
  for(const [key,time] of times)if(!edges.has(key)){
    const [from,to]=key.split('>');
    add(link(from,to,time));
  }
  for(const {key,loop} of rows){
    if(key==='idle')continue;
    const old=before.get(key),id=returns.get(key),path=direction(key,'idle');
    const time=times.get(path)??updated.get('idle').blend??blend;
    if(id!=null){
      const edge=copy.transitions[id];
      if(key!=='start' && loop && !old.loop)removed.add(id);
      // Preserve a separately authored exit duration.
      else if((edge.time??0)===(oldPairs.get(path)??before.get('idle').blend??initial.blend))setTime(edge,time);
    }else if(!loop && (!old||old.loop))add(link(key,'idle',time,true));
  }
  if(removed.size){
    layer.transitions=layer.transitions.filter(id=>!removed.has(id));
    for(const id of removed)delete copy.transitions[id];
  }
  return copy;
}
