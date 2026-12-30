import {verifyModel} from './verify.js';
import {components,graph,graphName,modelRotation} from './core.js';
import {fingerprint,keepsId,suggest} from './conflicts.js';
import {verifiedModels} from './prop-service.js';

const idOf=a=>Number(a.get('id'));
const copy=x=>structuredClone(x);
const stable=x=>JSON.stringify(x,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>stable(a)===stable(b);

function mergeModel(old,parts) {
  const c=copy(old);
  c.model={...c.model,type:'asset',asset:parts.model.asset};
  c.anim={...parts.anim,...c.anim,stateGraphAsset:parts.anim.stateGraphAsset,animationAssets:parts.anim.animationAssets,activate:true};
  const scripts=c.script?.scripts||{};
  const originalSlots=scripts.sdsAudioPlayer?.attributes?.slots;
  if (originalSlots?.length) parts.script.scripts.sdsAudioPlayer.attributes.slots=copy(originalSlots);
  const managed=['sdsAudioPlayer','sdsAssistant','sdsLipSync','ctMouthDriver','blinkEyes','ctExplainOnSpeech','ctAnimVariants'];
  const wasLip=!!scripts.sdsLipSync;
  for (const name of managed) delete scripts[name];
  const extra=(c.script?.order||[]).filter(name=>!managed.includes(name));
  c.script={...c.script,enabled:true,order:[...parts.script.order,...extra],scripts:{...parts.script.scripts,...scripts}};
  if (parts.sound) {
    const slots=c.sound?.slots||{};
    if (!Object.values(slots).some(slot=>slot.name==='assistant')) {
      let n=1;while (slots[n]) n++;
      slots[n]=parts.sound.slots[1];
    }
    c.sound={...parts.sound,...c.sound,enabled:true,positional:false,slots};
  } else if (c.sound) {
    const slots=Object.values(c.sound.slots||{});
    if (wasLip && slots.length===1 && slots[0].name==='assistant' && slots[0].asset==null && !slots[0].autoPlay)
      delete c.sound;
    else c.sound.positional=false;
  }
  return c;
}
function shape(data,modelId) {
  const entries=Object.entries(data.entities||{});
  const roots=entries.filter(([,e])=>!e.parent);
  const models=entries.filter(([,e])=>modelId ? e.components?.model?.asset===modelId :
    e.components?.model && e.components?.anim && e.components?.script?.scripts?.sdsAssistant);
  if (roots.length!==1 || models.length!==1 || models[0][1].parent!==roots[0][0])
    throw Error('旧模板没有唯一的标准数字人子节点，请为旧模板改名后新建');
  return {rootKey:roots[0][0],childKey:models[0][0]};
}

function linkedModel(entities,root,keys) {
  const rootId=root.get('resource_id'),map=root.get('template_ent_ids')||{};
  const matches=Object.keys(map).filter(id=>map[id]===keys.childKey);
  const child=matches.length===1 && entities.get(matches[0]);
  if(!child || entities.get(rootId)!==root || map[rootId]!==keys.rootKey ||
      child.get('parent')!==rootId || !child.get('components.model') || !child.get('components.anim'))
    throw Error('场景实例结构不匹配，请用旧资源改名');
  return child;
}

function waitForSave(doc,label){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('等待'+label+' 保存超时，请检查连接后重试')),15000);
    try{doc.whenNothingPending(()=>{clearTimeout(timer);resolve();});}
    catch(e){clearTimeout(timer);reject(e);}
  });
}
// A local Asset.set updates the Observer before the server-side template
// pipeline can see the new revision. Wait for this asset, not just the scene.
async function waitForTemplate(g,template,expected,guard) {
  const store=g.realtime?.assets,id=idOf(template),key=template.get('uniqueId');
  // Older Editor builds without realtime asset access still have to pass
  // the full instance verification below.
  if(typeof store?.get!=='function')return;
  const doc=key!=null && store.get(key);
  if(!doc || doc.loaded===false || typeof doc.whenNothingPending!=='function' || Number(doc.id)!==id)
    throw Error('无法确认模板 #'+id+' 的保存状态，请等待同步后重试');
  await waitForSave(doc,'模板 #'+id);
  guard();
  if(store.get(key)!==doc || doc.loaded===false || Number(doc.id)!==id ||
     g.assets.get(id)!==template || !same(doc.data?.data,expected) || !same(template.get('data'),expected))
    throw Error('模板 #'+id+' 在保存期间已变化，请刷新冲突再试');
}

// Only a new, intact two-node instance can be discarded automatically.
// Never delete a previous instance, extra children or a collaborator's edit.
function instanceRollback(entities,root,previous,templateId,parentId,keys) {
  const rootId=root.get('resource_id');
  if(!rootId || previous.has(rootId) || root.get('parent')!==parentId ||
      Number(root.get('template_id'))!==templateId || typeof entities.delete!=='function')return;
  const child=linkedModel(entities,root,keys),childId=child.get('resource_id');
  if(!childId || previous.has(childId) || !same(root.get('children'),[childId]) ||
     !same(child.get('children'),[]) || Object.keys(root.get('template_ent_ids')).length!==2 ||
     !root.json || !child.json)return;
  const ids=new Set([rootId,childId]);
  const snapshot=()=>stable([root.json(),child.json()]);
  const initial=snapshot();
  return async()=>{
    if(entities.get(rootId)!==root || entities.get(childId)!==child || snapshot()!==initial ||
       entities.list().some(e=>!ids.has(e.get('resource_id')) &&
         (ids.has(e.get('parent')) || references(e.get('components'),ids) || references(e.get('template_ent_ids'),ids))))
      return false;
    await entities.delete([root],{history:false});
    return !entities.get(rootId) && !entities.get(childId);
  };
}

function references(value,ids) {
  if (value==null) return;
  if (typeof value!=='object')return ids.has(String(value))?{id:value,path:[]}:undefined;
  for(const [k,v] of Object.entries(value)){
    if (['walkSpeed','runSpeed','defaultMouthSpeed','blendShapeScale','mouthSpeed','smoothFactor','gain'].includes(k)
      && typeof v==='number') continue;
    if(ids.has(k))return {id:k,path:[k]};
    const hit=references(v,ids);
    if(hit){hit.path.unshift(k);return hit;}
  }
}
function readScene(editor,method,id) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('读取场景超时，已停止删除')),15000);
    const done=x=>{clearTimeout(timer);resolve(x);};
    const fail=()=>{clearTimeout(timer);reject(Error('无法核对其他场景引用，已停止删除'));};
    if (method==='scenes:list') editor.call(method,done,fail);
    else editor.call(method,id,(err,x)=>err?fail():done(x));
  });
}
// Known asset fields give a precise diagnosis. Keep ambiguous matches in
// scripts, settings and other metadata conservative without calling them links.
function sceneProblem(scene,data,ids) {
  const label='场景「'+scene.name+'」#'+scene.id;
  const entities=data?.entities;
  if(!entities || typeof entities!=='object' || Array.isArray(entities))
    return label+' 缺少实体数据，无法核对引用。请刷新场景后重试。';
  const links=[];
  for(const [key,e] of Object.entries(entities)){
    const graph=e?.components?.anim?.stateGraphAsset;
    const name='「'+(e?.name||key)+'」';
    if(ids.has(String(e?.template_id)))links.push(name+' 引用模板 #'+e.template_id);
    if(ids.has(String(graph)))links.push(name+' 引用状态机 #'+graph);
  }
  if(links.length)return label+' 仍在使用旧资源。\n'+links.slice(0,4).join('\n')+
    (links.length>4?'\n另有 '+(links.length-4)+' 处引用。':'');
  const hit=references({entities,settings:data.settings},ids);
  if(hit)return label+' 的 '+hit.path.join('.')+' 匹配 #'+hit.id+'，无法排除引用。';
}
export async function checkOtherScenes(editor,sceneId,ids,guard) {
  guard();
  const list=await readScene(editor,'scenes:list');
  if (!Array.isArray(list)||list.some(s=>!s?.id)||!list.some(s=>String(s.id)===String(sceneId))) throw Error('无法核对场景列表');
  const queue=list.filter(s=>String(s.id)!==String(sceneId));
  while (queue.length) {
    guard();
    const problems=await Promise.all(queue.splice(0,4).map(async scene=>{
      let data;
      try{data=await readScene(editor,'scenes:get',scene.id);}
      catch(e){return '场景「'+scene.name+'」#'+scene.id+' · '+e.message;}
      return sceneProblem(scene,data,ids);
    }));
    guard();
    const problem=problems.find(Boolean);
    if(problem)throw Error(problem+'\n已阻止删除。更新同一角色可选「保留旧副本」或「覆盖」。要保留旧实例，请选「旧资源改名」。');
  }
}
function checkLocal(g,ids,skipTemplate,skipEntities=new Set()) {
  for(const a of g.assets.list()) {
    // State and transition IDs belong to the graph, not to the asset registry.
    if (ids.has(String(idOf(a))) || a===skipTemplate || a.get('type')==='animstategraph') continue;
    if (references(a.get('data'),ids)) throw Error('资源 '+a.get('name')+' #'+idOf(a)+' 仍引用旧资源，已停止删除');
  }
  for(const e of g.entities.list()) {
    if (skipEntities.has(e.get('resource_id'))) continue;
    if (ids.has(String(e.get('template_id'))) || references(e.get('components'),ids))
      throw Error('场景实体 '+e.get('name')+' 仍引用旧资源，已停止删除');
  }
}
async function rename(editor,a,name) {
  const observer=a.observer||a;
  const error=editor.call('assets:rename:validate',observer,name);
  if (error) throw Error(String(error));
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('改名响应超时，请检查 #'+idOf(a))),12000);
    const done=err=>{clearTimeout(timer);err?reject(Error(String(err))):resolve();};
    const problem=editor.call('assets:rename',observer,name,done);
    if (problem) done(problem);
  });
  for(let i=0;i<60 && a.get('name')!==name;i++) await new Promise(done=>setTimeout(done,80));
  if (a.get('name')!==name) throw Error('改名未同步，请检查 #'+idOf(a));
}

export function validateChoices(assets,plan) {
  for (const item of plan) {
    const a=assets.get(item.asset.id);
    if (!a || !item.stamp || fingerprint(a)!==item.stamp)
      throw Error('资源 #'+item.asset.id+' 已变化，请刷新冲突再选择');
  }
}

// Only act on the IDs and versions shown in the conflict review.
export async function updateExisting({s,plan,editor,pc,sceneId,sceneRoot,guard,progress}) {
  const g=editor.api.globals,{assets,entities}=g;
  const get=item=>assets.get(item.asset.id);
  const itemOf=type=>plan.find(p=>p.asset.type===type && p.action!=='rename');
  const ti=itemOf('template'), gi=itemOf('animstategraph');
  const oldT=ti&&get(ti), oldG=gi&&get(gi);
  const templateDir=s.catalog.templateFolder.id;
  if(oldT && oldT.get('path')?.at(-1)!==templateDir) throw Error('同名模板不在目标目录，请刷新冲突');
  const origin=s.sourceId&&assets.get(s.sourceId);
  if (s.sourceId && (s.workflow!=='art' || !origin || fingerprint(origin)!==s.sourceStamp))
    throw Error('美术表现来源已变更，请重新检测');
  if (origin && oldT && origin!==oldT)throw Error('要保留其他来源的结构和脚本，请使用新的模板名');
  const templateData=(origin||oldT)&&copy((origin||oldT).get('data'));
  const linked=oldT?entities.list().filter(e=>Number(e.get('template_id'))===idOf(oldT)):[];
  const preserve=!!origin || (ti && (keepsId(ti.action)||linked.length));
  const keys=preserve?shape(templateData,origin?(s.originalModelId??s.modelId):undefined):null;
  const instanceVersion=(root,child)=>stable([root.get('template_ent_ids'),root.get('parent'),
    child.get('components.model'),child.get('components.anim'),child.get('components.script'),child.get('components.sound')]);
  const links=linked.map(root=>{
    const child=linkedModel(entities,root,keys);
    return {root,child,childId:child.get('resource_id'),version:instanceVersion(root,child)};
  });
  const removals=plan.filter(p=>p.action==='remove');
  const removedIds=new Set(removals.map(p=>String(p.asset.id)));
  const backups=[],renamed=[],added=[],undo=[];
  // Observers can still return their last value after removal from the registry.
  // Pin actual input assets and all uploaded replacements through the final check.
  const uploaded=new Map();
  const sourceVersion=a=>stable([a.get('type'),a.get('path'),a.get('file.hash'),a.get('data.mapping'),a.get('data.events'),
    a.get('source_asset_id'),verifiedModels(a,assets)]);
  const sources=[...new Set([s.modelId,...s.rows.map(row=>row.id)])].map(id=>{
    const a=assets.get(id);
    if(!a)throw Error('模型或动画 #'+id+' 已移除，请重新扫描');
    return {id,a,version:sourceVersion(a)};
  });
  function checkResources(){
    for(const {id,a,version} of sources){
      if(assets.get(id)!==a || sourceVersion(a)!==version)throw Error('模型或动画 #'+id+' 已变化，请重新扫描');
    }
    for(const [a,version] of uploaded){
      if(assets.get(idOf(a))!==a || fingerprint(a)!==version)throw Error('备份或新资源 #'+idOf(a)+' 已变化，请重新核对');
    }
  }
  function checkLinks(){
    for(const {root,child,version} of links){
      if(root.get('template_id')!=idOf(oldT)||linkedModel(entities,root,keys)!==child||
          instanceVersion(root,child)!==version)throw Error('关联实例已变化，请重新核对');
    }
  }
  const partsFor=(graphId,childId)=>components(s,graphId,childId,k=>g.schema.components.getDefaultData(k));
  let committed=false,createdRootId,discardInstance;
  function writable() {
    guard();
    if(!editor.call('permissions:write')) throw Error('编辑权限已变化');
  }
  function change(obj,path,value) {
    writable();
    // Some Editor observers report null for missing components. Restore an
    // absent field with unset, while keeping a genuinely authored null.
    function read(){
      const current=obj.get(path),i=path.lastIndexOf('.');
      if(current===null && i>=0 && !Object.hasOwn(obj.get(path.slice(0,i))||{},path.slice(i+1)))return;
      return current;
    }
    const before=copy(read());
    if (same(before,value)) return;
    const next=copy(value);
    undo.push(()=>{
      if (!same(read(),next)) throw Error('内容已变化');
      if (before===undefined) obj.unset(path);else obj.set(path,before);
      if (!same(read(),before)) throw Error('未能恢复原值');
    });
    if (next===undefined) obj.unset(path);else obj.set(path,copy(next));
    if (!same(read(),next)) throw Error('回读不一致 '+path);
  }
  function occupant(folderId,name) {
    return assets.list().find(a=>Number(a.get('path')?.at(-1))===folderId &&
      a.get('name')?.toLowerCase()===name.toLowerCase());
  }
  async function upload(type,name,data,folderId,base) {
    writable();
    if (occupant(folderId,name)) throw Error('目录中已有 '+name+'，请刷新冲突');
    const folder=assets.get(folderId);
    if (folder?.get('type')!=='folder') throw Error('目标目录已变化');
    const input={name,data:copy(data),folder,preload:base?.get('preload')!==false,tags:base?.get('tags')||[]};
    const a=await assets.upload({...input,type});
    if (!a || s.catalog.byId.has(idOf(a))) throw Error('未返回新资源，请核对 '+name);
    added.push(a);
    writable();
    if (assets.get(idOf(a))!==a || a.get('type')!==type || a.get('name')!==name || Number(a.get('path')?.at(-1))!==folderId ||
        !same(a.get('data'),data)) throw Error('新资源回读不一致 #'+idOf(a));
    uploaded.set(a,fingerprint(a));
    return a;
  }
  try {
    writable();
    validateChoices(assets,plan);
    if (removals.length) {
      progress('核对当前场景和资源引用');
      checkLocal(g,removedIds,oldT,new Set(links.flatMap(x=>[x.childId,x.root.get('resource_id')])));
    }
    let savedGraph;
    for (const item of [gi,ti]) {
      if (item?.action!=='backup') continue;
      progress('保留旧副本 · '+item.name);
      const original=get(item);
      const data=copy(original.get('data'));
      if (item===ti && savedGraph) for (const e of Object.values(data.entities||{})) {
        if (Number(e.components?.anim?.stateGraphAsset)===idOf(oldG)) e.components.anim.stateGraphAsset=idOf(savedGraph);
      }
      const saved=await upload(item.asset.type,item.name,data,item.asset.path.at(-1),original);
      backups.push({name:item.name,id:idOf(saved)});
      if (item===gi) savedGraph=saved;
    }
    validateChoices(assets,plan);
    checkResources();
    checkLinks();
    for (const item of plan) {
      if (keepsId(item.action)) continue;
      writable();
      validateChoices(assets,[item]);
      const a=get(item),before=a.get('name');
      const next=item.action==='remove'?suggest(s.catalog,item.asset,'rename',plan):item.name;
      progress('旧资源改名 · '+before+' → '+next);
      if (occupant(item.asset.path.at(-1),next)) throw Error('名称已占用 '+next);
      try {
        await rename(editor,a,next);
      } finally {
        if(a.get('name')===next)renamed.push({a,before,after:fingerprint(a)});
      }
      // Renaming is asynchronous. Only the name was authorized to change.
      if(get(item)!==a || fingerprint(a,before)!==item.stamp)
        throw Error('改名期间资源 #'+idOf(a)+' 已变化，请刷新冲突');
    }
    writable();
    validateChoices(assets,plan.filter(p=>keepsId(p.action)));
    checkResources();
    checkLinks();
    progress('更新动画状态机');
    const graphData=graph(s.rows,s.blend,s.pairs);
    const state=gi && keepsId(gi.action)?oldG:await upload('animstategraph',graphName(s),graphData,s.catalog.graphFolder.id);
    if (state===oldG) change(state,'data',graphData);
    const stateId=idOf(state),next=preserve?copy(templateData):{entities:{}};
    const rootKey=keys?.rootKey||pc.guid.create(),childKey=keys?.childKey||pc.guid.create();
    const parts=partsFor(stateId,childKey);
    const rotation=modelRotation(s.params),scale=Array(3).fill(s.params.scale);
    const record=(id,parent)=>({resource_id:id,parent,children:[],enabled:true,tags:[],components:{},
      position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]});
    const rootData=next.entities[rootKey]??={...record(rootKey,null),children:[childKey]};
    const model=next.entities[childKey]??={...record(childKey,rootKey),name:'Model'};
    rootData.name=s.role.trim();
    model.rotation=rotation;model.scale=scale;
    model.components=preserve?mergeModel(model.components,parts):parts;
    progress('更新 Template 与关联实例');
    if (ti && keepsId(ti.action)) validateChoices(assets,[ti]);
    const template=ti && keepsId(ti.action)?oldT:await upload('template',s.name,next,templateDir);
    const id=idOf(template);
    if(state!==oldG || template!==oldT){
      checkResources();
      checkLinks();
    }
    if(oldT && entities.list().some(e=>Number(e.get('template_id'))===idOf(oldT) && !linked.includes(e)))
      throw Error('关联实例已变化，请刷新冲突');
    if (template===oldT) change(template,'data',next);
    const verifiedLinks=[];
    for(const {root,child,childId} of links) {
      writable();
      if (root.get('template_id')!=idOf(oldT) || linkedModel(entities,root,keys)!==child)
        throw Error('场景实例已变化');
      const prior=templateData.entities[childKey];
      if (root.get('name')===templateData.entities[rootKey].name) change(root,'name',rootData.name);
      for(const field of ['rotation','scale']) if(same(child.get(field),prior[field])) change(child,field,model[field]);
      const merged=mergeModel(child.get('components'),partsFor(stateId,childId));
      verifiedLinks.push({root,child,childId,merged});
      for (const key of ['model','anim','script','sound']) if(merged[key]) change(child,'components.'+key,merged[key]);
      if (!merged.sound && child.get('components.sound')) change(child,'components.sound',undefined);
      if (template!==oldT) change(root,'template_id',id);
    }
    const sceneRootId=sceneRoot.get('resource_id');
    let root=linked.find(e=>e.get('parent')===sceneRootId);
    if (!root) {
      writable();
      if(template===oldT){
        progress('等待模板保存后创建实例');
        await waitForTemplate(g,template,next,writable);
        writable();
      }
      if(assets.get(id)!==template || template.get('path')?.at(-1)!==templateDir ||
          assets.get(stateId)!==state || !same(state.get('data'),graphData) || !same(template.get('data'),next) ||
          entities.list().some(e=>Number(e.get('template_id'))===id && (!linked.includes(e)||e.get('parent')===sceneRootId)))
        throw Error('资源或关联实例已变化，请刷新冲突');
      const previous=new Set(entities.list().map(e=>e.get('resource_id')));
      [root]=await assets.instantiateTemplates([template],sceneRoot,{history:true,select:false});
      createdRootId=root?.get('resource_id');
      writable();
      if(!createdRootId || previous.has(createdRootId))throw Error('未返回新的场景实例，请核对层级');
      discardInstance=instanceRollback(entities,root,previous,id,sceneRootId,{rootKey,childKey});
    }
    if(removals.length){
      // The shared graph can still be referenced by a retained template
      // or by the previous server revision of a migrated instance.
      progress('等待关联实例保存');
      if(template===oldT && !createdRootId)await waitForTemplate(g,template,next,writable);
      const scene=g.realtime?.scenes?.current;
      if(typeof scene?.whenNothingPending==='function'){
        await waitForSave(scene,'场景 #'+sceneId);
        writable();
        if(scene!==g.realtime.scenes.current||!scene.data?.entities)throw Error('无法确认场景已保存，请重新核对');
        if(Object.values(scene.data.entities).some(e=>removedIds.has(String(e?.template_id))||
          references(e?.components,removedIds)) || references(scene.data.settings,removedIds))
          throw Error('当前场景仍引用旧资源，已停止删除');
      }
      // Another scene may have gained a reference during uploads or renames.
      progress('删除前复查其他场景引用');
      await checkOtherScenes(editor,sceneId,removedIds,writable);
    }
    writable();
    checkResources();
    if(assets.get(id)!==template || assets.get(stateId)!==state || Number(state.get('path')?.at(-1))!==s.catalog.graphFolder.id ||
       state.get('name')!==(state===oldG?gi.asset.name:graphName(s)) ||
       template.get('name')!==(template===oldT?ti.asset.name:s.name))
      throw Error('模板或状态机已变化，请刷新冲突');
    if (!root || root.get('template_id')!=id || root.get('parent')!==sceneRootId ||
        entities.get(root.get('resource_id'))!==root || template.get('path')?.at(-1)!==templateDir)
      throw Error('请核对当前场景 Root 下的实例及 template 目录');
    if (!same(template.get('data'),next)||!same(state.get('data'),graphData)) throw Error('资源已变更，已停止处理');
    verifyModel(template.get('data.entities.'+childKey+'.components'),model.components,childKey,'模板');
    for(const {root:owner,child,childId,merged} of verifiedLinks){
      if(owner.get('template_id')!=id || linkedModel(entities,owner,keys)!==child)
        throw Error('关联实例已变化，请重新核对');
      verifyModel(child.get('components'),merged,childId,'关联实例 '+childId);
    }
    if(!linked.includes(root)){
      const child=linkedModel(entities,root,{rootKey,childKey});
      verifyModel(child.get('components'),model.components,child.get('resource_id'),'新实例');
    }
    if (removals.length) {
      checkLocal(g,removedIds);
      const targets=removals.map(item=>{
        const a=get(item);
        if (!a || !renamed.some(r=>r.a===a && fingerprint(a)===r.after)) throw Error('待删除资源已变化');
        return a;
      });
      progress('删除已替换的旧资源');
      committed=true;
      await assets.delete(targets);
      if (removals.some(p=>assets.get(p.asset.id))) throw Error('旧资源仍在目录中，请检查 Assets');
    }
    committed=true;
    writable();
    if (s.select) g.selection.set([root],{history:true});
    return {id,stateId,rootId:root.get('resource_id'),count:s.rows.length,name:s.name,scripts:parts.script.order.length,backups};
  } catch(error) {
    let uncertain=committed;
    if (!committed) {
      if(discardInstance){
        try{writable();if(await discardInstance())createdRootId=null;}
        catch{uncertain=true;}
      }
      for (const revert of undo.reverse()) {
        try {writable();revert();} catch {uncertain=true;}
      }
      for (const {a,before,after} of renamed.reverse()) {
        try {
          writable();
          if (assets.get(idOf(a))!==a || fingerprint(a)!==after) throw Error('旧资源已变化');
          const clash=occupant(a.get('path').at(-1),before);
          if (clash) {
            const pending=before+'Pending'+idOf(clash);
            if (uploaded.get(clash)!==fingerprint(clash) || occupant(a.get('path').at(-1),pending)) throw Error('名称已占用');
            await rename(editor,clash,pending);
          }
          writable();
          await rename(editor,a,before);
        } catch {uncertain=true;}
      }
    }
    const notes=[error?.message||'请求失败'];
    if(createdRootId)notes.push('请核对场景实例 '+createdRootId);
    if (uncertain) notes.push('请核对相关资源 #'+plan.map(p=>p.asset.id).join('、#'));
    if (added.length) notes.push('已创建并保留 #'+added.map(idOf).join('、#'));
    throw Error(notes.join(' · '));
  }
}
