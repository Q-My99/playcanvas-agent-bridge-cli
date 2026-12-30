import source from '../runtime/ctHumanTest.js' with {type:'text'};
import markup from './lab.html' with {type:'text'};
import styles from './lab.css' with {type:'text'};
import narration from './narration.base64' with {type:'text'};
import face from '../runtime/face-tuning.js' with {type:'text'};
import actions from '../runtime/action-testing.js' with {type:'text'};
import framing from '../runtime/camera-framing.js' with {type:'text'};
import fields from './face-fields.json';

const sceneName='TestScene',marker='custom-tools-human-test',roleTag='custom-tools-role-';
export const labSource=source.replace("'__LAB_MARKUP__'",()=>JSON.stringify('<style>'+styles+'\n</style>'+markup))
  .replace("'__LAB_ACTIONS__'",()=>actions)
  .replace("'__LAB_CAMERA__'",()=>framing)
  .replace("'__LAB_FACE__'",()=>face.replace("'__FACE_FIELDS__'",()=>JSON.stringify(fields)))
  .replace("'__LAB_SAMPLE__'",()=>JSON.stringify(narration.trim()));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const roleModel=c=>!!(c?.anim && (c.model || c.render) && c.script?.scripts?.sdsAssistant);
const idOf=e=>e.get('resource_id');
const stable=x=>JSON.stringify(x,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
  ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>stable(a)===stable(b);
function rpc(editor,method,...args) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('场景操作超时，请先检查场景列表')),30000);
    const done=r=>{clearTimeout(timer);resolve(r);};
    const fail=e=>{clearTimeout(timer);reject(Error(e?.message||String(e||'场景请求失败')));};
    if(method==='scenes:get')editor.call(method,...args,(e,r)=>e?fail(e):done(r));
    else editor.call(method,...args,done,fail);
  });
}
export function selectionForLab(g) {
  const selected=g.selection.items;
  if(selected.length>1)throw Error('每次请选择一个数字人或一个 Template');
  const item=selected[0];
  if(!item)return null;
  if(item.get('type')==='template') {
    if(Object.values(item.get('data.entities')||{}).filter(e=>roleModel(e.components)).length!==1)
      throw Error('请选择含唯一 sdsAssistant 和 Anim 的数字人 Template');
    return {template:Number(item.get('id')),name:item.get('name')};
  }
  if(!idOf(item)||item===g.entities.root||item.get('name')==='TinyAppRoot'||item.get('tags')?.includes(marker))return null;
  const parent=e=>g.entities.get(e.get('parent'));
  const list=g.entities.list();
  let root=item;
  while(root && root!==g.entities.root && !root.get('template_id') && !roleModel(root.get('components')) &&
    !list.some(e=>e.get('parent')===idOf(root)&&roleModel(e.get('components'))))root=parent(root);
  if(!root || root===g.entities.root || root.get('name')==='TinyAppRoot')return null;
  if(roleModel(root.get('components')) && parent(root)!==g.entities.root && parent(root)?.get('name')!=='TinyAppRoot')root=parent(root);
  const models=list.filter(e=>(e===root||e.get('parent')===idOf(root))&&roleModel(e.get('components')));
  if(models.length!==1)throw Error('未找到唯一的数字人 Model 和 Anim，请检查角色层级');
  const model=models[0];
  const template=Number(root.get('template_id'));
  const snapshot=e=>({name:e.get('name'),resource_id:idOf(e),enabled:e.get('enabled')!==false,
    position:e.get('position'),rotation:e.get('rotation'),scale:e.get('scale'),tags:e.get('tags')||[],
    components:e.get('components')||{},children:(e.get('children')||[]).map(id=>snapshot(g.entities.get(id)))});
  return {template:template||null,name:root.get('name'),id:idOf(root),modelId:idOf(model),
    templateModel:root.get('template_ent_ids')?.[idOf(model)],
    templateIds:structuredClone(root.get('template_ent_ids')||{}),
    tree:template?null:structuredClone(snapshot(root)),model:structuredClone(model.get('components'))};
}

function remap(data,ids) {
  if(typeof data==='string')return ids.get(data)||data;
  if(Array.isArray(data))return data.map(x=>remap(x,ids));
  if(data && typeof data==='object')return Object.fromEntries(Object.entries(data).map(([k,v])=>[k,remap(v,ids)]));
  return data;
}
function copyRole(pc,role){
  const ids=new Map();
  function collect(e){ids.set(e.resource_id,pc.guid.create());e.children.forEach(collect);}
  collect(role.tree);
  let tree=remap(role.tree,ids);
  if(roleModel(tree.components))tree={name:role.name,tags:[],children:[tree]};
  tree.tags=[...tree.tags,roleTag+role.id];tree.position=[0,0,0];tree.enabled=true;
  return tree;
}

function validateMotion(assets,source){
  const kind=source.model?'model':'render',model=source[kind]?.asset;
  if(!model||assets.get(Number(model))?.get('type')!==kind)throw Error('模型引用失效，未同步动作');
  const graph=assets.get(Number(source.anim.stateGraphAsset)),clips=source.anim.animationAssets||{};
  if(graph?.get('type')!=='animstategraph'||!Object.keys(clips).length)
    throw Error('状态机或动画绑定缺失，未同步动作');
  const data=graph.get('data'),base=Object.values(data?.layers||{}).find(l=>l.name==='Base');
  const names=new Set(Object.values(base?.states||{}).map(i=>data.states?.[i]?.name)
    .filter(k=>k&&!['START','ANY','END'].includes(k)));
  for(const [key,clip] of Object.entries(clips)){
    if(assets.get(Number(clip?.asset))?.get('type')!=='animation'||
       (names.size&&key.startsWith('Base:')&&!names.has(key.slice(5))))
      throw Error('动画 '+key+' 引用失效，未同步动作');
  }
  if([...names].some(k=>!clips['Base:'+k]))throw Error('状态机存在未绑定动作，未同步动作');
  const variants=source.script.scripts.ctAnimVariants,attrs=variants?.attributes;
  if(variants?.enabled!==false && attrs && attrs.overrideEnabled!==false){
    const wanted=[];
    for(const key of ['Start','Wait','Walk','Run','Stop','Over'])
      if(attrs['receive'+key]!==false)wanted.push(attrs['target'+key]);
    if(attrs.customEnabled)wanted.push(attrs.customTarget);
    if(attrs.receiveAssistant!==false)wanted.push(attrs.explainTarget);
    for(const name of wanted)if(name && !clips['Base:'+name]?.asset)
      throw Error('播放目标「'+name+'」引用失效，未同步动作');
  }
}

// Both the Actor and any sibling bones referenced from its components get
// new scene IDs. Resolve them by template entity keys, never by display name.
function mappedIds(entities,instance,host,role,child){
  const map=instance.get('template_ent_ids')||{},entries=Object.entries(map);
  const unique=object=>new Set(Object.values(object)).size===Object.keys(object).length;
  if(instance.get('parent')!==idOf(host)||!role.templateModel||map[idOf(child)]!==role.templateModel||
     !unique(role.templateIds)||!unique(map))
    throw Error('模板实体映射不唯一或与源角色不匹配，未同步动作');
  const reverse=new Map(entries.map(([guid,key])=>[key,guid]));
  const ids=new Map([[role.id,idOf(instance)],[role.modelId,idOf(child)]]);
  for(const [old,key] of Object.entries(role.templateIds)){
    const guid=reverse.get(key);
    if(!guid||!entities.get(guid)||(ids.has(old)&&ids.get(old)!==guid))
      throw Error('角色骨骼或实体映射已变化，未同步动作');
    ids.set(old,guid);
  }
  return ids;
}

// On rebuild, keep test-only face tuning, audio and transforms. The profile's
// state/curve indices belong to the selected clips and must move with them.
function motionFields(source,dest,ids){
  const changes=[
    ['components.anim.stateGraphAsset',source.anim.stateGraphAsset],
    ['components.anim.animationAssets',source.anim.animationAssets]
  ];
  const a=source.script.scripts,b=dest.script.scripts;
  if(source.anim.rootBone)changes.push(['components.anim.rootBone',ids.get(source.anim.rootBone)]);
  const audio=a.sdsLipSync?.attributes?.fallbackAudioPlayerEntity;
  if(audio)changes.push(['components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity',ids.get(audio)]);
  const attached=name=>[source,dest].every(c=>c.script.order?.filter(n=>n===name).length===1);
  if(a.ctAnimVariants||b.ctAnimVariants){
    if(!a.ctAnimVariants?.attributes||!b.ctAnimVariants?.attributes||!attached('ctAnimVariants'))
      throw Error('请检查所选角色和测试实例的 ctAnimVariants，未同步动作');
    changes.push(['components.script.scripts.ctAnimVariants',a.ctAnimVariants]);
  }
  if(!!a.sdsLipSync!==!!b.sdsLipSync)throw Error('角色口型驱动不匹配，未同步动作');
  if(a.ctMouthDriver||b.ctMouthDriver){
    const driver=a.ctMouthDriver?.attributes,old=b.ctMouthDriver?.attributes;
    let next,prior;
    try{next=JSON.parse(driver.profileV1);prior=JSON.parse(old.profileV1);}catch{}
    const keys=Object.keys(source.anim.animationAssets).filter(k=>k.startsWith('Base:')).map(k=>k.slice(5));
    if(a.sdsLipSync||!attached('ctMouthDriver')||next?.version!==1||prior?.version!==1||
       !Array.isArray(next.states)||!Array.isArray(next.curves)||next.states.length!==keys.length||
       keys.some(k=>!next.states.some(r=>r?.name===k))||
       next.states.some(r=>r.curve!==-1&&(!Number.isInteger(r.curve)||!next.curves[r.curve]?.bytes)))
      throw Error('口型驱动或口型曲线与动作不匹配，未同步动作');
    for(const key of Object.keys(fields.ctMouthDriver))if(Object.hasOwn(prior,key))next[key]=prior[key];
    const prefix='components.script.scripts.ctMouthDriver.attributes.';
    changes.push([prefix+'profileV1',JSON.stringify(next)],[prefix+'mouthDriveMode',driver.mouthDriveMode]);
  }
  return changes;
}

function syncActions(entities,instance,host,role,guard,first=false){
  const models=entities.list().filter(e=>e.get('parent')===idOf(instance)&&roleModel(e.get('components')));
  if(instance.get('parent')!==idOf(host)||models.length!==1)
    throw Error('请检查 TinyAppRoot 下同模板的测试实例及其 Model 节点，未同步动作');
  const child=models[0],source=role.model,dest=child.get('components');
  const ids=mappedIds(entities,instance,host,role,child);
  const kind=source.model?'model':'render';
  if(!source[kind]?.asset || (!first&&source[kind].asset!==dest[kind]?.asset))
    throw Error('测试角色与所选实例的模型不匹配，未同步动作');
  const entries=first?['model','render','script','anim','sound'].filter(k=>source[k])
    .map(k=>['components.'+k,remap(source[k],ids)]):motionFields(source,dest,ids);
  const changes=entries.map(([path,value])=>[path,value,structuredClone(child.get(path))]);
  function check(){
    guard();
    if(entities.get(idOf(instance))!==instance||entities.get(idOf(child))!==child||
       Number(instance.get('template_id'))!==role.template||child.get('parent')!==idOf(instance)||
       instance.get('template_ent_ids')?.[idOf(child)]!==role.templateModel)
      throw Error('测试实例已变化，未同步动作');
  }
  const undo=[];
  try{
    for(const [path,value,before] of changes){
      check();
      if(!same(child.get(path),before))throw Error('同步期间测试实例已变化，请重新核对');
      if(same(child.get(path),value))continue;
      undo.push([path,before,value]);
      child.set(path,structuredClone(value),{history:true});
      if(!same(child.get(path),value))throw Error('测试实例动作回读失败，请检查 '+path);
    }
  }catch(error){
    check();
    for(const [path,before,value] of undo.reverse()){
      if(!same(child.get(path),value))continue;
      if(before===undefined)child.unset(path,{history:false});
      else child.set(path,before,{history:false});
    }
    throw error;
  }
  return ()=>{
    check();
    if(changes.some(([path,value])=>!same(child.get(path),value)))throw Error('保存期间测试实例的动作已变化，请重新核对');
  };
}

// Capture selection before scene:load clears the selection and entity observers.
export async function buildTestScene(editor,pc,api,report,alive) {
  const g=editor.api.globals,initial=api.destination(),{assets}=g;
  if(!initial)throw Error('等待当前场景加载后重试');
  const role=selectionForLab(g);
  const template=role?.template&&assets.get(role.template);
  const original=template&&stable(template.get('data.entities'));
  function checkSource(){
    if(!role)return;
    if(!role.model){
      const models=Object.values(template.get('data.entities')||{}).filter(e=>roleModel(e.components));
      if(models.length!==1)throw Error('所选模板已变化，请重新选择');
      validateMotion(assets,models[0].components);
      return;
    }
    const source=g.entities.get(role.modelId),owner=g.entities.get(role.id);
    if(!owner||!same(source?.get('components'),role.model)||Number(owner.get('template_id')||0)!==(role.template||0)||
       !same(owner.get('template_ent_ids')||{},role.templateIds))throw Error('所选数字人已变化，请重新选择');
    if(role.template){
      const refs=new Set([role.id,role.modelId,...Object.keys(role.templateIds)]);
      for(const id of [role.model.anim.rootBone,role.model.script.scripts.sdsLipSync?.attributes?.fallbackAudioPlayerEntity])
        if(id&&!refs.has(id))throw Error('角色引用了模板外的骨骼或口型实体，未同步动作');
      if(!role.templateModel || !roleModel(template.get('data.entities.'+role.templateModel+'.components'))||
          new Set(Object.values(role.templateIds)).size!==Object.keys(role.templateIds).length)
        throw Error('源角色模板映射不唯一或已变化，未同步动作');
    }
    validateMotion(assets,role.model);
  }
  const guard=(sceneId=initial.sceneId)=>{
    const d=api.destination();
    if(!alive()||!d||d.projectId!==initial.projectId||d.branchId!==initial.branchId||String(d.sceneId)!==String(sceneId))
      throw Error('工程、场景或分支已变化，停止构建');
    if(!editor.call('permissions:write'))throw Error('需要当前工程的编辑权限');
    if(role?.template&&(!template||assets.get(role.template)!==template||template.get('type')!=='template'||
       stable(template.get('data.entities'))!==original))throw Error('所选模板已变化，请重新选择');
    return d;
  };
  guard();checkSource();
  report('核对数字人和场景…');
  const matching=async()=> (await rpc(editor,'scenes:list')).filter(s=>s.name===sceneName);
  const scenes=await matching();
  if(scenes.length>1)throw Error('存在多个 TestScene，请先整理同名场景');
  let scene=scenes[0];
  if(scene){
    const data=await rpc(editor,'scenes:get',String(scene.id));
    const members=Object.values(data?.entities||{});
    if(members.filter(e=>e.tags?.includes(marker)).length>1 || members.filter(e=>e.name==='TinyAppRoot').length>1)
      throw Error('TestScene 有多个测试台或 TinyAppRoot，请先检查场景层级');
    const blank=members.length>0 && members.length<=3 && members.every(e=>!e.parent ? !Object.keys(e.components||{}).length :
      (!e.template_id && !e.children?.length && Object.keys(e.components||{}).length===1 &&
        ((e.name==='Camera' && e.components.camera)||(e.name==='Light' && e.components.light))));
    if(!members.some(e=>e.tags?.includes(marker) && e.components?.script?.scripts?.ctHumanTest) && !blank)
      throw Error('已有非工具创建的 TestScene，请先将原场景改名，以保留其内容');
  }
  guard();
  if(role && !editor.call('assets:scripts:assetByScript','sdsAssistant'))
    throw Error('请先在「工程依赖注入」中检查 Tiny Runtime');
  report('准备 Launch 测试脚本…');
  await api.dependencies.ensureLab({context:initial.key,cancelled:()=>!alive()},labSource);
  guard();checkSource();
  if(!scene){
    report('创建 TestScene…');
    const created=await rpc(editor,'scenes:new',sceneName);
    const candidates=await matching();
    if(candidates.length!==1||String(candidates[0].id)!==String(created.id))
      throw Error('已请求创建场景，请检查 TestScene 是否唯一');
    scene=candidates[0];
  }
  guard();
  if(String(scene.id)!==String(initial.sceneId)){
    report('打开 TestScene…');
    await rpc(editor,'scenes:get',String(scene.id));
    guard();checkSource();
    editor.call('scene:load',scene.uniqueId);
    let loaded=false;
    for(let n=0;n<500;n++){
      const d=api.destination();
      if(!alive())break;
      // While unloading, the Editor can expose an empty project/scene.
      // Wait for the destination's root, branch and uniqueId as a unit.
      if(d && String(d.sceneId)===String(scene.id) && d.branchId===initial.branchId &&
         String(g.realtime.scenes.current.uniqueId)===String(scene.uniqueId)){
        loaded=true;break;
      }
      if(d && n>12 && String(d.sceneId)!==String(initial.sceneId))break;
      await pause(80);
    }
    if(!loaded)throw Error('未能确认 TestScene 已加载，请打开该场景后重试');
  }
  const entities=g.entities,root=guard(scene.id).root;
  const target=()=>{
    const d=guard(scene.id);
    if(g.entities!==entities||d.root!==root||String(g.realtime.scenes.current.uniqueId)!==String(scene.uniqueId))
      throw Error('测试场景已变化，停止构建');
    return d;
  };
  async function saved() {
    target();
    const current=g.realtime.scenes.current;
    if(typeof current.whenNothingPending==='function')await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('等待 TestScene 保存超时，请检查连接再重试')),16000);
      current.whenNothingPending(()=>{clearTimeout(timer);resolve();});
    });
    target();
  }
  target();
  if(entities.list().filter(e=>e.get('tags')?.includes(marker)).length>1 ||
     entities.list().filter(e=>e.get('name')==='TinyAppRoot').length>1)
    throw Error('TestScene 有多个测试台或 TinyAppRoot，请先检查场景层级');
  function create(name,parent,components={},tags=[],position=[0,0,0],rotation=[0,0,0]){
    target();
    return entities.create({name,parent,components,tags,enabled:true,position,rotation,scale:[1,1,1],children:[]},{history:true,select:false});
  }
  const tagged=tag=>entities.list().find(e=>e.get('tags')?.includes(tag));
  const defaults=key=>g.schema.components.getDefaultData(key);
  report('设置测试机位与灯光…');
  let rig=tagged(marker);
  if(!rig)rig=create('数字人测试台',root,{script:{...defaults('script'),enabled:true,order:['ctHumanTest'],
    scripts:{ctHumanTest:{enabled:true,attributes:{preferred:null,audioSources:[{name:'',url:'',asset:null}]}}}}},[marker]);
  if(!rig?.get('components.script.scripts.ctHumanTest'))throw Error('测试台节点缺少 ctHumanTest，请检查 TestScene');
  let host=entities.list().find(e=>e.get('name')==='TinyAppRoot');
  if(!host)host=create('TinyAppRoot',root);
  function stageNode(name,type,options,tags,position,rotation){
    if(tagged(tags.at(-1)))return;
    const node=entities.list().find(e=>e.get('parent')===idOf(root) && e.get('name')===name && e.get('components.'+type));
    if(!node)return create(name,root,{[type]:{...defaults(type),...options}},tags,position,rotation);
    target();
    node.set('tags',[...new Set([...(node.get('tags')||[]),...tags])],{history:true});
    node.set('position',position,{history:true});node.set('rotation',rotation,{history:true});
    for(const [key,value] of Object.entries(options))node.set('components.'+type+'.'+key,value,{history:true});
  }
  stageNode('Camera','camera',{enabled:true,priority:100,fov:36,nearClip:.02,farClip:150,clearColor:[.055,.082,.122,1]},
    ['MainCamera','ct-lab-camera'],[0,1.25,-3.6],[-5,180,0]);
  stageNode('Light','light',{type:'directional',enabled:true,intensity:1.15,castShadows:true,
    shadowDistance:12,shadowResolution:1024,color:[1,.95,.9]},['ct-lab-key'],[0,4,0],[45,30,0]);
  if(!tagged('ct-lab-rim'))create('轮廓光',root,{light:{...defaults('light'),type:'directional',enabled:true,intensity:.65,
    castShadows:false,color:[.69,.83,1]}},['ct-lab-rim'],[0,3,0],[35,-140,0]);
  let instance,verify;
  if(role){
    report('放入 '+role.name+'…');
    if(role.template){
      const asset=assets.get(role.template);
      if(!asset||asset.get('type')!=='template')throw Error('所选模板已变更，请重试');
      const matches=entities.list().filter(e=>Number(e.get('template_id'))===role.template);
      const fromScene=role.model && String(scene.id)!==String(initial.sceneId);
      const selected=role.model&&!fromScene&&matches.find(e=>idOf(e)===role.id);
      if(!selected&&matches.length>1)throw Error('TestScene 有多个同模板实例，无法确定动作同步目标');
      if(role.model&&!fromScene&&!selected)throw Error('所选实例已变化，请重新选择');
      instance=selected||matches[0];
      if(instance && fromScene){
        validateMotion(assets,role.model);
        verify=syncActions(entities,instance,host,role,target);
      }
      if(instance&&!fromScene){
        const models=entities.list().filter(e=>e.get('parent')===idOf(instance)&&roleModel(e.get('components')));
        if(models.length!==1)throw Error('测试角色的 Model 引用缺失或不唯一，请检查层级');
        validateMotion(assets,models[0].get('components'));
      }
      if(!instance){
        target();
        // The pipeline runs on the server. Wait for the new parent to exist there.
        await saved();
        if(entities.get(idOf(host))!==host||entities.list().some(e=>Number(e.get('template_id'))===role.template))
          throw Error('测试实例或 TinyAppRoot 已变化，请重新核对');
        if(role.model)validateMotion(assets,role.model);
        try{
          [instance]=await assets.instantiateTemplates([asset],host,{history:true,select:false});
        }catch(error){
          throw Error(error?.message || '模板实例创建失败，请检查连接或将模板直接拖入 TinyAppRoot');
        }
        target();
        if(!instance || Number(instance.get('template_id'))!==role.template||instance.get('parent')!==idOf(host)||
           entities.get(idOf(instance))!==instance)throw Error('模板实例创建失败');
        // Preserve the selected scene instance's per-character overrides.
        if(role.model)verify=syncActions(entities,instance,host,role,target,true);
      }
    }else{
      instance=String(scene.id)===String(initial.sceneId)?entities.get(role.id):tagged(roleTag+role.id);
      if(!instance)instance=entities.create({...copyRole(pc,role),parent:host},{history:true,select:false});
    }
    target();
    rig.set('components.script.scripts.ctHumanTest.attributes.preferred',idOf(instance),{history:true});
  }
  target();
  await saved();
  verify?.();
  if(entities.get(idOf(rig))!==rig||entities.get(idOf(host))!==host||
     (instance&&(entities.get(idOf(instance))!==instance||
       rig.get('components.script.scripts.ctHumanTest.attributes.preferred')!==idOf(instance))))
    throw Error('测试角色或首选角色引用回读失败，请核对场景');
  g.selection.set([instance||host],{history:false});
  const hasRole=!!instance||entities.list().some(e=>roleModel(e.get('components')));
  return {id:scene.id,name:role?.name,instance:instance&&idOf(instance),hasRole};
}
