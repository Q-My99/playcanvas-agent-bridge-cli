import { pinyin } from 'pinyin-pro';
import {actionName} from './animation-names.js';
import {decisions,keepsId} from './conflicts.js';
import {advanced,DRIVER,modeOf} from './mouth.js';
import {workflowErrors,canExplain} from './workflow.js';

import {transitionErrors,transitionTable} from './transitions.js';
import {BASE,variantPlan,variantAttributes,eventErrors} from './variants.js';
export {BASE,mapping} from './variants.js';
export const TEMPLATE_DIR = 'template';
export const SHAPES = ['jawOpen', 'eyeBlinkLeft', 'eyeBlinkRight'];
export const defaults = {
  walkSpeed: 2, runSpeed: 4, defaultMouthSpeed: 1, blendShapeScale: 3,
  smoothFactor: 10, gain: 0.8, mouthSpeed: 3, pitch: 0, yaw: 180, roll: 0, scale: 1
};
export const facingYaw={'+Z':180,'-Z':0,'+X':90,'-X':-90};
export const modelRotation=({pitch=0,yaw=180,roll=0})=>[pitch,yaw,roll];

// Treat facial capabilities independently. A missing set of targets is
// different from a failed model load, which must not strip existing scripts.
export function facePolicy(s) {
  const names=s.shapes?.names||[];
  const mouth=names.includes('jawOpen');
  // Standard BlinkEyes writes both targets on morphInstances[0].
  const first=s.shapes?.groups?.[0]??names;
  const eyes=first.includes('eyeBlinkLeft') && first.includes('eyeBlinkRight');
  const standard=s.mouthDriveMode==='standard';
  const lip=!advanced(s) && !!s.lip && (!standard || mouth);
  const blink=eyes && (s.blink??standard);
  const realtime=lip && (!standard || s.realtime!==false);
  const sound=realtime || (lip && s.keepSound===true);
  const order=['sdsAudioPlayer','sdsAssistant'];
  if (advanced(s)) order.push(DRIVER);
  if (lip) order.push('sdsLipSync');
  if (blink) order.push('blinkEyes');
  const autoExplain=!!s.autoExplain && canExplain(s);
  order.push('ctAnimVariants');
  return {standard,mouth,eyes,lip,blink,sound,realtime,order,autoExplain};
}

export function templateName(value) {
  return value.normalize('NFKC').replace(/\p{Script=Han}+/gu, chars =>
    pinyin(chars, { toneType: 'none', type: 'array', v: true })
      .map(s => s.charAt(0).toUpperCase() + s.slice(1)).join('')
  ).replace(/[^a-zA-Z0-9]/g, '');
}
export const validName = name => /^[A-Za-z0-9]+$/.test(name);
const clean = value => String(value).trim().replace(/^[“"']+|[”"']+$/g, '').replace(/\.(glb|fbx|gltf)$/i, '').trim();
const lower = value => clean(value).toLowerCase();

export const isPropSource=name=>/^CTAnimationFix_\d+_[a-f0-9]{12}\.glb$/i.test(name||'');
export function catalog(all, id) {
  const folder = all.find(x => x.id === id && x.type === 'folder');
  if (!folder) throw Error('请选择当前工程中的 Assets 文件夹');
  // Generated derivatives must not change the next source or animation match.
  const copies=new Set(all.filter(x=>x.type==='folder' && x.name==='CTAnimationFix').map(x=>x.id));
  const reserved=new Set(all.filter(x=>x.type==='folder' && /^(CTJawFree|CTMorphNormals|CTAnimationFix)$/i.test(x.name)).map(x=>x.id));
  if (reserved.has(id) || folder.path.some(i=>reserved.has(i))) throw Error('请选择原始角色目录，不要选择 CTJawFree、CTMorphNormals 或 CTAnimationFix 副本目录');
  const items = all.filter(x => x.path.includes(id) && !x.path.some(i=>reserved.has(i)));
  const byId = new Map(all.map(x => [x.id,x]));
  const models = items.filter(x => x.type === 'model');
  // Moving a generated copy out of its folder must not make it eligible for
  // automatic matching, even when its verification tag is obsolete.
  const propSource=x=>isPropSource(byId.get(Number(x.source))?.name);
  const clips = items.filter(x => x.type === 'animation'&&!x.propCopy&&!propSource(x));
  // These clips are opt-in alternatives. Never let imports change mapping(clips).
  const propClips=all.filter(x=>{
    if(x.type!=='animation'||!x.propFor?.length||!x.path.includes(id))return false;
    const source=byId.get(Number(x.source));
    return source?.type==='scene' && source.path.includes(id) && x.path.some(i=>copies.has(i)&&source.path.includes(i)) &&
      propSource(x);
  });
  for (const x of [...models,...clips]) {
    const source=byId.get(Number(x.source));
    const file=source?.name || [...x.path].reverse().map(i=>byId.get(i)?.name).find(n=>/\.fbx$/i.test(n));
    if (file && /\.fbx$/i.test(file)) x.fbx=clean(file);
  }
  const labels = [lower(folder.name),lower(folder.name.split(/[_-]/).at(-1))].filter(Boolean);
  const matched = models.filter(x => labels.includes(lower(x.name)));
  const common = models.filter(x => ['model','skin','body'].includes(lower(x.name)));
  const idleModels=models.filter(x=>lower(x.fbx||'')==='idle');
  const pick = matched.length ? matched : common.length ? common : idleModels.length?idleModels:models;
  const model = pick.length === 1 ? pick[0] : null;
  const role = matched.length === 1 ? clean(matched[0].name) : clean(folder.name);
  const animations=items.filter(x=>x.type==='folder' && x.path.at(-1)===id && x.name.toLowerCase()==='animation');
  if(animations.length>1)throw Error('存在多个同名 Animation 子目录，请先整理目录');
  const animation=animations[0];
  const targets=items.filter(x=>x.path.at(-1)===id && x.name.toLowerCase()===TEMPLATE_DIR);
  const folders=targets.filter(x=>x.type==='folder');
  if (folders.length>1) throw Error('存在多个同名 template 子目录，请先整理目录');
  const templateFolder=folders[0]||null;
  if (!templateFolder && targets.length) throw Error('template 名称已被其他资源占用，请先改名');
  function path(x) {
    return [...x.path.map(i => byId.get(i)?.name || i), x.name].join('/');
  }
  return {folder,models,clips,propClips,role,model,templateFolder,graphFolder:animation || folder,byId,path};
}

export function resolveRows(rows) {
  const idle = rows.find(r => r.key === 'idle')?.id;
  return rows.map(r => ({...r,id:r.fallback ? idle : r.id}));
}

export function inspectModel(resource) {
  if (!resource) throw Error('模型未加载');
  const instances = resource.morphInstances?.length ? resource.morphInstances :
    (resource.meshInstances || []).map(m => m.morphInstance).filter(Boolean);
  const groups = instances.map(i => {
    const targets = i.morph?.targets ?? i.morph?._targets;
    if (!Array.isArray(targets)) throw Error('无法读取 Morph Target');
    return targets.map(t => t.name);
  });
  return {groups, names: [...new Set(groups.flat())]};
}

export function check(s) {
  const errors = [], warnings = [], conflicts=[];
  const c = s.catalog;
  if (!c) return {errors:['请先拖入角色目录'],warnings,conflicts};
  errors.push(...workflowErrors(s));
  if (!s.role.trim()) errors.push('请输入角色名');
  if (!validName(s.name)) errors.push('Template 名只能包含英文字母和数字');
  if (!c.models.some(x => x.id === s.modelId)) errors.push('请选择主模型');
  else if (!s.confirmed) errors.push('多个模型，请确认主模型');
  const keys = new Set(['START','ANY','END','__proto__','constructor','prototype']);
  for (const r of resolveRows(s.rows)) {
    if (!/^[\p{L}\p{N}_-]+$/u.test(r.key) || keys.has(r.key)) errors.push(!r.key?'请给新增的动作起名，例如「挥手」':keys.has(r.key)?'动作名重复或已被占用，请换个名称 '+r.key:'动作名请使用中文、字母、数字、下划线或短横线 '+r.key);
    keys.add(r.key);
    if (!c.clips.some(x => x.id === r.id) && !c.propClips?.some(x=>x.id===r.id && x.propFor.includes(s.modelId))) {
      const reason=c.byId.get(r.id)?.propCopy?' 道具副本验证已失效，请使用原动画重新检测':
        r.ambiguous?' 匹配了多段动画，请选一段':' 缺少动画';
      errors.push((actionName(r.key)||'新动作')+reason);
    }
    else if (r.fallback) warnings.push(actionName(r.key) + ' 借用待机动画');
    else if (r.alias) warnings.push(actionName(r.key) + ' 按别名匹配');
  }
  for (const key of BASE) if (!keys.has(key)) errors.push('缺少状态 ' + key);
  const policy=facePolicy(s);
  const plan=variantPlan(s);
  errors.push(...transitionErrors(s),...eventErrors(s));
  for(const [key,names] of Object.entries(plan.groups)) {
    const members=s.rows.filter(r=>names.includes(r.key));
    if(!s.rows.some(r=>r.key===key && !r.fallback && r.id))errors.push(key+' 请指定主动画');
    if(new Set(members.map(r=>r.id).filter(Boolean)).size<members.filter(r=>r.id).length)
      errors.push(key+' 组内动画重复，请替换或移除');
  }
  if(plan.enabled)for(const [event,target] of Object.entries(plan.events))
    if(target && !s.rows.some(r=>r.key===target))errors.push(event+' 目标已移除，请重新选择');
  const needsJaw=advanced(s)?s.rows.some(r=>modeOf(s,r)!=='animation'):policy.lip;
  if (!s.shapes) (needsJaw||policy.standard ? errors : warnings).push(s.shapeError || '模型表情待检查');
  else {
    for (const shape of s.workflow==='art'?[]:SHAPES) {
      if (!s.shapes.names.includes(shape)) (shape === 'jawOpen' && needsJaw ? errors : warnings).push('缺少 ' + shape);
    }
    if(s.blink && !policy.eyes && ['eyeBlinkLeft','eyeBlinkRight'].every(k=>s.shapes.names.includes(k)))
      warnings.push('首个 Morph 实例没有完整的左右眼通道，已跳过标准眨眼脚本');
    if (s.shapes.names.includes('jawOpen') && !s.shapes.groups[0]?.includes('jawOpen'))
      warnings.push('首个 Morph Instance 无 jawOpen，需验证助手口型');
  }
  for (const [key,value] of Object.entries(s.params)) {
    if (!Number.isFinite(value) || (!['pitch','yaw','roll'].includes(key) && value < 0) || (key === 'scale' && !value))
      errors.push('参数无效 ' + key);
  }
  const occupied=[];
  for (const x of c.byId.values()) {
    if (x.type==='template' && x.path.at(-1)===c.folder.id && x.name.toLowerCase()===s.name.toLowerCase()) {
      warnings.push('原目录的旧模板 #'+x.id+' 保留，输出到 '+(c.templateFolder?.name||TEMPLATE_DIR)+' 子目录');
    }
    if (c.templateFolder && x.path.at(-1)===c.templateFolder.id && x.name.toLowerCase()===s.name.toLowerCase()) {
      if(x.type==='template')conflicts.push(x);else occupied.push([x,'template']);
    }
    if (x.path.at(-1)===c.graphFolder.id && x.name.toLowerCase()===graphName(s).toLowerCase()) {
      if(x.type==='animstategraph')conflicts.push(x);else occupied.push([x,'animstategraph']);
    }
  }
  const decision=decisions(s,conflicts);
  for(const [asset,type] of occupied){
    // A retained ID is updated in place. A new upload needs a free name.
    if(!decision.plan.some(p=>p.asset.type===type && keepsId(p.action)))
      errors.push('输出名称 '+asset.name+' 已被 '+asset.type+' #'+asset.id+' 占用，请检查目录');
  }
  errors.push(...decision.errors);
  return {errors,warnings,conflicts,plan:decision.plan};
}
export const graphName = s => s.name + '_AnimStateGraph';

export function graph(rows,blend=0,pairs=[]) {
  const states = {}, transitions = {}, parameters = {};
  ['START','ANY','END'].forEach((name,id) => {
    states[id] = {id,name,nodeType:id+3,posX:id===1?440:30,posY:[70,360,220][id]};
  });
  const ordered = [...rows].sort((a,b) => Number(b.key==='start') - Number(a.key==='start'));
  const idle = ordered.findIndex(r => r.key === 'idle') + 3;
  transitions[0] = {from:0,to:3,conditions:{},defaultTransition:true,edgeType:1};
  const {times,edges}=transitionTable(rows,blend,pairs);
  const index=new Map(ordered.map((r,i)=>[r.key,i+3]));
  const duration=(from,to)=>edges[from+'>'+to]??times[to];
  const returnToStart=Object.keys(edges).some(path=>path.endsWith('>start'));
  let next=1, param=0;
  ordered.forEach(({key:name,loop},i) => {
    const id=i+3;
    const angle=2*Math.PI*(i-1)/(ordered.length-1);
    const radius=Math.max(1,(ordered.length-1)/9);
    states[id] = {id,name,loop,speed:1,nodeType:i?0:1,
      posX:i ? Math.round(440 + 360*radius*Math.sin(angle)) : 225,
      posY:i ? Math.round(360 - 280*radius*Math.cos(angle)) : 70};
    if (!i) states[id].defaultState = true;
    if (i || returnToStart) {
      parameters[param++]={name,type:'TRIGGER',value:false};
      transitions[next++]={from:1,to:id,time:times[name],edgeType:3,exitTime:0,interruptionSource:times[name]?'NEXT_STATE':'NONE',
        conditions:{0:{parameterName:name,predicate:'EQUAL_TO',value:true}}};
    }
    if (!i || (!loop && id !== idle))
      transitions[next++]={from:id,to:idle,time:duration(name,'idle'),edgeType:1,exitTime:1,interruptionSource:duration(name,'idle')?'NEXT_STATE':'NONE',conditions:{}};
  });
  for(const [path,time] of Object.entries(edges)) {
    const [from,to]=path.split('>');
    transitions[next++]={from:index.get(from),to:index.get(to),time,edgeType:1,exitTime:0,interruptionSource:'NEXT_STATE',
      conditions:{0:{parameterName:to,predicate:'EQUAL_TO',value:true}}};
  }
  return {states,parameters,transitions,layers:{0:{name:'Base',blendType:'OVERWRITE',weight:1,
    states:Object.keys(states).map(Number),transitions:Object.keys(transitions).map(Number)}}};
}

export function components(s,graphId,guid,getDefault) {
  const policy=facePolicy(s);
  const {walkSpeed,runSpeed,defaultMouthSpeed,blendShapeScale,smoothFactor,gain,mouthSpeed} = s.params;
  const script = attributes => ({enabled:true,attributes});
  const scripts = {sdsAudioPlayer:script({slots:[]}),sdsAssistant:script({walkSpeed,runSpeed,defaultMouthSpeed,blendShapeScale})};
  const animationAssets = Object.fromEntries(resolveRows(s.rows).map(r => ['Base:'+r.key,{asset:r.id}]));
  const data = {
    model:{...getDefault('model'),type:'asset',asset:s.modelId,mapping:{}},
    anim:{...getDefault('anim'),stateGraphAsset:graphId,animationAssets,activate:true,speed:1,rootBone:null}
  };
  if (advanced(s)) {
    if (!s.mouthConfig?.profileV1) throw Error('口型配置未通过预检');
    scripts[DRIVER]=script(s.mouthConfig);
  } else if (policy.lip) {
    scripts.sdsLipSync = script({slotName:'assistant',morphName:'jawOpen',smoothFactor,gain,mouthSpeed,
      debug:false,useSimpleCycle:!policy.realtime,fallbackAudioPlayerEntity:guid});
  }
  if (policy.blink) scripts.blinkEyes=script({
    rightEyeMorphName:'eyeBlinkRight',leftEyeMorphName:'eyeBlinkLeft',blinkDelay:4,blinkDuration:0.1,blinkLoop:4
  });
  // A state graph flattens inherited and manually pinned times. Keep only
  // the distinction in the existing rules so edits can recover it later.
  const manual=(s.pairs||[]).filter(p=>!p.automatic);
  const timing={blend:s.blend??0,rows:s.rows.filter(r=>r.blend!=null).map(r=>r.key),
    pairs:Object.keys(transitionTable(s.rows,s.blend,manual).edges)};
  scripts.ctAnimVariants=script({...variantAttributes(s,timing),autoExplain:policy.autoExplain});
  if(s.legacyVariants)delete scripts.ctAnimVariants.attributes.faceCamera;
  if (policy.sound) {
    const sound = getDefault('sound');
    data.sound = {...sound,positional:false,enabled:true,slots:{1:{...sound.slots?.[1],name:'assistant',autoPlay:false,loop:false}}};
  }
  data.script = {...getDefault('script'),enabled:true,order:Object.keys(scripts),scripts};
  return data;
}
