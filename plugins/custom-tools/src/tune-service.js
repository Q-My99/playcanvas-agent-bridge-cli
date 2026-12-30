import {readMotionGraph,patchMotionGraph} from './motion-graph.js';
import {NAV,navSuffix,eventDefaults,eventErrors} from './variants.js';
import {transitionErrors} from './transitions.js';
import {actionName,captions} from './animation-names.js';
import {tunedMouth} from './tune-mouth.js';
import {isPropSource} from './core.js';
import {hasPropTag,verifiedModels} from './prop-service.js';
import {facingUpgrade} from './script-index.js';

const copy=value=>structuredClone(value);
const stable=x=>JSON.stringify(x,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>stable(a)===stable(b);
const entityId=e=>e?.get('resource_id');
const modelOf=c=>c?.model?.asset||c?.render?.asset;
const animator=c=>c?.script?.scripts?.ctAnimVariants?.attributes;
const standard=c=>!!(modelOf(c)&&c.anim?.stateGraphAsset&&c.script?.scripts?.sdsAssistant);
const changed=()=>{throw Error('角色、动画或状态机已变化，请重新读取后再保存。');};
const field='script.scripts.ctAnimVariants.attributes.';
const graphId=c=>Number(c?.anim?.stateGraphAsset);
const keyOf=p=>p.from+'>'+p.to;
const start=d=>d.rows.find(r=>r.key==='start')?.blend??d.blend;
// Some Editor observers return null for a missing leaf. Preserve the distinction
// so undo removes an added animation slot instead of writing back a null slot.
function read(o,path){
  const value=o.get(path),index=path.lastIndexOf('.');
  if(value===null&&index>=0&&!Object.hasOwn(o.get(path.slice(0,index))||{},path.slice(index+1)))return;
  return value;
}
function rulesOf(attrs) {
  if(!attrs?.rulesV1)return {};
  try{
    const rules=JSON.parse(attrs.rulesV1);
    if(rules && typeof rules==='object' && !Array.isArray(rules))return rules;
  }catch{}
  throw Error('动画分组规则无法解析，请检查 ctAnimVariants 的 rulesV1。');
}
function playback(attrs,rules) {
  const navTargets={},eventOptions={...eventDefaults};
  for(const key of Object.keys(eventOptions))eventOptions[key]=attrs[key]??eventOptions[key];
  for(const [event,base] of Object.entries(NAV)){
    const suffix=navSuffix(event);
    navTargets[event]=attrs['receive'+suffix]===false?'':(attrs['target'+suffix]||
      (rules.events?.[event]??(Object.keys(rules.events||{}).length?'':base)));
  }
  return {navTargets,eventOptions,variantMode:attrs.overrideEnabled===false?'off':'on',
    variantOrder:attrs.randomize?'random':'sequence',autoExplain:!!attrs.autoExplain};
}
function playbackDelta(a,b) {
  const result={};
  if(a.variantMode!==b.variantMode)result.overrideEnabled=b.variantMode==='on';
  if(a.variantOrder!==b.variantOrder)result.randomize=b.variantOrder==='random';
  if(a.autoExplain!==b.autoExplain)result.autoExplain=b.autoExplain;
  for(const k of Object.keys(eventDefaults))if(b.eventOptions[k]!==a.eventOptions[k])
    result[k]=b.eventOptions[k];
  for(const [event,base] of Object.entries(NAV)){
    if(a.navTargets[event]===b.navTargets[event])continue;
    const suffix=navSuffix(event),target=b.navTargets[event]??base;
    result['receive'+suffix]=!!target;
    if(target)result['target'+suffix]=target;
  }
  return result;
}
// A navigation override consists of an enable flag and its target. Comparing
// only one field can silently disable the other instance's custom selection.
function overridden(attrs,source,key){
  const suffix=/^(?:receive|target)(Start|Wait|Walk|Run|Stop|Over)$/.exec(key)?.[1];
  if(suffix)return ['receive','target'].some(p=>attrs[p+suffix]!==source?.[p+suffix]);
  return attrs[key]!==source?.[key];
}
function modelLink(t,owner,id){
  if(!t?.parentKey||!owner)return false;
  const ids=owner.get('template_ent_ids')||{};
  return ids[id]===t.modelKey&&ids[entityId(owner)]===t.parentKey &&
    [t.modelKey,t.parentKey].every(key=>Object.values(ids).filter(x=>x===key).length===1);
}
function clipStamp(clip,assets){
  return stable([clip.get('file.hash'),clip.get('path'),clip.get('source_asset_id'),clip.get('data.events'),
    hasPropTag(clip),verifiedModels(clip,assets)]);
}
export function timingOf(draft){
  return {blend:draft.blend,rows:draft.rows.filter(r=>r.blend!=null).map(r=>r.key),
    pairs:draft.pairs.filter(p=>!p.automatic).map(keyOf)};
}
function timingHint(rules,data){
  const t=rules.timing;
  if(!Number.isFinite(t?.blend)||t.blend<0||!Array.isArray(t.rows)||!Array.isArray(t.pairs))return;
  const rows=new Set(t.rows),pairs=new Set(t.pairs);
  for(const tr of Object.values(data.transitions||{})){
    if(tr.defaultTransition || tr.exitTime===1)continue;
    const from=data.states[tr.from]?.name,to=data.states[tr.to]?.name;
    if((from==='ANY'?!rows.has(to):!pairs.has(from+'>'+to)) && (tr.time??0)!==t.blend)return;
  }
  return t;
}

function validate(initial,draft,clips) {
  const errors=transitionErrors(draft);
  const keys=new Set(['START','END','ANY','__proto__','prototype','constructor']);
  const old=new Map(initial.rows.map(r=>[r.key,r]));
  for(const row of draft.rows){
    if(!/^[\p{L}\p{N}_-]+$/u.test(row.key)||keys.has(row.key))throw Error('动作名称不能为空、重复或含特殊符号');
    keys.add(row.key);
    if(!clips.has(row.id))throw Error('请为「'+row.key+'」选择可用的动画');
    if(!Number.isFinite(row.speed)||(row.speed<=0&&row.speed!==old.get(row.key)?.speed))throw Error('播放速度须大于 0');
    old.delete(row.key);
  }
  if(old.size)throw Error('请保留已有动作及其名称');
  if(!Number.isFinite(draft.blend)||draft.blend<0)throw Error('默认过渡时间须为非负秒数');
  if(errors.length)throw Error(errors[0]);
  if(!Number.isFinite(draft.eventOptions.releaseDelay)||draft.eventOptions.releaseDelay<0)throw Error('请检查语音停止延迟');
  if(Object.keys(playbackDelta(initial,draft)).length){
    const bad=eventErrors(draft)[0];
    if(bad)throw Error(bad);
    for(const [event,target] of Object.entries(draft.navTargets))if(target&&!keys.has(target))throw Error(event+' 的目标不存在');
  }
}

// Keep name matching out of the edit path. IDs come from the selected
// instance/template, including hand-added states and generated derivatives.
export function motionEditor(editor,runtime,api) {
  const g=editor.api.globals,{entities,assets}=g;
  function facingProvider(initial,draft){
    if(!draft.eventOptions.faceCamera || (initial.eventOptions.faceCamera && initial.variantMode===draft.variantMode))return;
    const status=api.driverStatus?.('ctAnimVariants');
    if(!status?.ready||!status.canFaceCamera)throw Error(status?.code==='stale'||status?.code==='duplicate'?status.message:facingUpgrade);
    return JSON.stringify([status.id,status.hash]);
  }
  function targets() {
    const list=[],templates=new Map();
    for(const a of assets.list()){
      if(a.get('type')!=='template')continue;
      const models=Object.entries(a.get('data.entities')||{}).filter(([,e])=>standard(e.components));
      if(models.length!==1)continue;
      const [[key,model]]=models,id=Number(a.get('id'));
      const t={key:'t:'+id,id,name:a.get('name'),object:a,modelKey:key,path:'data.entities.'+key+'.components.',
        model:model.components,parentKey:model.parent,template:true};
      templates.set(id,t);list.push(t);
    }
    for(const child of entities.list()){
      const model=child.get('components');
      if(!standard(model))continue;
      const owner=entities.get(child.get('parent')),id=entityId(child),tid=Number(owner?.get('template_id'));
      const t=templates.get(tid);
      const linked=modelLink(t,owner,id) && modelOf(t.model)===modelOf(model)
        && graphId(t.model)===graphId(model);
      const root=owner&&owner!==entities.root?owner:child;
      list.push({key:'e:'+id,id,object:child,owner:root,name:root.get('name'),path:'components.',
        model,template:false,linked:linked?t.key:null,unmatched:!!tid&&!linked});
    }
    return list;
  }
  function selected(list) {
    const items=g.selection?.items||[];
    if(items.length!==1)return;
    const item=items[0],matched=list.filter(t=>t.template?
      item.get('type')==='template'&&t.id===Number(item.get('id')):
      [entityId(t.owner),t.id].includes(entityId(item)));
    return matched.length===1?matched[0].key:undefined;
  }
  function related(list,target) {
    const key=target.template?target.key:target.linked;
    return list.filter(t=>t.key===target.key || (key && (t.key===key||t.linked===key)));
  }
  function snapshot(t){
    const c=t.model;
    return stable([t.key,t.linked,t.modelKey,t.parentKey,t.object.get('name'),t.object.get('parent'),modelOf(c),
      t.owner?.get('template_id'),t.owner?.get('template_ent_ids'),
      c.anim?.stateGraphAsset,c.anim?.animationAssets,animator(c),c.script?.scripts?.ctMouthDriver,c.script?.scripts?.sdsLipSync]);
  }
  function readers(id){
    const refs=[];
    for(const a of assets.list())if(a.get('type')==='template'){
      for(const [key,e] of Object.entries(a.get('data.entities')||{}))
        if(graphId(e.components)===id)refs.push('t:'+a.get('id')+':'+key);
    }
    for(const e of entities.list())if(graphId(e.get('components'))===id)refs.push('e:'+entityId(e));
    return refs.sort();
  }
  function open(key) {
    const context=api.context(),list=targets(),target=list.find(t=>t.key===key);
    if(!context||!target)throw Error('请选择已生成的数字人、Model 或 Template');
    const id=graphId(target.model),graph=assets.get(id);
    if(graph?.get('type')!=='animstategraph')throw Error('找不到角色的动画状态机 #'+id);
    const modelId=modelOf(target.model),sourceModel=assets.get(modelId);
    if(sourceModel?.get('type')!==(target.model.model?.asset?'model':'render'))throw Error('找不到角色模型 #'+modelId);
    const data=copy(graph.get('data')),attrs=animator(target.model),rules=rulesOf(attrs);
    const hint=timingHint(rules,data);
    const initial={...readMotionGraph(data,target.model.anim.animationAssets,attrs||{},hint,{allowUnbound:true}),...playback(attrs||{},rules)};
    const family=related(list,target),tpl=family.find(t=>t.template),refs=readers(id);
    const own=family.map(t=>t.key+(t.template?':'+t.modelKey:''));
    const shared=refs.some(ref=>!own.includes(ref));
    const bound=new Set(initial.rows.map(r=>r.id));
    const clips=new Map(),folders=new Map(assets.list().filter(a=>a.get('type')==='folder').map(a=>[Number(a.get('id')),a.get('name')]));
    const base=tpl?.object.get('path')||graph.get('path')||[];
    const folder=/^(template|animation)$/i.test(folders.get(base.at(-1))||'')?base.at(-2):base.at(-1);
    for(const a of assets.list()){
      if(a.get('type')!=='animation')continue;
      const clipId=Number(a.get('id')),path=a.get('path')||[];
      if(!bound.has(clipId)&&!path.includes(folder))continue;
      const generated=path.some(k=>/^CTAnimationFix$/i.test(folders.get(k)||''));
      const source=Number(a.get('source_asset_id'));
      const propCopy=generated||hasPropTag(a)||!!source&&isPropSource(assets.get(source)?.get('name'));
      const clip={id:clipId,name:a.get('name'),stamp:clipStamp(a,assets),object:a,propCopy,
        get verified(){return !propCopy||generated&&assets.get(clipId)===a&&verifiedModels(a,assets).includes(modelId);}};
      if(!bound.has(clipId)&&!clip.verified)continue;
      clips.set(clipId,clip);
    }
    // A scene saved before a new graph state was added can lack its binding.
    // Offer only the exact matching template slot. Never infer from a filename.
    const missing=initial.rows.filter(row=>!clips.has(row.id));
    const suggestions=[];
    if(tpl&&!target.template)for(const row of missing){
      const id=Number(tpl.model.anim.animationAssets?.['Base:'+row.key]?.asset);
      if(clips.get(id)?.verified)suggestions.push({key:row.key,id});
    }
    const stamps=family.map(snapshot);
    const modelHash=sourceModel.get('file.hash');
    const assigned=new Map(initial.rows.map(r=>[r.key,r.id]));
    function checkBindings(rows){
      for(const r of rows){
        if(r.id===0&&assigned.get(r.key)===0)continue;
        const a=assets.get(r.id),c=clips.get(r.id);
        if(!a||a!==c?.object||a.get('type')!=='animation'||clipStamp(a,assets)!==c.stamp)changed();
        if(!c.verified && assigned.get(r.key)!==r.id)throw Error('道具修复副本验证已失效 #'+r.id);
      }
    }
    function checkLinks(){
      if(assets.get(modelId)!==sourceModel||sourceModel.get('file.hash')!==modelHash)changed();
      for(const t of family){
        const c=t.object.get(t.path.slice(0,-1));
        if(modelOf(c)!==modelId||graphId(c)!==id)changed();
        if(t.linked && (entities.get(t.object.get('parent'))!==t.owner||
          Number(t.owner.get('template_id'))!==tpl?.id||!modelLink(tpl,t.owner,t.id)))changed();
      }
    }
    function guard(draft){
      if(!api.same({context}) || editor.api.globals!==g || !editor.call('permissions:write'))throw Error('场景、分支或编辑权限已变化');
      const now=targets(),other=now.find(t=>t.key===key);
      if(!other || assets.get(id)!==graph || !same(graph.get('data'),data)||!same(readers(id),refs))changed();
      const group=related(now,other);
      if(group.length!==family.length||family.some((t,i)=>{
        const fresh=group.find(o=>o.key===t.key);
        return fresh?.object!==t.object||snapshot(fresh)!==stamps[i];
      }))changed();
      checkLinks();
      checkBindings(draft.rows);
    }
    return {context,target,initial,data,graph,id,clips,tpl,family,shared,refs,guard,checkLinks,checkBindings,missing,suggestions,
      hasTiming:!!hint,hasScript:!!attrs};
  }
  function plan(session,draft,sync) {
    const {initial,clips,target,tpl,shared,family,id,data,graph}=session;
    validate(initial,draft,clips);
    session.guard(draft);
    const provider=facingProvider(initial,draft);
    const next=patchMotionGraph(data,initial,draft),graphChanged=!same(data,next);
    const old=new Map(initial.rows.map(r=>[r.key,r])),extra=draft.rows.filter(r=>!old.has(r.key));
    if(extra.length&&(shared||target.unmatched||(!sync&&!target.template&&tpl)))
      throw Error('新增动作需要同步同一模板和实例。请核对共享状态机和关联模板。');
    const attrs=playbackDelta(initial,draft),changes=[],ops=[];
    const add=(o,path,value)=>{
      const before=copy(read(o,path));
      if(!same(before,value))ops.push({o,path,before,after:copy(value)});
    };
    const binding=draft.rows.filter(r=>r.id!==old.get(r.key)?.id);
    const loops=draft.rows.some(r=>r.loop!==old.get(r.key)?.loop);
    const pinned=!session.hasTiming && (draft.rows.some(r=>r.blend===draft.blend) ||
      draft.pairs.some(p=>!p.automatic&&p.time===draft.blend));
    const timing=!same(timingOf(initial),timingOf(draft))||start(initial)!==start(draft)||
      (pinned&&(!same(draft.pairs,initial.pairs)||draft.rows.some(r=>r.blend!==old.get(r.key)?.blend)));
    if(graphChanged)add(graph,'data',next);
    const recipients=family.filter(t=>t===target||target.template||sync);
    const mouths=[],priorClips=new Map();
    // The selected instance supplies the edit delta. Only the template's
    // pre-edit values describe what a sibling was inheriting.
    const templateAttrs=animator(tpl?.model);
    const templateSlots=tpl?.model.anim.animationAssets;
    let retained=0;
    for(const t of recipients){
      const c=t.model,a=animator(c);
      const inherited=t!==target&&!t.template;
      const write=(path,value)=>add(t.object,t.path+path,value);
      const get=(r)=>c.anim.animationAssets?.['Base:'+r.key]?.asset;
      const previous=initial.rows.map(r=>({...r,id:Number(get(r)??0)}));
      const after=draft.rows.map(r=>({...r,id:Number(get(r)??0)}));
      for(const r of binding){
        const path='anim.animationAssets.Base:'+r.key;
        if(!old.has(r.key)&&get(r)!=null)throw Error('已有同名动画绑定 '+r.key);
        const prior=Number(get(r)??0);
        if(inherited&&get(r)!=null&&prior!==Number(templateSlots?.['Base:'+r.key]?.asset??0)){retained++;continue;}
        // A template-only clip can be outside the selected role's folder.
        // Pin its revision for undo without offering it in the picker.
        if(prior&&prior!==r.id&&!priorClips.has(prior)){
          const clip=assets.get(prior);
          priorClips.set(prior,{clip,stamp:clip&&clipStamp(clip,assets)});
        }
        if(c.anim.animationAssets?.['Base:'+r.key]==null)write(path,{asset:r.id});else write(path+'.asset',r.id);
        after.find(x=>x.key===r.key).id=r.id;
      }
      if(a){
        for(const [k,v] of Object.entries(attrs)){
          if(inherited && overridden(a,templateAttrs,k)){retained++;continue;}
          write(field+k,v);
        }
        if(timing){
          const rules=rulesOf(a);
          if(start(initial)!==start(draft))rules.startTime=start(draft);
          rules.timing=timingOf(draft);
          write(field+'rulesV1',JSON.stringify(rules));
        }
      }else if(Object.keys(attrs).length)throw Error('角色缺少 ctAnimVariants，请先检查播放脚本');
      if(loops||binding.length)mouths.push({t,c,previous,after});
    }
    if(!ops.length)throw Error('没有需要保存的改动');
    if(initial.blend!==draft.blend)changes.push('默认过渡 '+initial.blend+' → '+draft.blend+' 秒');
    for(const row of draft.rows){
      const was=old.get(row.key),name=actionName(row.key);
      if(!was){changes.push('新增 '+row.key+' · #'+row.id);continue;}
      if(was.id!==row.id)changes.push(name+' 动画 '+(was.id?'#'+was.id:'未绑定')+' → #'+row.id);
      if(was.loop!==row.loop)changes.push(name+(row.loop?' 开启循环':' 关闭循环'));
      if(was.speed!==row.speed)changes.push(name+' 速度 '+was.speed+' → '+row.speed);
      if(was.blend!==row.blend)changes.push(name+' 切入 '+(row.blend??'跟随默认'));
    }
    const prior=new Map(initial.pairs.map(p=>[keyOf(p),p]));
    for(const p of draft.pairs){
      const k=keyOf(p),was=prior.get(k);
      if(!was||was.time!==p.time||!!was.automatic!==!!p.automatic)
        changes.push(actionName(p.from)+' → '+actionName(p.to)+' · '+p.time+' 秒'+(p.automatic?'（跟随默认）':''));
      prior.delete(k);
    }
    for(const p of prior.values())changes.push('移除过渡 '+actionName(p.from)+' → '+actionName(p.to));
    for(const [key,value] of Object.entries(attrs))changes.push((captions[key]?.title||key)+' · '+(typeof value==='boolean'?value?'开启':'关闭':value||'沿用默认'));
    const scope=[];
    if(graphChanged){
      const templates=session.refs.filter(k=>k.startsWith('t:')).length;
      scope.push('更新共享状态机 #'+id+'。检测到 '+templates+' 个模板引用、'+(session.refs.length-templates)+
        ' 个当前场景引用。其他场景中共用此状态机的角色也会受到影响。');
    }
    if(extra.length)scope.push('未打开的场景可能缺少新增动作。打开对应场景的微调页，可从关联模板补齐缺失绑定。');
    if(ops.some(op=>op.o!==graph)){
      const affected=recipients.filter(t=>ops.some(op=>op.o===t.object));
      scope.push('更新 '+affected.map(t=>t.template?'模板 #'+t.id:'当前场景「'+t.name+'」').join('、')+' 的动画字段。不会改写未打开场景的实例。');
    }
    if(retained)scope.push('保留其他实例已有的 '+retained+' 项单独设置。');
    if(mouths.some(m=>m.c.script?.scripts?.ctMouthDriver))scope.push('同步核对并更新所改动作的口型配置。');
    return {ops,scope,changes,session,draft:copy(draft),mouths,add,provider,priorClips};
  }
  async function save(review,signal){
    const {ops,session,draft,mouths,add}=review;
    const guard=()=>{
      if(signal?.aborted)throw Error('已取消保存');
      session.guard(draft);
      if(facingProvider(session.initial,draft)!==review.provider)changed();
    };
    guard();
    if(review.provider&&api.dependencies?.inspect){
      await api.dependencies.inspect({context:session.context,cancelled:()=>signal?.aborted});
      guard();
    }
    for(const {t,c,previous,after} of mouths){
      const profile=await tunedMouth(runtime,c,previous,after,signal);
      if(profile!==undefined)add(t.object,t.path+'script.scripts.ctMouthDriver.attributes.profileV1',profile);
    }
    guard();
    await applyEdits(g,editor,api,review);
  }
  return {targets,selected,open,plan,save};
}

// One undo entry covers the graph, template and linked entities. Never
// overwrite a concurrent edit on save, rollback or user-initiated undo.
async function applyEdits(g,editor,api,{session,ops,draft,priorClips}){
  const {graph,id,family,context}=session;
  function valid(){
    return api.same({context})&&editor.api.globals===g&&editor.call('permissions:write')&&
      g.assets.get(id)===graph&&family.every(t=>(t.template?g.assets:g.entities).get(t.id)===t.object);
  }
  function commit(reverse){
    const steps=reverse?ops.slice().reverse():ops;
    const from=reverse?'after':'before',to=reverse?'before':'after';
    if(!valid()||steps.some(op=>!same(read(op.o,op.path),op[from])))changed();
    session.checkLinks();
    session.checkBindings(reverse?session.initial.rows:draft.rows);
    if(reverse)for(const [clipId,{clip,stamp}] of priorClips){
      if(!clip||g.assets.get(clipId)!==clip||clip.get('type')!=='animation'||clipStamp(clip,g.assets)!==stamp)changed();
    }
    const applied=[],history=new Map();
    function set(op,side){
      const value=op[side];
      if(value===undefined)op.o.unset(op.path);else op.o.set(op.path,copy(value));
    }
    try{
      for(const {o} of steps){
        const h=o.history||o.observer?.history;
        if(h&&!history.has(h)){history.set(h,h.enabled);h.enabled=false;}
      }
      for(const op of steps){
        if(!valid()||!same(read(op.o,op.path),op[from]))changed();
        applied.push(op);set(op,to);
        if(!same(read(op.o,op.path),op[to]))throw Error('写入回读失败 · '+op.path);
      }
    }catch(error){
      let partial=false;
      for(const op of applied.reverse()){
        try{
          if(!valid()||!same(read(op.o,op.path),op[to])){partial=true;continue;}
          set(op,from);
        }catch{partial=true;}
      }
      if(partial)throw Error(error.message+' · 请核对已写入的字段');
      throw error;
    }finally{for(const [h,enabled] of history)h.enabled=enabled;}
  }
  commit(false);
  g.history?.add?.({name:'微调数字人动画',undo:()=>commit(true),redo:()=>commit(false)});
  const docs=new Set();
  for(const {o} of ops){
    const key=o.get('uniqueId');
    const doc=entityId(o)?g.realtime?.scenes?.current:key&&g.realtime?.assets?.get?.(key);
    if(doc?.whenNothingPending)docs.add(doc);
  }
  await Promise.all([...docs].map(doc=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('已写入编辑器，等待保存超时，请重新读取核对。')),15000);
    doc.whenNothingPending(()=>{clearTimeout(timer);resolve();});
  })));
  if(!valid()||ops.some(op=>!same(read(op.o,op.path),op.after)))throw Error('写入后内容发生变化，请重新读取核对。');
}
