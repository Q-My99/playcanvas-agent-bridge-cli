import source from '../runtime/ctHumanTest.js' with {type:'text'};
import markup from './lab.html' with {type:'text'};
import styles from './lab.css' with {type:'text'};
import narration from './narration.base64' with {type:'text'};
import face from '../runtime/face-tuning.js' with {type:'text'};
import fields from './face-fields.json';

const sceneName='TestScene',marker='custom-tools-human-test',roleTag='custom-tools-role-';
export const labSource=source.replace("'__LAB_MARKUP__'",()=>JSON.stringify('<style>'+styles+'\n</style>'+markup))
  .replace("'__LAB_FACE__'",()=>face.replace("'__FACE_FIELDS__'",()=>JSON.stringify(fields)))
  .replace("'__LAB_SAMPLE__'",()=>JSON.stringify(narration.trim()));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const roleModel=c=>!!(c?.anim && (c.model || c.render) && c.script?.scripts?.sdsAssistant);
const idOf=e=>e.get('resource_id');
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
    if(!Object.values(item.get('data.entities')||{}).some(e=>roleModel(e.components)))
      throw Error('请选择含 sdsAssistant 和 Anim 的数字人 Template');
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
  const model=list.find(e=>(e===root||e.get('parent')===idOf(root))&&roleModel(e.get('components')));
  if(!model)throw Error('未找到数字人的 Model 和 Anim，请选中标准模板或 Model 节点');
  const template=Number(root.get('template_id'));
  const snapshot=e=>({name:e.get('name'),resource_id:idOf(e),enabled:e.get('enabled')!==false,
    position:e.get('position'),rotation:e.get('rotation'),scale:e.get('scale'),tags:e.get('tags')||[],
    components:e.get('components')||{},children:(e.get('children')||[]).map(id=>snapshot(g.entities.get(id)))});
  return {template:template||null,name:root.get('name'),id:idOf(root),modelId:idOf(model),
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

// Capture selection before scene:load clears the selection and entity observers.
export async function buildTestScene(editor,pc,api,report,alive) {
  const g=editor.api.globals,initial=api.destination(),{assets,entities}=g;
  if(!initial)throw Error('等待当前场景加载后重试');
  const role=selectionForLab(g);
  const guard=(sceneId=initial.sceneId)=>{
    const d=api.destination();
    if(!alive()||!d||d.projectId!==initial.projectId||d.branchId!==initial.branchId||String(d.sceneId)!==String(sceneId))
      throw Error('工程、场景或分支已变化，停止构建');
    if(!editor.call('permissions:write'))throw Error('需要当前工程的编辑权限');
    return d;
  };
  guard();
  report('核对数字人和场景…');
  const matching=async()=> (await rpc(editor,'scenes:list')).filter(s=>s.name===sceneName);
  const scenes=await matching();
  if(scenes.length>1)throw Error('存在多个 TestScene，请先整理同名场景');
  let scene=scenes[0];
  if(scene){
    const data=await rpc(editor,'scenes:get',String(scene.id));
    const members=Object.values(data?.entities||{});
    const blank=members.length>0 && members.length<=3 && members.every(e=>!e.parent ? !Object.keys(e.components||{}).length :
      (!e.template_id && !e.children?.length && Object.keys(e.components||{}).length===1 &&
        ((e.name==='Camera' && e.components.camera)||(e.name==='Light' && e.components.light))));
    if(!members.some(e=>e.tags?.includes(marker) && e.components?.script?.scripts?.ctHumanTest) && !blank)
      throw Error('已有非工具创建的 TestScene，请先将原场景改名，以保留其内容');
  }
  guard();
  if(role && !editor.call('assets:scripts:assetByScript','sdsAssistant'))
    throw Error('请先在「工程依赖」中检查 Tiny Runtime');
  report('准备 Launch 测试脚本…');
  await api.dependencies.ensureLab({context:initial.key,cancelled:()=>!alive()},labSource);
  guard();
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
    guard();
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
  const target=()=>guard(scene.id);
  async function saved() {
    target();
    const current=g.realtime.scenes.current;
    if(typeof current.whenNothingPending==='function')await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('等待 TestScene 保存超时，请检查连接再重试')),16000);
      current.whenNothingPending(()=>{clearTimeout(timer);resolve();});
    });
    target();
  }
  const root=target().root;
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
  let instance;
  if(role){
    report('放入 '+role.name+'…');
    if(role.template){
      const asset=assets.get(role.template);
      if(!asset||asset.get('type')!=='template')throw Error('所选模板已变更，请重试');
      instance=entities.list().find(e=>Number(e.get('template_id'))===role.template);
      if(!instance){
        target();
        // The pipeline runs on the server. Wait for the new parent to exist there.
        await saved();
        try{
          [instance]=await assets.instantiateTemplates([asset],host,{history:true,select:false});
        }catch(error){
          throw Error(error?.message || '模板实例创建失败，请检查连接或将模板直接拖入 TinyAppRoot');
        }
        target();
        if(!instance || Number(instance.get('template_id'))!==role.template)throw Error('模板实例创建失败');
        // Preserve the selected scene instance's per-character overrides.
        if(role.model){
          const child=entities.list().find(e=>e.get('parent')===idOf(instance)&&roleModel(e.get('components')));
          if(child){
            const ids=new Map([[role.id,idOf(instance)],[role.modelId,idOf(child)]]);
            for(const key of ['model','render','script','anim','sound'])if(role.model[key])
              child.set('components.'+key,remap(role.model[key],ids),{history:true});
          }
        }
      }
    }else{
      instance=entities.get(role.id)||tagged(roleTag+role.id);
      if(!instance)instance=entities.create({...copyRole(pc,role),parent:host},{history:true,select:false});
    }
    target();
    rig.set('components.script.scripts.ctHumanTest.attributes.preferred',idOf(instance),{history:true});
  }
  target();
  await saved();
  g.selection.set([instance||host],{history:false});
  const hasRole=!!instance||entities.list().some(e=>roleModel(e.get('components')));
  return {id:scene.id,name:role?.name,instance:instance&&idOf(instance),hasRole};
}
