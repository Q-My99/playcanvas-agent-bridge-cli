import {coreScripts} from './script-fixture.js';
import source from '../../plugins/custom-tools/runtime/ctAnimVariants.js' with {type:'text'};
const controlAttrs=Object.fromEntries([...source.matchAll(/CtAnimVariants\.attributes\.add\('[^']+',(\{.*\})\);/g)].map(m=>{const a=JSON.parse(m[1]);return [a.name,a];}));
import {test,expect} from 'bun:test';
import {bridge} from '../../plugins/custom-tools/src/bridge.js';
import {chooseWorkflow} from '../../plugins/custom-tools/src/workflow.js';
import {check,components,mapping,defaults,graph} from '../../plugins/custom-tools/src/core.js';
import {suggest} from '../../plugins/custom-tools/src/conflicts.js';

function observer(data) {
  return {
    get:path=>path.split('.').reduce((v,k)=>v?.[k],data),
    unset(path) {
      const keys=path.split('.'),key=keys.pop();
      delete keys.reduce((v,k)=>v[k],data)[key];
    },
    set(path,value) {
      const keys=path.split('.'),key=keys.pop();
      keys.reduce((v,k)=>v[k],data)[key]=structuredClone(value);
    }
  };
}
function setup(){
  const db=new Map(),tree=new Map(),log=[];
  let next=100;
  const add=(id,type,name,path,data={})=>{
    const a=observer({id,type,name,path,data}); db.set(id,a);return a;
  };
  add(1,'folder','猫多哩',[]);add(2,'folder','Animation',[1]);
  add(3,'model','猫多哩',[1]);add(4,'animation','idle',[1,2]);
  const rows=mapping([{id:4,name:'idle'}]);
  const oldParts=components({modelId:3,params:defaults,lip:true,rows},5,'m',()=>({}));
  const graphAsset=add(5,'animstategraph','MaoDuoLi_AnimStateGraph',[1,2],graph(rows));
  add(50,'folder','template',[1]);
  const template=add(6,'template','MaoDuoLi',[1,50],{entities:{
    r:{resource_id:'r',name:'原角色',parent:null,children:['m'],components:{}},
    m:{resource_id:'m',name:'Model',parent:'r',children:[],rotation:[0,180,0],scale:[1,1,1],components:oldParts}
  }});
  function link(id,t) {
    const modelKey=Object.keys(t.get('data.entities')).find(k=>t.get('data.entities.'+k)?.components?.model);
    const child=id+'Model',parts=structuredClone(t.get('data.entities.'+modelKey)?.components||{});
    parts.anim={...parts.anim,masks:{0:{mask:{RootNode:true}}}};
    if (parts.script?.scripts.sdsLipSync) parts.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity=child;
    const root=observer({resource_id:id,name:'原角色',parent:'scene',template_id:t.get('id'),template_ent_ids:{[id]:'r',[child]:modelKey}});
    tree.set(id,root);tree.set(child,observer({resource_id:child,name:'Model',scale:[2,2,2],components:parts}));
    return root;
  }
  link('a',template);link('b',template);
  const assets={get:id=>db.get(id),list:()=>[...db.values()],
    createTemplate(){},createAnimStateGraph(){},
    async upload(o){
      log.push('upload '+o.type);
      return add(++next,o.type,o.name,[...o.folder.get('path'),o.folder.get('id')],structuredClone(o.data));
    },
    async instantiateTemplates([t],parent){expect(parent).toBe(entities.root);log.push('instantiate');return [link('new',t)];},
    async delete(items){log.push('delete');for(const a of items) db.delete(a.get('id'));}
  };
  const entities={root:observer({resource_id:'scene'}),list:()=>[...tree.values()],get:id=>tree.get(id)};
  const g={assets,entities,branchId:'main',selection:{set(){}},schema:{components:{getDefaultData:()=>({})}}};
  const other={entities:{}};
  const registered=observer({id:92,type:'script',data:{scripts:{...coreScripts(),ctAnimVariants:{attributes:controlAttrs}}}});
  const editor={api:{globals:g},call(k,...args){
    if(k==='permissions:write')return true;
    if(k==='assets:scripts:assetByScript')return registered.get('data.scripts.'+args[0])?registered:null;
    if(k==='scenes:list')args[0]([{id:10},{id:20,name:'其他场景'}]);
    if(k==='scenes:get')args[1](null,other);
    if(k==='assets:rename'){log.push('rename');args[0].set('name',args[1]);args[2]();}
  }};
  const runtime={assets:{get:()=>({type:'model',resource:{morphInstances:[{morph:{targets:[{name:'jawOpen'}]}}]}})}};
  const api=bridge(editor,{guid:{create:()=>crypto.randomUUID()}},runtime,{project:{id:145437},scene:{id:10}});
  const s={name:'MaoDuoLi',role:'新角色',context:api.context(),catalog:api.scan(1),reviewed:true,choices:{},rows,params:{...defaults,walkSpeed:6},
    lip:true,modelId:3,confirmed:true,select:true,shapes:{groups:[['jawOpen']],names:['jawOpen']}};
  s.rows.find(r=>r.key==='walk').loop=false;
  function choose(tAction,gAction=tAction) {
    for(const a of check(s).conflicts) {
      const action=a.type==='template'?tAction:gAction;
      s.choices[a.id]={action,name:suggest(s.catalog,a,action),stamp:api.stamp(a.id)};
    }
  }
  const run=()=>api.generate(s,()=>{},()=>true);
  return {s,add,choose,run,graphAsset,template,assets,db,log,tree,other,api,editor,runtime};
}
test('切换新模式需通过驱动和宿主检查，更新后仅保留一个口型写入者',async()=>{
  const f=setup();
  f.choose('overwrite');
  Object.assign(f.s,{mouthDriveMode:'hybrid',hz:20,mouthScale:1,release:.12,compensate:true});
  expect(f.api.driverStatus('ctMouthDriver').auto).toBe(true);
  const call=f.editor.call;
  f.editor.call=(k,...args)=>k==='assets:scripts:assetByScript' && args[0]==='ctMouthDriver'?
    {get:p=>p==='id'?100:{profileV1:{type:'string'},mouthDriveMode:{type:'string'}}}:call(k,...args);
  await expect(f.run()).rejects.toThrow('宿主');
  expect(f.log).toEqual([]);
  f.s.hostReady=true;
  f.runtime.assets.get=id=>id===3?
    {type:'model',resource:{meshInstances:[{node:{name:'tou'},morphInstance:{morph:{targets:[{name:'jawOpen'}]}}}]}}:
    {type:'animation',resource:{duration:1,curves:[]}};
  await f.run();
  const tpl=f.template.get('data.entities.m.components.script');
  expect(tpl.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctMouthDriver','ctAnimVariants']);
  expect(tpl.scripts.ctMouthDriver.attributes.mouthDriveMode).toBe('hybrid');
  for(const id of ['aModel','bModel']){
    expect(f.tree.get(id).get('components.script.scripts.sdsLipSync')).toBeUndefined();
    expect(f.tree.get(id).get('components.script.order')).toEqual(tpl.order);
  }
});
test('原位覆盖保留两个实例、ID、缩放、遮罩和自引用',async()=>{
  const f=setup();f.choose('overwrite');
  const result=await f.run();
  expect([result.id,result.stateId]).toEqual([6,5]);
  expect(f.log).toEqual([]);
  expect(f.template.get('data.entities.r.name')).toBe('新角色');
  expect(f.graphAsset.get('data.states.5.loop')).toBe(false);
  for(const id of ['aModel','bModel']){
    const e=f.tree.get(id);
    expect(e.get('components.anim.masks.0.mask.RootNode')).toBe(true);
    expect(e.get('components.script.scripts.sdsAssistant.attributes.walkSpeed')).toBe(6);
    expect(e.get('components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity')).toBe(id);
    expect(e.get('scale')).toEqual([2,2,2]);
  }
});
test('贴图脸另存保留原模板中材质覆盖、播放脚本和子节点，无嘴部驱动及分析槽',async()=>{
  const f=setup();
  f.template.set('data.entities.m.components.model.mapping',{0:91});
  f.template.set('data.entities.m.components.script.scripts.faceAtlas',{enabled:true,attributes:{fps:8,texture:93}});
  f.template.set('data.entities.m.components.script.order',['sdsAudioPlayer','sdsAssistant','sdsLipSync','faceAtlas']);
  f.template.set('data.entities.m.children',['face']);
  f.template.set('data.entities.face',{name:'Face',resource_id:'face',parent:'m',components:{}});
  const prior=structuredClone(f.template.get('data'));
  f.s.workflow='';f.s.name='CopyFace';f.s.shapes={names:[],groups:[]};
  f.runtime.assets.get=id=>id===3?{type:'model',resource:{meshInstances:[]}}:
   {type:'animation',resource:{duration:1,curves:[]}};
  f.s.evidence=await f.api.inspect(f.s);
  expect(f.s.evidence.templates[0].scripts).toEqual(['faceAtlas']);
  chooseWorkflow(f.s,'art');
  f.s.sourceId=6;f.s.sourceStamp=f.api.stamp(6);
  await expect(f.run()).rejects.toThrow('请确认');
  expect(f.log).toEqual([]);
  f.s.artChecked=true;
  const result=await f.run(),out=f.db.get(result.id).get('data.entities');
  expect(f.template.get('data')).toEqual(prior);
  expect(out.m.components.model.mapping).toEqual({0:91});
  expect(out.m.components.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctAnimVariants','faceAtlas']);
  expect(out.m.components.script.scripts.faceAtlas.attributes).toEqual({fps:8,texture:93});
  expect(out.m.components.sound).toBeUndefined();
  expect(out.face.name).toBe('Face');
  expect(out.m.components.anim.animationAssets['Base:idle'].asset).toBe(4);
});
test('覆盖时修正 Android 空间音效，关闭分析时清除自动附带的空音槽',async()=>{
  for(const realtime of [true,false]){
    const f=setup();
    f.s.mouthDriveMode='standard';f.s.realtime=realtime;
    f.template.set('data.entities.m.components.sound.positional',true);
    f.tree.get('aModel').set('components.sound.positional',true);
    f.choose('overwrite');await f.run();
    for(const c of [f.template.get('data.entities.m.components'),f.tree.get('aModel').get('components')]){
      expect(c.script.order[0]).toBe('sdsAudioPlayer');
      expect(c.script.scripts.sdsLipSync.attributes.useSimpleCycle).toBe(!realtime);
      if (realtime) expect(c.sound.positional).toBe(false);else expect(c.sound).toBeUndefined();
    }
  }
});
test('成对备份保留原配置，备份模板引用备份状态机',async()=>{
  const f=setup();f.add(13,'template','MaoDuoLiBackup1',[1,50]);f.s.catalog=f.api.scan(1);
  f.choose('backup');const r=await f.run();
  expect(r.backups.map(b=>b.name)).toEqual(['MaoDuoLi_AnimStateGraphBackup1','MaoDuoLiBackup2']);
  expect(f.db.get(102).get('data.entities.m.components.anim.stateGraphAsset')).toBe(101);
  expect(f.db.get(102).get('data.entities.r.name')).toBe('原角色');
  expect(f.db.get(101).get('data.states.5.loop')).toBe(true);
  expect(f.template.get('data.entities.m.components.anim.stateGraphAsset')).toBe(5);
});
test('改名后旧资源与旧实例保留，原名生成新的关联资源',async()=>{
  const f=setup();f.choose('rename');f.s.choices[6].name='Previous01';
  const r=await f.run();
  expect(f.template.get('name')).toBe('Previous01');
  expect(f.graphAsset.get('name')).toBe('MaoDuoLi_AnimStateGraphOld1');
  expect(f.tree.get('a').get('template_id')).toBe(6);
  expect(r.id).toBe(102);expect(f.db.get(102).get('name')).toBe('MaoDuoLi');
  expect(f.db.get(r.id).get('path')).toEqual([1,50]);
  expect(f.log.at(-1)).toBe('instantiate');
});
test('只有嵌套实例时不移动它们，另在当前场景 Root 直属创建',async()=>{
  const f=setup();
  for (const id of ['a','b']) f.tree.get(id).set('parent','container');
  f.choose('overwrite');
  const r=await f.run();
  expect(f.tree.get(r.rootId).get('parent')).toBe('scene');
  expect(f.tree.get('a').get('parent')).toBe('container');
  expect(f.log).toEqual(['instantiate']);
});
test('删除在新资源回读之后执行，两个实例都迁移到新 ID',async()=>{
  const f=setup();f.choose('remove');const r=await f.run();
  expect(f.log.at(-1)).toBe('delete');
  expect(f.db.has(5)).toBe(false);expect(f.db.has(6)).toBe(false);
  for(const id of ['a','b']){
    expect(f.tree.get(id).get('template_id')).toBe(r.id);
    expect(f.tree.get(id+'Model').get('components.anim.stateGraphAsset')).toBe(r.stateId);
  }
});
test('单独删除状态机并原位更新 Template',async()=>{
  const f=setup();f.choose('overwrite','remove');const r=await f.run();
  expect(r.id).toBe(6);expect(r.stateId).toBe(101);
  expect(f.template.get('data.entities.m.components.anim.stateGraphAsset')).toBe(101);
});
test('其他场景或模板引用旧 ID 时不允许删除',async()=>{
  for(const kind of ['scene','template']){
    const f=setup();f.choose('remove');
    if(kind==='scene')f.other.entities.a={template_id:6};
    else f.add(8,'template','Other',[1],{entities:{m:{components:{anim:{stateGraphAsset:5}}}}});
    await expect(f.run()).rejects.toThrow('引用');
    expect(f.log).toEqual([]);
  }
});
test('未确认、改名冲突、非法名称、已被替换的旧内容均禁止写入',async()=>{
  const f=setup();f.choose('rename');f.s.reviewed=false;
  await expect(f.run()).rejects.toThrow('确认');
  f.s.reviewed=true;
  f.s.choices[6].name='MaoDuoLi';await expect(f.run()).rejects.toThrow('占用');
  f.s.choices[6].name='猫多哩_2';await expect(f.run()).rejects.toThrow('只能');
  f.s.choices[6].name='Older';f.template.set('data.entities.r.name','其他人正在编辑');
  await expect(f.run()).rejects.toThrow('已变化');expect(f.log).toEqual([]);
});
test('失败时还原已修改的状态机和旧名称',async()=>{
  const f=setup();f.choose('rename','overwrite');f.assets.upload=async()=>{throw Error('上传失败');};
  await expect(f.run()).rejects.toThrow('上传失败');
  expect(f.template.get('name')).toBe('MaoDuoLi');
  expect(f.graphAsset.get('data.states.5.loop')).toBe(true);
});
test('更新已有模板与关联实例，保留变体脚本并切换事件覆盖，定向过渡回读一致',async()=>{
  const f=setup();
  f.add(41,'animation','idle_1',[1,2]);
  f.s.catalog=f.api.scan(1);f.s.rows=mapping(f.s.catalog.clips);
  f.s.pairs=[{from:'idle',to:'run',time:0.3}];
  f.s.repair=false;
  f.choose('overwrite');
  await f.run();
  const parts=()=>[f.template.get('data.entities.m.components'),...['a','b'].map(id=>f.tree.get(id+'Model').get('components'))];
  for(const c of parts()){
    expect(c.anim.animationAssets['Base:idle_1'].asset).toBe(41);
    expect(JSON.parse(c.script.scripts.ctAnimVariants.attributes.rulesV1).groups.idle).toEqual(['idle','idle_1']);
  }
  expect(Object.values(f.graphAsset.get('data.transitions')).filter(t=>t.time===0.3)).toHaveLength(2);
  f.s.variantMode='off';f.s.catalog=f.api.scan(1);f.choose('overwrite');await f.run();
  for(const c of parts()){
    expect(c.script.scripts.ctAnimVariants.attributes.overrideEnabled).toBe(false);
    expect(c.script.order.filter(n=>n==='ctAnimVariants')).toHaveLength(1);
  }
});
