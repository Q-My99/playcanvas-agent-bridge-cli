import {coreScripts} from './script-fixture.js';
import source from '../../plugins/custom-tools/runtime/ctAnimVariants.js' with {type:'text'};
const controlAttrs=Object.fromEntries([...source.matchAll(/CtAnimVariants\.attributes\.add\('[^']+',(\{.*\})\);/g)].map(m=>{const a=JSON.parse(m[1]);return [a.name,a];}));
import {test,expect} from 'bun:test';
import {bridge} from '../../plugins/custom-tools/src/bridge.js';
import {chooseWorkflow} from '../../plugins/custom-tools/src/workflow.js';
import {check,components,mapping,defaults,graph} from '../../plugins/custom-tools/src/core.js';
import {suggest} from '../../plugins/custom-tools/src/conflicts.js';
import {conflictView} from '../../plugins/custom-tools/src/conflict-view.js';

function observer(data) {
  return {
    get:path=>path.split('.').reduce((v,k)=>v?.[k],data),
    json:()=>structuredClone(data),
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
    const rootKey=Object.keys(t.get('data.entities')).find(k=>!t.get('data.entities.'+k)?.parent);
    const modelKey=Object.keys(t.get('data.entities')).find(k=>t.get('data.entities.'+k)?.components?.model);
    const child=id+'Model',parts=structuredClone(t.get('data.entities.'+modelKey)?.components||{});
    parts.anim={...parts.anim,masks:{0:{mask:{RootNode:true}}}};
    if (parts.script?.scripts.sdsLipSync) parts.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity=child;
    const root=observer({resource_id:id,name:'原角色',parent:'scene',children:[child],template_id:t.get('id'),template_ent_ids:{[id]:rootKey,[child]:modelKey}});
    tree.set(id,root);tree.set(child,observer({resource_id:child,parent:id,children:[],name:'Model',scale:[2,2,2],components:parts}));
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
  const entities={root:observer({resource_id:'scene'}),list:()=>[...tree.values()],get:id=>tree.get(id),
    async delete([entity]){log.push('delete instance');for(const key of [entity.get('resource_id'),...entity.get('children')])tree.delete(key);}};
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
test('旧模板状态机引用为数字字符串时也重定向到备份图，保留其他图',async()=>{
  const f=setup();
  f.template.set('data.entities.m.components.anim.stateGraphAsset','5');
  f.template.set('data.entities.accessory',{parent:'m',components:{anim:{stateGraphAsset:333}}});
  f.choose('backup');
  const result=await f.run(),[savedGraph,savedTemplate]=result.backups;
  expect(f.db.get(savedTemplate.id).get('data.entities.m.components.anim.stateGraphAsset')).toBe(savedGraph.id);
  expect(f.db.get(savedTemplate.id).get('data.entities.accessory.components.anim.stateGraphAsset')).toBe(333);
});
test('编辑器把缺失音频组件返回 null 时，正常移除且失败回滚恢复缺失字段',async()=>{
  for(const removeOldSound of [true,false]){
    const f=setup(),child=f.tree.get('aModel'),get=child.get;
    child.get=key=>key==='components.sound'?get(key)??null:get(key);
    if(removeOldSound){
      f.s.lip=false;
      f.choose('overwrite');
      await f.run();
    }else{
      child.unset('components.sound');
      f.choose('remove');
      const upload=f.assets.upload;
      f.assets.upload=async options=>{
        const a=await upload(options);
        f.other.entities.test={template_id:6};
        return a;
      };
      await expect(f.run()).rejects.toThrow('引用');
    }
    expect(Object.hasOwn(child.get('components'),'sound')).toBe(false);
  }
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

function pendingTemplate(action='overwrite') {
  const f=setup(),g=f.editor.api.globals;
  f.tree.clear();
  f.s.blend=.25;f.s.variantMode='on';f.s.navTargets={navigator_wait:'walk',navigator_stop:'run'};
  f.template.set('uniqueId',600);
  const doc={id:6,loaded:true,data:{data:structuredClone(f.template.get('data'))},
    whenNothingPending(fn){f.log.push('save');queueMicrotask(()=>{
      doc.data.data=structuredClone(f.template.get('data'));fn();
    });}};
  g.realtime={assets:{get:key=>key===600?doc:null}};
  const instantiate=f.assets.instantiateTemplates;
  f.assets.instantiateTemplates=async([t],parent)=>{
    const roots=await instantiate([t],parent);
    // Server instantiation sees only the last acknowledged version.
    f.tree.get('newModel').set('components.script.scripts.ctAnimVariants',
      doc.data.data.entities.m.components.script.scripts.ctAnimVariants);
    return roots;
  };
  f.choose(action);
  return {...f,doc};
}
test('覆盖或备份后新建实例前等待模板文档保存，导航和过渡均使用新版',async()=>{
  for(const action of ['overwrite','backup']){
    const f=pendingTemplate(action);
    const out=await f.run();
    expect(f.log.slice(-2)).toEqual(['save','instantiate']);
    expect(out.id).toBe(6);
    const actual=f.tree.get('newModel').get('components.script.scripts.ctAnimVariants.attributes');
    expect(actual).toEqual(f.template.get('data.entities.m.components.script.scripts.ctAnimVariants.attributes'));
    expect(actual.overrideEnabled).toBe(true);
    expect(actual.targetWait).toBe('walk');expect(actual.targetStop).toBe('run');
    expect(JSON.parse(actual.rulesV1).startTime).toBe(.25);
  }
});
test('文档未同步、版本替换、协作编辑或出现其他实例时停止创建，不覆盖协作修改',async()=>{
  for(const reason of ['stale','replaced','edit','instance','unloaded']){
    const f=pendingTemplate();
    if(reason==='unloaded')f.doc.loaded=false;
    f.doc.whenNothingPending=done=>{
      if(reason!=='stale')f.doc.data.data=structuredClone(f.template.get('data'));
      if(reason==='replaced')f.editor.api.globals.realtime.assets.get=()=>({...f.doc});
      if(reason==='edit')f.template.set('data.entities.r.name','协作更新');
      if(reason==='instance')f.tree.set('other',observer({resource_id:'other',template_id:6,parent:'scene'}));
      done();
    };
    await expect(f.run()).rejects.toThrow(/保存|已变化/);
    expect(f.log).not.toContain('instantiate');
    expect(f.template.get('data.entities.r.name')).toBe(reason==='edit'?'协作更新':'原角色');
    if(reason==='instance')expect(f.tree.has('other')).toBe(true);
  }
});
test('新实例属性仍不一致时报告具体字段并清理本次实例，重试不会重复创建角色',async()=>{
  const f=pendingTemplate(),instantiate=f.assets.instantiateTemplates;
  f.assets.instantiateTemplates=async(...args)=>{
    const result=await instantiate(...args);
    f.tree.get('newModel').set('components.script.scripts.ctAnimVariants.attributes.targetWait','other');
    return result;
  };
  await expect(f.run()).rejects.toThrow(/新实例.*ctAnimVariants.*targetWait/);
  expect(f.log.at(-1)).toBe('delete instance');
  expect(f.tree.size).toBe(0);
  expect(f.template.get('data.entities.r.name')).toBe('原角色');
  f.assets.instantiateTemplates=instantiate;
  await f.run();expect(f.tree.size).toBe(2);
});
test('实例回滚保留被外部引用或协作者已编辑的实例，映射歧义时也不删除',async()=>{
  for(const reason of ['ref','edit','ambiguous']){
    const f=setup();f.tree.clear();f.choose('remove');
    const instantiate=f.assets.instantiateTemplates;
    f.assets.instantiateTemplates=async(...args)=>{
      const result=await instantiate(...args);
      if(reason==='ambiguous')result[0].set('template_ent_ids.other',result[0].get('template_ent_ids.newModel'));
      return result;
    };
    const call=f.editor.call;
    f.editor.call=(key,...args)=>{
      if(key==='scenes:list'&&f.tree.has('new')){
        if(reason==='ref')f.tree.set('owner',observer({resource_id:'owner',components:{script:{target:'newModel'}}}));
        if(reason==='edit')f.tree.get('newModel').set('name','协作编辑');
        f.other.entities.someone={template_id:6};
      }
      return call(key,...args);
    };
    await expect(f.run()).rejects.toThrow('请核对场景实例 new');
    expect(f.log).not.toContain('delete instance');
    expect(f.tree.has('new')).toBe(true);
  }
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
test('跨场景删除预检指出同一场景引用的模板和状态机，保留选择且先于所有写入',async()=>{
  const f=setup();f.choose('remove');
  const prior=structuredClone(f.s.choices);
  f.other.entities={a:{name:'滑板熊猫',template_id:'6'},b:{name:'Model',components:{anim:{stateGraphAsset:5}}}};
  const blocked=/场景「其他场景」#20[\s\S]*滑板熊猫」 引用模板 #6[\s\S]*Model」 引用状态机 #5/;
  const plan=check(f.s).plan;
  await expect(f.api.reviewRemoval(f.s,plan)).rejects.toThrow(blocked);
  const ensure=f.api.dependencies.ensure;
  f.api.dependencies.ensure=async(...args)=>{f.log.push('ensure');return ensure(...args);};
  await expect(f.run()).rejects.toThrow(blocked);
  expect(f.log).toEqual([]);
  expect(f.s.choices).toEqual(prior);
  f.choose('backup');
  const result=await f.run();
  expect([result.id,result.stateId]).toEqual([6,5]);
  expect(f.log).not.toContain('delete');
});
test('删除检查区分场景读取异常、实体数据缺失和疑似引用，仅核对选中删除的 ID',async()=>{
  for(const [other,reason] of [
    [null,'无法核对其他场景引用'],[{},'缺少实体数据'],[{entities:[]},'缺少实体数据'],
    [{entities:{},settings:{custom:5}},'settings.custom 匹配 #5'],
    [{entities:{x:{components:{script:{asset:'5'}}}}},'script.asset 匹配 #5']
  ]){
    const f=setup();f.choose('overwrite','remove');
    const call=f.editor.call;
    f.editor.call=(key,...args)=>key==='scenes:get'?args[1](!other,other):call(key,...args);
    await expect(f.api.reviewRemoval(f.s,check(f.s).plan)).rejects.toThrow(reason);
    expect(f.log).toEqual([]);
  }
  const f=setup();f.choose('overwrite','remove');
  f.other.entities={role:{template_id:6}};
  await f.api.reviewRemoval(f.s,check(f.s).plan);
  f.other.entities.model={components:{anim:{stateGraphAsset:5}}};
  await expect(f.run()).rejects.toThrow('引用状态机 #5');
  expect(f.log).toEqual([]);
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

test('输出目录中其他类型占名或 Animation 子目录有歧义时，生成前停止',async()=>{
  for(const [id,folder] of [[5,[1,2]],[6,[1,50]]]){
    const f=setup(),name=f.db.get(id).get('name');
    f.db.delete(id);f.add(70,'folder',name.toUpperCase(),folder);
    f.s.catalog=f.api.scan(1);f.choose('overwrite');
    await expect(f.run()).rejects.toThrow('占用');
    expect(f.log).toEqual([]);
    expect(f.graphAsset.get('data.states.5.loop')).toBe(true);
  }
  const f=setup();
  f.add(70,'folder','animation',[1]);
  expect(()=>f.api.scan(1)).toThrow('Animation');
});

test('统一改名得到唯一的目标名，重选改名或备份后不丢失手动输入',()=>{
  const f=setup();
  f.add(77,'template','MAODUOLI',[1,50]);
  f.s.catalog=f.api.scan(1);
  const prior=['document','Option'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  class Node {
    constructor(tag){this.tag=tag;}
    children=[];dataset={};
    setAttribute(){}
    replaceChildren(){this.children=[];}
    append(...nodes){this.children.push(...nodes);}
    add(option){this.append(option);}
  }
  try{
    globalThis.document={createElement:tag=>new Node(tag)};
    globalThis.Option=class{};
    const box=new Node('div');
    const refresh=()=>render(f.s,check(f.s).conflicts);
    const render=conflictView(box,f.api,()=>{},refresh,e=>{throw Error(e);});
    refresh();
    const all=box.children[0].children.find(el=>el.tag==='select');
    all.value='rename';all.onchange();
    expect(check(f.s).errors).toEqual([]);
    expect(f.s.choices[77].name.toLowerCase()).not.toBe(f.s.choices[6].name.toLowerCase());
    const card=()=>box.children.find(el=>el.className==='conflict' && el.children[0].children[0].textContent.endsWith('#6'));
    for(const action of ['rename','backup']){
      const click=()=>card().children[0].children.find(el=>el.dataset.action===action).onclick();
      click();click();
      const input=card().children[1].children[0];
      input.value='KeepOld';input.oninput();
      expect(f.s.choices[6].name).toBe('KeepOld');
    }
  }finally{
    for(const [key,value] of prior){
      if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];
    }
  }
});

test('删除并重建避开另一个重名旧模板已选的新名',async()=>{
  const f=setup();
  f.add(77,'template','MaoDuoLi',[1,50]);
  f.s.catalog=f.api.scan(1);
  f.choose('remove','overwrite');
  f.s.choices[77].action='rename';
  f.s.choices[77].name='MaoDuoLiOld1';
  const result=await f.run();
  expect(f.db.get(77).get('name')).toBe('MaoDuoLiOld1');
  expect(f.db.get(result.id).get('name')).toBe('MaoDuoLi');
  expect(f.db.has(6)).toBe(false);
});

test('实例映射指向其他角色或歧义时禁止改写',async()=>{
  for(const [path,value] of [['template_ent_ids.bModel','m'],['template_ent_ids',{a:'r',bModel:'m'}]]){
    const f=setup();f.choose('overwrite');
    f.tree.get('a').set(path,value);
    await expect(f.run()).rejects.toThrow('实例结构');
    expect(f.tree.get('bModel').get('components.script.scripts.sdsAssistant.attributes.walkSpeed')).toBe(2);
    expect(f.log).toEqual([]);
  }
});

test('异步备份期间 Model 被移动时不改写其他角色',async()=>{
  const f=setup();f.choose('backup');
  const upload=f.assets.upload;
  f.assets.upload=async options=>{
    f.tree.get('aModel').set('parent','b');
    return upload(options);
  };
  await expect(f.run()).rejects.toThrow('实例');
  expect(f.tree.get('aModel').get('components.script.scripts.sdsAssistant.attributes.walkSpeed')).toBe(2);
  expect(f.graphAsset.get('data.states.5.loop')).toBe(true);
});

test('临时改名时旧资源内容被协作修改，不允许继续删除',async()=>{
  const f=setup();f.choose('remove');
  const call=f.editor.call;
  f.editor.call=(key,...args)=>{
    const result=call(key,...args);
    if(key==='assets:rename' && args[0]===f.template)
      f.template.set('data.entities.r.name','协作更新');
    return result;
  };
  await expect(f.run()).rejects.toThrow('变化');
  expect(f.log).not.toContain('delete');
  expect(f.db.get(6).get('data.entities.r.name')).toBe('协作更新');
});

test('新建资源期间其他场景增加引用，删除前重新核对并还原当前场景',async()=>{
  const f=setup();f.choose('remove');
  const upload=f.assets.upload;
  f.assets.upload=async options=>{
    const asset=await upload(options);
    f.other.entities.new={template_id:6};
    return asset;
  };
  await expect(f.run()).rejects.toThrow('引用');
  expect(f.log).not.toContain('delete');
  expect(f.template.get('name')).toBe('MaoDuoLi');
  expect(f.graphAsset.get('name')).toBe('MaoDuoLi_AnimStateGraph');
  for(const id of ['a','b']){
    expect(f.tree.get(id).get('template_id')).toBe(6);
    expect(f.tree.get(id+'Model').get('components.anim.stateGraphAsset')).toBe(5);
  }
});

test('删除前复查期间替代资源被移除、换对象或移出目录，保留原件及实例关联',async()=>{
  for(const mode of ['graph','template','replaced','moved','clip']){
    const f=setup();f.choose('remove');
    const call=f.editor.call;
    f.editor.call=(key,...args)=>{
      if(key==='scenes:get' && f.tree.get('a').get('template_id')===102){
        if(mode==='graph')f.db.delete(101);
        if(mode==='template')f.db.delete(102);
        if(mode==='replaced')f.db.set(101,observer(f.db.get(101).json()));
        if(mode==='moved')f.db.get(101).set('path',[77]);
        if(mode==='clip')f.db.get(4).set('file',{hash:'new'});
      }
      return call(key,...args);
    };
    await expect(f.run()).rejects.toThrow('变化');
    expect(f.log).not.toContain('delete');
    expect(f.db.get(5)).toBe(f.graphAsset);
    expect(f.db.get(6)).toBe(f.template);
    for(const id of ['a','b']){
      expect(f.tree.get(id).get('template_id')).toBe(6);
      expect(f.tree.get(id+'Model').get('components.anim.stateGraphAsset')).toBe(5);
    }
  }
});

test('第二份备份完成时若首份备份丢失或已变更，不更新原模板、状态机和实例',async()=>{
  for(const mode of ['deleted','edited']){
    const f=setup();f.choose('backup');
    const prior=[f.graphAsset,f.template,...f.tree.values()].map(a=>a.json());
    const upload=f.assets.upload;
    f.assets.upload=async options=>{
      const a=await upload(options);
      if(options.type==='template'){
        if(mode==='deleted')f.db.delete(101);
        else f.db.get(101).set('data.states.5.speed',3);
      }
      return a;
    };
    await expect(f.run()).rejects.toThrow('变化');
    expect([f.graphAsset,f.template,...f.tree.values()].map(a=>a.json())).toEqual(prior);
    if(mode==='edited')expect(f.db.get(101).get('data.states.5.speed')).toBe(3);
  }
});

test('备份期间移除道具副本的验证标记，不向旧模板和实例绑定该副本',async()=>{
  const f=setup();
  f.db.get(3).set('file',{hash:'model-1'});
  f.add(75,'folder','CTAnimationFix',[1,2]);
  f.add(76,'scene','CTAnimationFix_4_123456789abc.glb',[1,2,75]);
  const clip=f.add(77,'animation','walk',[1,2,75]);
  clip.set('source_asset_id',76);
  clip.set('file',{hash:'clip-2'});
  clip.set('tags',['ct-prop-verified-v2-3-model-1:clip-2']);
  f.s.catalog=f.api.scan(1);
  Object.assign(f.s.rows.find(r=>r.key==='walk'),{id:77,fallback:false});
  f.s.repair=false;
  f.choose('backup');
  const prior=[f.graphAsset,f.template,...f.tree.values()].map(a=>a.json());
  const upload=f.assets.upload;
  f.assets.upload=async options=>{
    const result=await upload(options);
    clip.set('tags',[]);
    return result;
  };
  await expect(f.run()).rejects.toThrow('变化');
  expect(clip.get('tags')).toEqual([]);
  expect([f.graphAsset,f.template,...f.tree.values()].map(a=>a.json())).toEqual(prior);
});

test('备份时协作者调整场景动画，不以新配置覆盖其修改',async()=>{
  const f=setup();f.choose('backup');
  const path='components.script.scripts.ctAnimVariants.attributes.targetWait';
  const upload=f.assets.upload,child=f.tree.get('aModel');
  f.assets.upload=async options=>{
    const result=await upload(options);
    child.set(path,'run');
    return result;
  };
  await expect(f.run()).rejects.toThrow('实例');
  expect(child.get(path)).toBe('run');
  expect(f.graphAsset.get('data.states.5.loop')).toBe(true);
  expect(f.template.get('data.entities.r.name')).toBe('原角色');
});

test('删除复查触发回滚时，不改名协作者已修改的替代模板',async()=>{
  const f=setup();f.choose('remove');
  const call=f.editor.call;
  f.editor.call=(key,...args)=>{
    if(key==='scenes:get' && f.db.has(102)){
      f.db.get(102).set('data.entities.r.name','协作修订');
      f.other.entities.test={template_id:6};
    }
    return call(key,...args);
  };
  await expect(f.run()).rejects.toThrow('引用');
  expect(f.db.get(102).get('name')).toBe('MaoDuoLi');
  expect(f.db.get(102).get('data.entities.r.name')).toBe('协作修订');
  expect(f.log).not.toContain('delete');
});

test('删除旧 ID 前须等待已迁移的场景关联保存，服务端仍引用旧图时停止删除',async()=>{
  for(const stale of [true,false]){
    const f=setup(),g=f.editor.api.globals;
    f.tree.set('scene',g.entities.root);
    const data={entities:Object.fromEntries([...f.tree].map(([id,e])=>[id,e.json()]))};
    g.realtime={scenes:{current:{id:10,uniqueId:'main-10',loaded:true,data,
      whenNothingPending(saved){
        queueMicrotask(()=>{
          Object.assign(data.entities,Object.fromEntries([...f.tree].map(([id,e])=>[id,e.json()])));
          if(stale)data.entities.aModel.components.anim.stateGraphAsset=5;
          f.log.push('saved scene');
          saved();
        });
      }}}};
    f.s.context=f.api.context();
    f.choose('remove');
    if(stale){
      await expect(f.run()).rejects.toThrow('引用旧资源');
      expect(f.log).not.toContain('delete');
      expect(f.tree.get('a').get('template_id')).toBe(6);
      expect(f.tree.get('aModel').get('components.anim.stateGraphAsset')).toBe(5);
      expect(f.db.has(5)&&f.db.has(6)).toBe(true);
    }else{
      await f.run();
      expect(f.log.slice(-2)).toEqual(['saved scene','delete']);
    }
  }
});
