import {test,expect} from 'bun:test';
import {buildTestScene,selectionForLab,labSource} from '../../plugins/custom-tools/src/test-scene.js';
import {inspectJs} from '../../plugins/custom-tools/src/script-index.js';

function fixture(){
  let sequence=0,context=1,saved=false,writable=true;
  const guid=()=>String(++sequence);
  const pc={guid:{create:guid}};
  const scenes=[{id:1,name:'Business',uniqueId:'one'}],assets=new Map(),nodes=new Map(),log=[];
  const observer=data=>({data,get:key=>key.split('.').reduce((v,k)=>v?.[k],data),set:(key,value)=>{
    const keys=key.split('.'),field=keys.pop();
    keys.reduce((v,k)=>v[k],data)[field]=value;
  }});
  const role=id=>({name:'Model',resource_id:id,components:{anim:{stateGraphAsset:4,animationAssets:{'Base:idle_1':{asset:21}}},model:{asset:6},script:{
    order:['sdsAssistant','sdsLipSync'],scripts:{sdsAssistant:{},sdsLipSync:{attributes:{fallbackAudioPlayerEntity:id}}}
  }}});
  assets.set(8,observer({type:'template',id:8,name:'Role',data:{entities:{m:role('m')}}}));
  for(const [id,name] of [[4,'idle_1'],[5,'huishou']]){
    assets.set(id,observer({type:'animstategraph',id,data:{states:{0:{name:'START'},1:{name}},
      layers:{0:{name:'Base',states:[0,1]}}}}));
  }
  assets.set(6,observer({type:'model',id:6}));
  assets.set(21,observer({type:'animation',id:21}));
  const selection={items:[],set(items){this.items=items;}};
  const entities={
    get:id=>nodes.get(id),list:()=>[...nodes.values()],
    create(data){
      if(context===1)throw Error('attempted to modify business scene');
      const id=data.resource_id||guid(),parent=data.parent?.get('resource_id');
      const entry=observer({...data,parent,children:[],resource_id:id});nodes.set(id,entry);saved=false;
      if(parent)nodes.get(parent).data.children.push(id);
      for(const child of data.children||[])this.create({...child,parent:entry});
      return entry;
    }
  };
  function open(scene){
    context=scene.id;nodes.clear();
    entities.root=entities.create({name:'Root',tags:[]});
    entities.create({name:'Camera',components:{camera:{}},parent:entities.root});
    entities.create({name:'Light',components:{light:{}},parent:entities.root});
    selection.set([]);current.uniqueId=scene.uniqueId;
  }
  const current={uniqueId:'one',whenNothingPending(done){saved=true;done();}};
  const g={entities,selection,realtime:{scenes:{current}},schema:{components:{getDefaultData:()=>({})}},assets:{
    get:id=>assets.get(id),instantiateTemplates:async([template],host)=>{
      expect(saved).toBe(true);
      log.push('instantiate');
      const model=role(guid());
      return [entities.create({name:'Role',parent:host,template_id:template.get('id'),
        template_ent_ids:{[model.resource_id]:'m'},children:[model]})];
    }
  }};
  const editor={api:{globals:g},call:(name,...a)=>{
    if(name==='permissions:write')return writable;
    if(name==='assets:scripts:assetByScript')return true;
    if(name==='scenes:list')return a[0](scenes);
    if(name==='scenes:get')return a[1](null,{entities:Object.fromEntries([...nodes.entries()].map(([k,v])=>[k,v.data]))});
    if(name==='scenes:new'){
      const scene={id:2,name:a[0],uniqueId:'two'};scenes.push(scene);log.push('create');return a[1](scene);
    }
    if(name==='scene:load')return open(scenes.find(s=>s.uniqueId===a[0]));
  }};
  const api={destination:()=>({projectId:11,branchId:'main',sceneId:context,key:String(context),root:entities.root}),
    dependencies:{ensureLab:async()=>{log.push('script');return 88;}}};
  return {selection,assets,g,entities,scenes,log,role,observer,nodes,open,api,editor,pc,
    readOnly:()=>writable=false,build:()=>buildTestScene(editor,pc,api,()=>{},()=>true)};
}

test('Launch 脚本包含测试 UI 与离线样音，无需插件或外部地址',()=>{
  expect(inspectJs(labSource).calls.map(x=>x.name)).toEqual(['ctHumanTest']);
  expect(labSource).not.toContain('__LAB_');
  expect(labSource).toContain('数字人测试台');
  expect(labSource).toContain('ct-lab-camera');
  expect(labSource).toContain('custom-tools-human-test');
  expect(labSource).toContain('audio/mpeg');
  expect(labSource.length).toBeGreaterThan(60000);
});
function boot(rigEnabled=true){
  function Lab(){}
  Lab.attributes={add(){}};
  const rig={script:{has:k=>k==='ctHumanTest',ctHumanTest:{enabled:rigEnabled}}};
  const host={parent:{}},scripts=[];
  let start;
  const app={once:(event,fn)=>{if(event==='start')start=fn;},root:{
    findByTag:()=>[rig],findByName:()=>host,findComponents:()=>scripts
  }};
  const pc={createScript:()=>Lab,AppBase:{getApplication:()=>app}};
  new Function('pc','document',labSource)(pc,{});
  function actor(asset,ready=false,enabled=true){
    const script={enabled,has:k=>k==='sdsAssistant',sdsAssistant:{}};
    const model={name:'Model',script,parent:host,anim:{},model:{asset,model:ready?{morphInstances:[]}:null}};
    script.entity=model;scripts.push(script);
    return model;
  }
  const lab=Object.assign(new Lab(),{enabled:true,ready:false,waiting:0,elapsed:0,timer:0,frames:0,
    role:{name:'Guide'},ui:{notice:{}},note(text){this.ui.notice.textContent=text;}});
  return {actor,lab,start};
}
test('讲解循环测试只发送一次助手指令，按实际动作记录切换，不模拟推进',()=>{
  const {lab}=boot(),requests=[];
  Object.assign(lab,{states:['explain'],assistant:{playAnim:name=>requests.push(name)},
    layer:{},cancel(){this.trace=null;},stop(){this.cancel();this.layer.activeState='idle';}});
  Object.assign(lab.ui,{loopTest:{},loopCount:{},loopTrace:{}});
  lab.testExplainLoop();
  for(const name of ['explain','explain','explain3','explain2','explain','explain2']){
    lab.layer.activeState=name;lab.traceState();
  }
  expect(lab.ui.loopTrace.textContent).toBe('explain3 → explain2 → explain → explain2');
  expect(lab.ui.loopCount.textContent).toBe('切换 4 次');
  lab.testExplainLoop();expect(lab.layer.activeState).toBe('idle');
  expect(requests).toEqual(['explain']);
});
test('启动前只暂停未取得模型的数字人，空表情数组有效，模型迟到后只恢复一次',()=>{
  const {actor,lab,start}=boot(),late=actor(42),ready=actor(43,true),disabled=actor(44,false,false);
  start();expect(ready.script.enabled).toBe(true);expect(late.script.enabled).toBe(false);
  lab.model=late;lab.actors=[late,ready,disabled];lab.tick(11);
  expect(lab.ui.notice.textContent).toContain('#42');
  expect(lab.ui.notice.textContent).toContain('可切换');
  late.model.model={morphInstances:[]};lab.tick(.1);
  expect(late.script.enabled).toBe(true);
  late.script.enabled=false;lab.tick(.1);expect(late.script.enabled).toBe(false);
  disabled.model.model={morphInstances:[]};lab.model=disabled;lab.tick(.1);
  expect(disabled.script.enabled).toBe(false);
});
test('禁用测试台时不介入其他角色启动',()=>{
  const {actor,start}=boot(false),late=actor(42);
  start();expect(late.script.enabled).toBe(true);
});
test('未挂 Anim 和只用 Render 的助手不等待 Model 组件',()=>{
  const {actor,start}=boot(),other=actor(41),render=actor(42);
  delete other.anim;
  delete render.model;
  render.render={meshInstances:[]};
  start();
  expect(other.script.enabled).toBe(true);
  expect(render.script.enabled).toBe(true);
});
test('未选角色时建空场景，复用默认灯光和相机；重复构建不增加节点',async()=>{
  const f=fixture();
  expect(await f.build()).toMatchObject({id:2,hasRole:false});
  expect(f.scenes.map(s=>s.name)).toEqual(['Business','TestScene']);
  const first=f.nodes.size;await f.build();expect(f.nodes.size).toBe(first);
  expect(f.entities.list().filter(e=>e.get('components.camera'))).toHaveLength(1);
  expect(f.entities.list().filter(e=>e.get('components.light'))).toHaveLength(2);
  expect(f.entities.list().find(e=>e.get('name')==='TinyAppRoot').get('position')).toEqual([0,0,0]);
});
test('选中模板时等待父节点保存，置于 TinyAppRoot，重复构建复用',async()=>{
  const f=fixture();f.selection.set([f.assets.get(8)]);
  const result=await f.build(),actor=f.entities.get(result.instance);
  expect(result.hasRole).toBe(true);
  expect(f.entities.get(actor.get('parent')).get('name')).toBe('TinyAppRoot');
  expect((await f.build()).instance).toBe(result.instance);
  expect(f.log.filter(s=>s==='instantiate')).toHaveLength(1);
  f.selection.set([]);
  expect((await f.build()).hasRole).toBe(true);
});
test('选中实例子节点时只复制角色设置并重映射自身引用',async()=>{
  const f=fixture();
  const child=f.observer({...f.role('source-model'),parent:'role'});
  const source=f.observer({name:'Role',resource_id:'role',template_id:8,template_ent_ids:{'source-model':'m'},children:['source-model']});
  f.nodes.set('source-model',child);f.nodes.set('role',source);f.selection.set([child]);
  expect(selectionForLab(f.g).template).toBe(8);
  await f.build();
  const model=f.entities.list().find(e=>e.get('name')==='Model');
  const key='components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity';
  expect(model.get(key)).toBe(model.get('resource_id'));
  expect(child.get(key)).toBe('source-model');
});
async function existingRole(){
  const f=fixture();
  f.selection.set([f.assets.get(8)]);
  const {instance}=await f.build();
  const root=f.entities.get(instance),child=f.entities.get(root.get('children')[0]);
  const setActions=(model,id,action)=>{
    model.set('components.anim',{stateGraphAsset:id,animationAssets:{['Base:'+action]:{asset:21}},speed:id});
    model.get('components.script.order').push('ctAnimVariants');
    model.set('components.script.scripts.ctAnimVariants',{enabled:true,attributes:{
      targetWait:action,targetStop:action,customEnabled:true,customEvent:'guide:greet',customTarget:action
    }});
  };
  setActions(child,4,'idle_1');
  child.set('components.script.scripts.sdsLipSync.attributes.gain',.75);
  child.set('components.sound',{enabled:true,volume:.7});
  root.set('template_ent_ids',{[child.get('resource_id')]:'m'});
  const src=f.observer({...f.role('source-model'),parent:'source-root'});
  const sourceRoot=f.observer({name:'Source',resource_id:'source-root',template_id:8,
    template_ent_ids:{'source-model':'m'},children:['source-model']});
  setActions(src,5,'huishou');
  const rebuild=async()=>{
    // Keep the saved TestScene snapshot separate from the source observers.
    let inLab=false;
    const sourceEntities={root:f.observer({resource_id:'other'}),list:()=>[src,sourceRoot],
      get:id=>id==='source-root'?sourceRoot:src};
    const globals={...f.g,get entities(){return inLab?f.entities:sourceEntities;},
      selection:{items:[src],set(){}}};
    const editor={api:{globals},call(name,...args){
      if(name==='scene:load'){inLab=true;Object.assign(sourceEntities,f.entities);return;}
      return f.editor.call(name,...args);
    }};
    const api={...f.api,destination:()=>inLab?f.api.destination():{...f.api.destination(),sceneId:1,key:'1'}};
    return buildTestScene(editor,f.pc,api,()=>{},()=>true);
  };
  return {...f,root,child,src,sourceRoot,rebuild};
}
test('跨场景选择 Model 只刷新旧测试实例的动作绑定、状态机及事件配置',async()=>{
  const f=await existingRole(),before=structuredClone(f.child.data),original=structuredClone(f.src.data);
  await f.rebuild();
  const expected=before.components;
  expected.anim.stateGraphAsset=5;
  expected.anim.animationAssets=original.components.anim.animationAssets;
  expected.script.scripts.ctAnimVariants=original.components.script.scripts.ctAnimVariants;
  expect(f.child.data).toEqual(before);
  expect(f.src.data).toEqual(original);
  expect(f.log.filter(x=>x==='instantiate')).toHaveLength(1);
  expect(f.assets.get(8).get('data.entities.m.components.anim.stateGraphAsset')).toBe(4);
});
test('重选模板资源或在 TestScene 内构建不覆盖已调试动作',async()=>{
  const f=await existingRole(),before=structuredClone(f.child.data);
  const set=f.child.set;
  f.child.set=()=>{throw Error('不应写入测试角色');};
  for(const item of [f.assets.get(8),f.child]){
    f.selection.set([item]);await f.build();
  }
  f.child.set=set;
  expect(f.child.data).toEqual(before);
});
test('同模板多实例、Model 不唯一、模型不匹配或脚本缺失时停止动作同步',async()=>{
  for(const alter of [
    f=>f.entities.create({name:'Other',template_id:8,parent:f.entities.root}),
    f=>f.entities.create({...f.role('extra'),parent:f.root}),
    f=>f.child.set('components.model.asset',9),
    f=>f.root.set('template_ent_ids',{[f.child.get('resource_id')]:'different'}),
    f=>f.child.set('components.script.scripts.ctAnimVariants',null),
    f=>f.src.set('components.anim.animationAssets',{})
  ]){
    const f=await existingRole();
    alter(f);
    const before=structuredClone(f.child.data);
    await expect(f.rebuild()).rejects.toThrow('同步');
    expect(f.child.data).toEqual(before);
  }
});
test('编辑器拒绝写入时恢复已修改的测试场景动作配置',async()=>{
  const f=await existingRole(),before=structuredClone(f.child.data),set=f.child.set;
  f.child.set=(key,value)=>{if(!key.endsWith('.ctAnimVariants'))set(key,value);};
  await expect(f.rebuild()).rejects.toThrow('回读失败');
  expect(f.child.data).toEqual(before);
});

test('模板选择有多个 Model 或多个同模板测试实例时不猜测目标，明确选中实例时可复用',async()=>{
  const f=fixture(),tpl=f.assets.get(8);
  tpl.set('data.entities.another',f.role('another'));
  f.selection.set([tpl]);await expect(f.build()).rejects.toThrow('唯一');
  expect(f.log).toEqual([]);
  const lab=await existingRole();
  lab.entities.create({name:'Role2',template_id:8,parent:lab.entities.root});
  lab.selection.set([lab.assets.get(8)]);await expect(lab.build()).rejects.toThrow('多个同模板');
  lab.selection.set([lab.child]);expect((await lab.build()).instance).toBe(lab.root.get('resource_id'));
});

test('复制时重映射模板内部其他节点引用，不把源场景的骨骼或脚本 GUID 带入测试实例',async()=>{
  const f=fixture(),model=f.role('source-model');
  model.components.anim.rootBone='source-skeleton';
  model.components.script.scripts.sdsAssistant.attributes={pointer:'source-skeleton'};
  const child=f.observer({...model,parent:'source'});
  const source=f.observer({name:'R',resource_id:'source',template_id:8,children:['source-model','source-skeleton'],
    template_ent_ids:{'source-model':'m','source-skeleton':'skeleton'}});
  f.nodes.set('source-model',child);f.nodes.set('source',source);f.selection.set([child]);
  const create=f.g.assets.instantiateTemplates;
  f.g.assets.instantiateTemplates=async(...args)=>{
    const [instance]=await create(...args);
    f.entities.create({name:'Skeleton',resource_id:'lab-skeleton',parent:instance});
    instance.set('template_ent_ids.lab-skeleton','skeleton');
    return [instance];
  };
  await f.build();
  const actor=f.entities.list().find(e=>e.get('name')==='Model');
  expect(actor.get('components.anim.rootBone')).toBe('lab-skeleton');
  expect(actor.get('components.script.scripts.sdsAssistant.attributes.pointer')).toBe('lab-skeleton');
});

test('重建前拒绝已删除动画、错误状态图、过期绑定和重复 Model 映射',async()=>{
  for(const alter of [
    f=>f.assets.delete(21),
    f=>f.src.set('components.anim.stateGraphAsset',21),
    f=>f.src.set('components.anim.animationAssets',{'Base:old':{asset:21}}),
    f=>f.sourceRoot.set('template_ent_ids.duplicate','m'),
    f=>f.root.set('template_ent_ids.duplicate','m')
  ]){
    const f=await existingRole();alter(f);
    const before=structuredClone(f.child.data);
    await expect(f.rebuild()).rejects.toThrow('同步');
    expect(f.child.data).toEqual(before);
  }
});

function mouth(model,name,scale){
  const scripts=model.get('components.script');
  scripts.order=scripts.order.filter(k=>k!=='sdsLipSync').concat('ctMouthDriver');
  delete scripts.scripts.sdsLipSync;
  scripts.scripts.ctMouthDriver={enabled:true,attributes:{
    mouthDriveMode:'hybrid',profileV1:JSON.stringify({version:1,hz:20,mouthScale:scale,release:scale/10,compensate:true,
      states:[{name,loop:true,mode:'hybrid',curve:0}],curves:[{bytes:name==='huishou'?'AQI=':'AQA=',duration:1}]})}};
}
test('重建同步口型动作和曲线，保留测试实例口型倍率与收嘴时间',async()=>{
  const f=await existingRole();
  mouth(f.src,'huishou',1);mouth(f.child,'idle_1',2);
  await f.rebuild();
  const profile=JSON.parse(f.child.get('components.script.scripts.ctMouthDriver.attributes.profileV1'));
  expect(profile.states[0].name).toBe('huishou');
  expect(profile.curves[0].bytes).toBe('AQI=');
  expect([profile.mouthScale,profile.release]).toEqual([2,.2]);
});
test('口型驱动不一致或动作曲线失效时不写入错误的测试动画',async()=>{
  for(const old of [false,true]){
    const f=await existingRole();
    mouth(f.src,old?'obsolete':'huishou',1);
    if(old)mouth(f.child,'idle_1',2);
    const before=structuredClone(f.child.data);
    await expect(f.rebuild()).rejects.toThrow('口型');
    expect(f.child.data).toEqual(before);
  }
});
test('失败回滚仅还原自己写入的字段，保留期间的协作修改',async()=>{
  const f=await existingRole(),put=f.child.set;
  f.child.set=(key,value)=>{
    if(key.endsWith('.ctAnimVariants')){
      put('components.anim.stateGraphAsset',123);
      throw Error('拒绝写入');
    }
    put(key,value);
  };
  await expect(f.rebuild()).rejects.toThrow('拒绝写入');
  expect(f.child.get('components.anim.stateGraphAsset')).toBe(123);
  expect(f.child.get('components.anim.animationAssets')).toEqual({'Base:idle_1':{asset:21}});
});
test('脚本准备阶段源动作已被修改或保存期间测试实例变化时不报告同步成功',async()=>{
  for(const source of [true,false]){
    const f=await existingRole();
    if(source)f.api.dependencies.ensureLab=async()=>{f.src.set('components.anim.stateGraphAsset',123);};
    else f.g.realtime.scenes.current.whenNothingPending=done=>{f.child.set('components.anim.stateGraphAsset',123);done();};
    await expect(f.rebuild()).rejects.toThrow(/变化|回读/);
    expect(f.child.get('components.anim.stateGraphAsset')).toBe(source?4:123);
  }
});
test('模板过期、模型丢失、外部口型实体无法映射时拒绝跨场景复制',async()=>{
  for(const kind of ['template','model','reference']){
    const f=fixture(),asset=f.assets.get(8);
    if(kind==='template'){
      f.selection.set([asset]);f.api.dependencies.ensureLab=async()=>asset.set('data.entities.m.name','new');
    }else if(kind==='model'){
      f.assets.delete(6);f.selection.set([asset]);
    }else{
      const child=f.observer({...f.role('source-model'),parent:'role'});
      const owner=f.observer({name:'Role',resource_id:'role',template_id:8,template_ent_ids:{'source-model':'m'}});
      child.set('components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity','another-scene-node');
      f.nodes.set('source-model',child);f.nodes.set('role',owner);f.selection.set([child]);
    }
    await expect(f.build()).rejects.toThrow(/变化|引用/);
    expect(f.log).not.toContain('instantiate');
  }
});
test('复用测试角色前核对有效的实际播放目标与测试动画引用',async()=>{
  for(const alter of [
    f=>f.child.set('components.anim.animationAssets.Base:idle_1.asset',99),
    f=>f.child.set('components.script.scripts.ctAnimVariants.attributes.targetWait','deletedAction'),
    f=>f.child.set('components.model.asset',null)
  ]){
    const f=await existingRole();alter(f);f.selection.set([f.assets.get(8)]);
    await expect(f.build()).rejects.toThrow(/失效|引用|缺失/);
  }
});
test('重建时同步有效骨骼与脚本自身引用，不保留测试实例的失效 GUID',async()=>{
  const f=await existingRole();
  f.src.set('components.anim.rootBone','source-root');
  f.child.set('components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity','obsolete');
  await f.rebuild();
  expect(f.child.get('components.anim.rootBone')).toBe(f.root.get('resource_id'));
  expect(f.child.get('components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity')).toBe(f.child.get('resource_id'));
});
test('等待保存时出现同模板协作实例，不再重复创建；首选角色写入失败需明确提示',async()=>{
  const f=fixture();f.selection.set([f.assets.get(8)]);
  f.g.realtime.scenes.current.whenNothingPending=done=>{
    f.entities.create({name:'Other',template_id:8,parent:f.entities.root});done();
  };
  await expect(f.build()).rejects.toThrow('已变化');expect(f.log).not.toContain('instantiate');
  const lab=await existingRole();
  const rig=lab.entities.list().find(e=>e.get('tags')?.includes('custom-tools-human-test'));
  rig.set('components.script.scripts.ctHumanTest.attributes.preferred',null);
  rig.set=()=>{};
  lab.selection.set([lab.child]);await expect(lab.build()).rejects.toThrow('首选角色');
});
test('拒绝无权限、同名歧义和已有业务场景，不生成资源',async()=>{
  const f=fixture();f.readOnly();await expect(f.build()).rejects.toThrow('编辑权限');expect(f.log).toEqual([]);
  const g=fixture();
  g.scenes.push({name:'TestScene',id:2,uniqueId:'two'});
  g.nodes.set('custom',g.observer({name:'业务角色',parent:'r'}));
  await expect(g.build()).rejects.toThrow('非工具');expect(g.log).toEqual([]);
  g.scenes.push({name:'TestScene',id:3});await expect(g.build()).rejects.toThrow('多个');expect(g.log).toEqual([]);
});

test('重新构建保留已有音频列表',async()=>{
  const f=fixture();
  await f.build();
  const rig=f.entities.list().find(e=>e.get('tags')?.includes('custom-tools-human-test'));
  const path='components.script.scripts.ctHumanTest.attributes.audioSources';
  expect(rig.get(path)).toEqual([{name:'',url:'',asset:null}]);
  const saved=[{name:'开场',url:'https://example.org/welcome.mp3',asset:null},{asset:123}];
  rig.set(path,saved);
  await f.build();
  expect(rig.get(path)).toEqual(saved);
});
test('重建前识别重复测试台和重复 TinyAppRoot，不改现有测试角色',async()=>{
  for(const extra of [{tags:['custom-tools-human-test']},{name:'TinyAppRoot'}]){
    const f=fixture();
    await f.build();f.entities.create({...extra,parent:f.entities.root});
    const n=f.nodes.size,writes=f.log.length;
    await expect(f.build()).rejects.toThrow('多个测试台');
    expect(f.nodes.size).toBe(n);
    expect(f.log.length).toBe(writes);
  }
});

test('讲解列表按顺序显示直链和工程音频，本地关联可还原且不改配置',()=>{
  const script=function(){};
  script.attributes={add(){}};
  const pc={createScript:()=>script};
  const Option=class{constructor(text){this.text=text;}};
  new Function('pc','document','location','Option',labSource)(pc,{},new URL('https://example.org/'),Option);
  const lab=new script();
  const voice={options:[],replaceChildren(){this.options=[];},add(option){this.options.push(option);}};
  const ui=lab.ui={voice,voiceInfo:{},file:{},linkFile:{},chooseFile:{},linkVoice:{},removeVoice:{}};
  const sources=lab.audioSources=[{}, {url:'file:///demo.wav'}, {name:'展厅',url:'https://example.org/a?key=1'},
    {asset:{name:'原声',getFileUrl:()=>'/test.wav'}}];
  lab.setupVoices();
  expect(voice.selectedIndex).toBe(1);
  expect(lab.voices.map(v=>v.kind)).toEqual(['网址','网址','工程','内置']);
  expect(lab.voices[1].address).toBe(sources[2].url);
  expect(lab.voices[2].address).toBe('https://example.org/test.wav');
  ui.linkFile.files=[{name:'甲.mp3',size:50}];ui.linkFile.onchange();
  ui.file.files=[{name:'乙.wav',size:20},{name:'丙.wav',size:30}];ui.file.onchange();
  expect(voice.options).toHaveLength(6);
  expect(voice.selectedIndex).toBe(4);
  voice.selectedIndex=1;voice.onchange();
  expect(ui.voiceInfo.textContent).toContain('甲.mp3');
  ui.removeVoice.onclick();
  expect(ui.voiceInfo.textContent).toBe('example.org');
  expect(sources[2]).toEqual({name:'展厅',url:'https://example.org/a?key=1'});
});
