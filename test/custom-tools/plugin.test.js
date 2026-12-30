import {coreScripts} from './script-fixture.js';
import source from '../../plugins/custom-tools/runtime/ctAnimVariants.js' with {type:'text'};
const controlAttrs=Object.fromEntries([...source.matchAll(/CtAnimVariants\.attributes\.add\('[^']+',(\{.*\})\);/g)].map(m=>{const a=JSON.parse(m[1]);return [a.name,a];}));
import {test,expect} from 'bun:test';
import {catalog,templateName,validName,mapping,resolveRows,graph,components,defaults,check,inspectModel} from '../../plugins/custom-tools/src/core.js';
import {bridge} from '../../plugins/custom-tools/src/bridge.js';
import {view} from '../../plugins/custom-tools/src/view.js';
import {morphGlb} from './morph-fixture.js';

function asset(id,type,name,path=[1,2]) {return {id,type,name,path};}
const inventory = [
  asset(1,'folder','傣族园_猫多哩',[]),asset(2,'folder','Animation',[1]),
  asset(3,'model','"猫多哩"'),asset(4,'model','idle',[1,10]),
  asset(5,'animation','idle'),asset(6,'animation','walk'),asset(7,'animation','run'),
  asset(8,'animation','talk'),asset(9,'animation','红线位移'),asset(10,'folder','idle.fbx',[1]),
  asset(11,'animation','stop',[100]),asset(12,'animstategraph','New Anim State Graph')
];
const resource={morphInstances:[{morph:{targets:['jawOpen','eyeBlinkLeft','eyeBlinkRight'].map(name=>({name}))}}]};
function sample() {
  const c=catalog(inventory,1);
  return {catalog:c,modelId:c.model.id,role:c.role,name:templateName(c.role),confirmed:true,rows:mapping(c.clips),
    params:{...defaults},lip:true,select:true,shapes:inspectModel(resource)};
}
test('动画设置先绑定和新增动作，再做道具检查，最后统一设置默认与逐项过渡',()=>{
  const controls=['motionTable','rows','add','variantMode','variantOrder','navRules','propScan','propItems','propCopy','propResult','blend','allPairs','pairs','blendRows'];
  const found=Array.from(view.matchAll(/data-ui="([^"]+)"/g),m=>m[1]).filter(key=>controls.includes(key));
  expect(found).toEqual(controls);
  expect(view.indexOf('动画过渡设置')).toBeGreaterThan(view.indexOf('data-ui="propResult"'));
});
test('拼音离线转换，保留 ASCII 和数字，去掉空格和标点',()=>{
  expect(templateName('猫多哩')).toBe('MaoDuoLi');
  expect(templateName('女导游 · Xiao_long/2-试🎤')).toBe('NvDaoYouXiaolong2Shi');
  expect(templateName('重庆')).toBe('ChongQing');
  expect(templateName(' ！__')).toBe('');
  for (const value of ['中文','test-1','test_2','a b','A\n','','⚠','１２','x/y']) expect(validName(value)).toBe(false);
  expect(validName('XiaoLong01')).toBe(true);
});
test('只取拖入目录的资源，主模型需确认',()=>{
  const s=sample();
  expect(s.catalog.models.length).toBe(2);
  expect(s.catalog.clips.length).toBe(5);
  expect(s.name).toBe('MaoDuoLi');
  expect(s.catalog.graphFolder.id).toBe(2);
  expect(check({...s,confirmed:false}).errors.length).toBe(1);
  expect(check(s).errors).toEqual([]);
});
test('别名、同名冲突、编号动作和 idle 替代',()=>{
  const s=sample();
  expect(resolveRows(s.rows).map(x=>x.id)).toEqual([5,5,6,7,8,5]);
  s.rows.find(r=>r.key==='idle').id=6;
  expect(resolveRows(s.rows).at(-1).id).toBe(6);
  const rows=mapping([...s.catalog.clips,asset(31,'animation','idle'),asset(32,'animation','explain2'),asset(33,'animation','listen')]);
  expect(rows.find(r=>r.key==='idle').ambiguous).toBe(true);
  expect(rows.at(-1).key).toBe('explain2');
  expect(rows.some(r=>r.key==='listen')).toBe(true);
  expect(check({...s,rows}).errors.length).toBeGreaterThan(0);
});
test('状态机使用 Base，start 进入 idle，扩展动作结束后回待机',()=>{
  const s=sample();s.rows.push({key:'left',loop:false,id:9});
  const g=graph(s.rows);
  const transitions=Object.values(g.transitions);
  expect(g.states[3].name).toBe('start');
  expect(g.states[4].name).toBe('idle');
  expect(g.layers[0].states.length).toBe(10);
  expect(transitions.some(x=>x.from===3&&x.to===4&&x.exitTime===1)).toBe(true);
  expect(transitions.some(x=>x.from===9&&x.to===4)).toBe(true);
  expect(Object.values(g.parameters).map(p=>p.name)).toEqual(['idle','walk','run','explain','stop','left']);
  expect(check({...s,rows:[...s.rows,{key:'idle',id:7}]}).errors.length).toBeGreaterThan(0);
});
test('口型缺失与未加载分开检查，基础模式可用',()=>{
  const s=sample();
  expect(()=>inspectModel(null)).toThrow();
  s.shapes=inspectModel({morphInstances:[]});
  expect(check(s).errors).toContain('缺少 jawOpen');
  s.lip=false;
  expect(check(s).errors).toEqual([]);
  const c=components(s,21,'self',()=>({}));
  expect(c.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','ctAnimVariants']);
  expect(c.sound).toBeUndefined();
});
test('脚本顺序、实体自引用、表情检测和动画引用',()=>{
  const c=components(sample(),21,'self',()=>({}));
  expect(c.script.order).toEqual(['sdsAudioPlayer','sdsAssistant','sdsLipSync','ctAnimVariants']);
  expect(c.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity).toBe('self');
  expect(c.sound.slots[1].name).toBe('assistant');
  expect(c.anim.animationAssets['Base:explain'].asset).toBe(8);
  expect(c.anim.stateGraphAsset).toBe(21);
});
function fixture() {
  const observer=o=>({get:key=>key.split('.').reduce((v,p)=>v?.[p],o),data:o});
  const db=new Map(inventory.map(x=>[x.id,observer(x)])), tree=new Map(), log=[];
  const assets={
    get:id=>db.get(id),list:()=>Array.from(db.values()),
    createFolder:async o=>{
      log.push('folder');
      const a=observer(asset(20,'folder',o.name,[...o.folder.get('path'),o.folder.get('id')]));
      db.set(20,a);return a;
    },
    createAnimStateGraph:async o=>{
      log.push('graph');
      const a=observer({...asset(21,'animstategraph',o.name,[1,o.folder.get('id')]),data:o.data});
      db.set(21,a);return a;
    },
    createTemplate:async o=>{
      log.push('template');
      const child=o.entity.data.children[0];
      const clone=structuredClone(child);
      clone.components.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity='saved';
      o.entity.data.template_ent_ids={[child.resource_id]:'saved'};
      o.entity.data.template_id=22;
      const a=observer({...asset(22,'template',o.name,[...o.folder.get('path'),o.folder.get('id')]),data:{entities:{saved:clone}}});
      db.set(22,a);return a;
    },
    delete:async xs=>xs.forEach(x=>db.delete(x.get('id')))
  };
  const entities={root:observer({resource_id:'root'}),get:id=>tree.get(id),list:()=>[...tree.values()],
    create:data=>{log.push('entity');data.parent=data.parent.get('resource_id');for(const child of data.children)child.parent=data.resource_id;
      for(const o of [data,...data.children]) tree.set(o.resource_id,observer(o));return tree.get(data.resource_id);}};
  tree.set('root',entities.root);
  const g={assets,entities,selection:{set:()=>log.push('select')},schema:{components:{getDefaultData:()=>({})}},branchId:'main'};
  const config={project:{id:145437},scene:{id:177376}};
  const registered=observer({id:92,type:'script',data:{scripts:{...coreScripts(),ctAnimVariants:{attributes:controlAttrs}}}});
  const editor={api:{globals:g},call:(k,name)=>k==='permissions:write'?true:k==='assets:scripts:assetByScript' && registered.get('data.scripts.'+name)?registered:null};
  const runtime={assets:{get:()=>({type:'model',resource})}};
  const api=bridge(editor,{guid:{create:()=>crypto.randomUUID()}},runtime,config);
  const state={...sample(),context:api.context()};
  return {state,log,assets,entities,db,config,api,g,tree,observer,editor,runtime,run:()=>api.generate(state,()=>{},()=>true)};
}
test('旧版 ctAnimVariants 可按原配置生成，只有选择面向相机时才需升级',async()=>{
  for(const faceCamera of [false,true]){
    const f=fixture(),call=f.editor.call;
    const attrs={...controlAttrs};delete attrs.faceCamera;
    const legacy=f.observer({id:92,type:'script',data:{scripts:{ctAnimVariants:{attributes:attrs}}}});
    f.editor.call=(method,name,...args)=>method==='assets:scripts:assetByScript'&&name==='ctAnimVariants'?
      legacy:call(method,name,...args);
    f.state.variantMode='on';f.state.eventOptions={faceCamera};
    if(faceCamera){
      await expect(f.run()).rejects.toThrow('面向相机需要新版');
      expect(f.log).toEqual([]);
    }else{
      const result=await f.run();
      expect(f.db.get(result.id).get('data.entities.saved.components.script.scripts.ctAnimVariants.attributes.faceCamera')).toBeUndefined();
    }
  }
});
test('生成 Template 等待期间图、动画或实体映射被替换，不得误报验证成功或删除已提交资源',async()=>{
  for(const modify of [
    f=>f.db.delete(21),
    f=>f.db.delete(6),
    f=>f.db.set(8,f.observer({...f.db.get(8).data})),
    f=>f.db.get(21).data.data.states[5].speed=2,
    (f,root)=>root.data.template_ent_ids.other='saved',
    (f,root)=>f.tree.get(Object.keys(root.data.template_ent_ids)[0]).data.parent='different'
  ]){
    const f=fixture(),create=f.assets.createTemplate;
    f.assets.createTemplate=async o=>{const t=await create(o);modify(f,o.entity);return t;};
    await expect(f.run()).rejects.toThrow(/变化|关联|引用/);
    expect(f.db.has(22)).toBe(true);
    expect(f.log).not.toContain('select');
  }
});

test('主模型同 ID 换版后，生成预检拒绝已选修复副本，移出目录也不会被当成原片',async()=>{
  const f=fixture();
  const model=f.observer({...f.db.get(3).data,file:{hash:'model-1'}});
  f.db.set(3,model);
  f.db.set(75,f.observer(asset(75,'folder','CTAnimationFix',[1,2])));
  f.db.set(76,f.observer(asset(76,'scene','CTAnimationFix_6_123456789abc.glb',[1,2,75])));
  const clip=f.observer({...asset(77,'animation','walk',[1,2,75]),source_asset_id:76,file:{hash:'clip-2'},
    tags:['ct-prop-verified-v2-3-model-1:clip-2']});
  f.db.set(77,clip);
  f.state.catalog=f.api.scan(1);
  expect(f.state.catalog.propClips.map(x=>x.id)).toEqual([77]);
  f.state.rows.find(x=>x.key==='walk').id=77;
  expect(check(f.state).errors).toEqual([]);
  model.data.file.hash='model-2';
  expect(f.api.scan(1).propClips).toEqual([]);
  expect(check(f.state).errors.join(' ')).toContain('道具副本验证已失效');
  await expect(f.run()).rejects.toThrow(/缺少动画|副本/);
  clip.data.path=[1,2];
  clip.data.tags=['ct-prop-verified-3-clip-2'];
  const updated=f.api.scan(1);
  expect(updated.clips.some(x=>x.id===77)).toBe(false);
  expect(updated.propClips).toEqual([]);
  await expect(f.run()).rejects.toThrow(/缺少动画|副本/);
  expect(f.log).toEqual([]);
});

test('保留目录大小写变化或修复来源移走时不将副本作为原片候选',()=>{
  const extra=[
    asset(73,'folder','ctanimationfix',[1,2]),asset(74,'animation','walk',[1,2,73]),
    asset(75,'folder','CTAnimationFix',[1,2]),
    asset(76,'scene','CTAnimationFix_6_123456789abc.glb',[99]),
    {...asset(77,'animation','clip',[1,2,75]),source:76,propFor:[3]}
  ];
  const c=catalog([...inventory,...extra],1);
  expect(c.clips.some(a=>a.id===74)).toBe(false);
  expect(c.propClips).toHaveLength(0);
  expect(()=>catalog([...inventory,...extra],73)).toThrow('原始角色');
});

async function normalFixture(){
  const f=fixture(),{db,observer,assets,state,runtime,api}=f;
  const files=new Map([[3,morphGlb()]]);
  const model={meshInstances:[{node:{name:'body'},morphInstance:{morph:{targets:
    ['jawOpen','eyeBlinkLeft','eyeBlinkRight','smile','cloth'].map(name=>({name}))}}}]};
  runtime.assets.get=id=>files.has(id)?{type:'model',id,resource:model,
    getFileUrl:()=>'data:application/octet-stream;base64,'+Buffer.from(files.get(id)).toString('base64')}:
    {type:'animation',resource:{curves:[],duration:1}};
  const source=observer({...db.get(3).data,data:{mapping:[{material:37}]},preload:false});
  source.set=(key,value)=>{source.data[key]=value;};
  db.set(3,source);
  const create=assets.createFolder;
  assets.createFolder=async o=>{
    if(o.name!=='CTMorphNormals')return create(o);
    db.set(30,observer(asset(30,'folder',o.name,[1])));return db.get(30);
  };
  assets.upload=async o=>{
    f.log.push('upload');
    expect(o.folder).toBe(db.get(30));
    db.set(31,observer(asset(31,'scene',o.filename,[1,30])));
    const copy=observer({...asset(32,'model',o.name,[1,30]),source_asset_id:31,preload:false,data:{mapping:[{material:null}]}});
    copy.set=(k,v)=>{if(k==='data.mapping')copy.data.data.mapping=v;else copy.data[k]=v;};
    db.set(32,copy);
    files.set(32,await o.file.arrayBuffer());
    return db.get(31);
  };
  state.normals=await api.inspectNormals(3);
  state.fixNormals=true;
  return {...f,files,copy:()=>api.copyNormals(state,()=>{})};
}
test('法线副本独立生成、复用并绑定到新模板，保留模型、材质和动画',async()=>{
  const f=await normalFixture();
  expect(await f.copy()).toBe(32);
  expect(f.log).toEqual(['upload']);
  expect(f.db.get(32).get('data.mapping')).toEqual([{material:37}]);
  expect(f.api.scan(1).models.map(m=>m.id)).toEqual([3,4]);
  expect(()=>f.api.scan(30)).toThrow('原始角色目录');
  const generated=await f.run();
  expect(generated.normalCopy).toBe(32);
  expect(f.log.filter(x=>x==='upload')).toHaveLength(1);
  expect(f.db.get(3).get('preload')).toBe(false);
  expect(f.db.get(32).get('preload')).toBe(true);
  const parts=f.db.get(generated.id).get('data.entities.saved.components');
  expect(parts.model.asset).toBe(32);
  expect(parts.anim.animationAssets['Base:explain'].asset).toBe(8);
  expect(f.state.modelId).toBe(3);
});
test('法线选项关闭时不生成副本，检测过期或模板模型不匹配时拒绝修复',async()=>{
  const f=await normalFixture();
  f.state.fixNormals=false;
  await f.run();
  expect(f.log).not.toContain('upload');
  expect(f.db.get(22).get('data.entities.saved.components.model.asset')).toBe(3);
  const g=await normalFixture();
  g.files.set(3,morphGlb({move:6}));
  await expect(g.copy()).rejects.toThrow('主模型已变更');
  g.state.modelId=4;
  await expect(g.copy()).rejects.toThrow('重新检测');
  expect(g.log).toEqual([]);
});
test('拒绝复用重新引入异常法线或已修改材质的模型',async()=>{
  const f=await normalFixture();
  await f.copy();
  f.db.get(32).set('data.mapping',[{material:88}]);
  await expect(f.copy()).rejects.toThrow('材质已有修改');
  f.files.set(32,f.files.get(3));
  await expect(f.copy()).rejects.toThrow('导入后网格或表情法线');
  expect(f.db.get(32).get('data.mapping')).toEqual([{material:88}]);
});
test('生成只为实际绑定的主模型启用 Preload，不改其他模型',async()=>{
  const f=fixture();
  for(const id of [3,4]){
    const a=f.observer({...f.db.get(id).data,preload:false});
    a.set=(key,value)=>{a.data[key]=value;};f.db.set(id,a);
  }
  await f.run();
  expect(f.db.get(3).get('preload')).toBe(true);
  expect(f.db.get(4).get('preload')).toBe(false);
});
function preloadFixture(){
  const f=fixture();
  function add(id,type,data={},size=0){
    const a=f.observer({...asset(id,type,'item'+id),preload:false,data,file:{size}});
    a.set=(key,value)=>{a.data[key]=value;};
    f.db.set(id,a);
    return a;
  }
  add(3,'model',{mapping:[{material:37},{material:37}]});
  add(37,'material',{diffuseMap:41,emissiveMap:41,normalMap:42,glossMap:43,
    gloss:44,normalMapUv:44,useMetalnessMap:true});
  for(const id of [41,42,43,44])add(id,'texture',{},1000);
  return {...f,add,enabled:()=>[...f.db.values()].filter(a=>a.get('preload')).map(a=>a.get('id')).sort((a,b)=>a-b)};
}
test('生成前只读预览，生成后材质和三张贴图全部就绪，共用底色图只计算一次',async()=>{
  const f=preloadFixture();
  expect(f.api.firstFrame(f.state)).toMatchObject({ids:[3,37,41,42,43],bytes:3000});
  expect(f.enabled()).toEqual([]);
  expect((await f.run()).firstFrame).toEqual({changed:5,missing:[]});
  expect(f.enabled()).toEqual([3,37,41,42,43]);
});
test('模板已保存后预加载写入失败仍返回资源 ID 和可重试的提示',async()=>{
  const f=preloadFixture();
  f.db.get(42).set=()=>{};
  const result=await f.run();
  expect(result).toMatchObject({id:22,stateId:21});
  expect(result.firstFrame.error).toContain('#42');
  expect(f.db.get(22).get('data.entities.saved.components.model.asset')).toBe(3);
  expect(f.enabled()).toEqual([]);
});
test('已有模板单独补齐时尊重材质覆盖和显式默认材质，不生成实体或重复写入',()=>{
  const f=preloadFixture();
  f.add(38,'material',{diffuseMap:44});
  f.db.set(50,f.observer(asset(50,'folder','template',[1])));
  f.db.set(51,f.observer({...asset(51,'template',f.state.name,[1,50]),data:{entities:{m:{
    components:{model:{asset:3,mapping:{0:38,1:null}},script:{scripts:{sdsAssistant:{}}}}
  }}}}));
  f.state.catalog=f.api.scan(1);
  const plan=f.api.firstFrame(f.state);
  expect(plan.ids).toEqual([3,38,44]);
  f.api.firstFrame({...f.state,preloadStamp:plan.stamp},true);
  expect(f.enabled()).toEqual([3,38,44]);
  expect(f.api.firstFrame(f.state).ids).toEqual([]);
  expect(f.log).toEqual([]);
});
test('补齐前重查资源和编辑权限，写入失败时恢复本次修改',()=>{
  const f=preloadFixture();
  f.state.preloadStamp=f.api.firstFrame(f.state).stamp;
  f.db.get(42).set=()=>{};
  expect(()=>f.api.firstFrame(f.state,true)).toThrow('#42');
  expect(f.enabled()).toEqual([]);
  f.db.delete(43);
  expect(()=>f.api.firstFrame(f.state,true)).toThrow('已变化');
  const missing=f.api.firstFrame(f.state);
  expect(missing.missing).toEqual([43]);
  expect(()=>f.api.firstFrame({...f.state,preloadStamp:missing.stamp},true)).toThrow('缺失资源');
  const call=f.editor.call;f.editor.call=(k,...args)=>k==='permissions:write'?false:call(k,...args);
  expect(()=>f.api.firstFrame(f.state,true)).toThrow('权限');
  expect(f.enabled()).toEqual([]);
});
test('完整模拟生成，重复生成不能覆盖',async()=>{
  const f=fixture();
  expect((await f.run()).name).toBe('MaoDuoLi');
  expect(f.log).toEqual(['folder','graph','entity','template','select']);
  expect(f.db.get(22).get('data.entities.saved.components.script.scripts.ctAnimVariants.attributes.overrideEnabled')).toBe(false);
  expect(f.db.get(20).get('name')).toBe('template');
  expect(f.db.get(22).get('path')).toEqual([1,20]);
  expect(f.db.get(21).get('path')).toEqual([1,2]);
  await expect(f.run()).rejects.toThrow('同名 Template');
  expect(f.log.length).toBe(5);
});
test('只复用当前目录的直接子文件夹，保留旧版根目录资源',async()=>{
  const f=fixture();
  f.db.set(40,f.observer(asset(40,'folder','template',[1,2])));
  f.db.set(41,f.observer(asset(41,'folder','Template',[1])));
  f.db.set(42,f.observer(asset(42,'template','MaoDuoLi',[1])));
  const r=await f.run();
  expect(f.db.get(r.id).get('path')).toEqual([1,41]);
  expect(f.db.get(42).get('path')).toEqual([1]);
  expect(f.log).not.toContain('folder');
});
test('同一编辑器切换场景，优先采用实时场景，不使用启动配置或其他项目',async()=>{
  const f=fixture();
  f.config.project.id=f.g.projectId=777;
  const active={id:'501',uniqueId:'fresh',loaded:true,data:{name:'实际场景',entities:{root:{parent:null}}}};
  f.g.realtime={scenes:{current:active}};
  expect(f.api.destination().name).toBe('实际场景');
  expect(f.api.destination().sceneId).toBe('501');
  f.state.context=f.api.context();
  const result=await f.run();
  expect(f.entities.get(result.rootId).get('parent')).toBe('root');
  expect(f.config.scene.id).toBe(177376);
  active.loaded=false;
  expect(f.api.destination()).toBeNull();
});
test('创建目录期间切场景或切项目，停止后续所有写入',async()=>{
  for(const key of ['scene','project','root']){
    const f=fixture(),create=f.assets.createFolder;
    f.assets.createFolder=async o=>{
      const folder=await create(o);
      if(key==='root')f.entities.root=f.observer({resource_id:'other'});else f.config[key].id++;
      return folder;
    };
    await expect(f.run()).rejects.toThrow('切换');
    expect(f.log).toEqual(['folder']);
  }
});
test('目录不明确时不写入，也不回退到 Assets 根目录',async()=>{
  const f=fixture();
  f.db.set(40,f.observer(asset(40,'folder','template',[1])));
  f.db.set(41,f.observer(asset(41,'folder','Template',[1])));
  await expect(f.run()).rejects.toThrow('多个同名');
  expect(f.log).toEqual([]);
});
test('用户输入特殊字符和中文时写入层再次阻断',async()=>{
  for(const name of ['数字人','x_y','../a','-','', '🐱']) {
    const f=fixture();f.state.name=name;
    await expect(f.run()).rejects.toThrow('Template 名');
    expect(f.log.length).toBe(0);
  }
});
test('切换场景、资源丢失后不可写入',async()=>{
  const f=fixture();f.config.scene.id=149070;
  await expect(f.run()).rejects.toThrow('场景');
  f.config.scene.id=177376;f.db.delete(5);
  await expect(f.run()).rejects.toThrow('缺少动画');
  expect(f.log).toEqual([]);
});
test('创建实体前失败，仅清理本次创建的状态机',async()=>{
  const f=fixture();f.entities.create=()=>{throw Error('模拟失败');};
  await expect(f.run()).rejects.toThrow('模拟失败');
  expect(f.db.has(21)).toBe(false);
  expect(f.db.has(12)).toBe(true);
});

test('异步检查期间输出目录或模型版本变化时停止，避免换目录和错绑',async()=>{
  for(const edit of ['folder','model']){
    const f=fixture();
    const create=f.assets.createFolder;
    f.assets.createFolder=async params=>{
      const folder=await create(params);
      if(edit==='folder')f.db.set(2,f.observer({...f.db.get(2).data,name:'Renamed'}));
      else f.db.set(3,f.observer({...f.db.get(3).data,file:{hash:'replaced'}}));
      return folder;
    };
    await expect(f.run()).rejects.toThrow('变化');
    expect(f.log).toEqual(['folder']);
  }
});
test('新建状态机返回已存在的 ID 时拒绝继续或删除原件',async()=>{
  const f=fixture(),existing=f.db.get(12);
  f.assets.createAnimStateGraph=async()=>existing;
  await expect(f.run()).rejects.toThrow('新的状态机 ID');
  expect(f.db.get(12)).toBe(existing);
  expect(f.log).toEqual(['folder']);
});
test('创建中途出现模板抢占名称或引用新状态机，不继续创建，也不删除已被引用的资源',async()=>{
  const f=fixture(),create=f.entities.create;
  f.entities.create=data=>{
    const entry=create(data);
    f.db.set(90,f.observer({...asset(90,'template',f.state.name,[1,20]),
      data:{entities:{m:{components:{anim:{stateGraphAsset:21}}}}}}));
    return entry;
  };
  f.entities.delete=async list=>{for(const item of list){
    f.tree.delete(item.get('resource_id'));
    for(const id of item.get('children'))f.tree.delete(id);
  }};
  await expect(f.run()).rejects.toThrow('刷新冲突');
  expect(f.db.get(21).get('type')).toBe('animstategraph');
  expect(f.db.has(90)).toBe(true);
  expect(f.log).not.toContain('template');
});

test('生成前复查，缺脚本时自动安装一次，后续复用',async()=>{
  const f=fixture(),call=f.editor.call,createFolder=f.assets.createFolder;
  let registered,created=0;
  f.editor.call=(k,name,...args)=>{
    if(k==='assets:scripts:assetByScript' && name==='ctAnimVariants')return registered;
    if(k==='scripts:parse'){registered=f.db.get(91);registered.data.data.scripts.ctAnimVariants={attributes:controlAttrs};args[0](null);return;}
    return call(k,name,...args);
  };
  f.assets.createFolder=async o=>{
    if(o.name==='Tools'){
      expect(o.folder).toBe(f.db.get(90));
      const folder=f.observer(asset(92,'folder','Tools',[90]));
      f.db.set(92,folder);return folder;
    }
    if(o.name!=='Scripts')return createFolder(o);
    expect(o.folder).toBeNull();
    const folder=f.observer(asset(90,'folder','Scripts',[]));
    f.db.set(90,folder);return folder;
  };
  f.assets.createScript=async ({filename,text,folder,preload})=>{
    expect([filename,folder.get('id'),preload]).toEqual(['ctAnimVariants.js',92,true]);
    expect(text).toContain("pc.createScript('ctAnimVariants')");
    created++;
    const attributes=controlAttrs;
    const file=f.observer({...asset(91,'script',filename,[90,92]),file:{hash:'ok'},data:{scripts:{}}});
    f.db.set(91,file);return file;
  };
  f.state.confirmed=false;
  await expect(f.run()).rejects.toThrow('确认主模型');
  expect(f.db.has(90)).toBe(false);
  f.state.confirmed=true;
  await f.run();
  expect(await f.api.installDriver(f.state,'ctAnimVariants')).toBe(91);
  expect(created).toBe(1);
  expect(f.db.get(22).get('data.entities.saved.components.script.order').at(-1)).toBe('ctAnimVariants');
});
