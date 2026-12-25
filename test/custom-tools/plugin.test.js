import {coreScripts} from './script-fixture.js';
import source from '../../plugins/custom-tools/runtime/ctAnimVariants.js' with {type:'text'};
const controlAttrs=Object.fromEntries([...source.matchAll(/CtAnimVariants\.attributes\.add\('[^']+',(\{.*\})\);/g)].map(m=>{const a=JSON.parse(m[1]);return [a.name,a];}));
import {test,expect} from 'bun:test';
import {catalog,templateName,validName,mapping,resolveRows,graph,components,defaults,check,inspectModel} from '../../plugins/custom-tools/src/core.js';
import {bridge} from '../../plugins/custom-tools/src/bridge.js';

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
    create:data=>{log.push('entity');data.parent=data.parent.get('resource_id');for(const o of [data,...data.children]) tree.set(o.resource_id,observer(o));return tree.get(data.resource_id);}};
  tree.set('root',entities.root);
  const g={assets,entities,selection:{set:()=>log.push('select')},schema:{components:{getDefaultData:()=>({})}},branchId:'main'};
  const config={project:{id:145437},scene:{id:177376}};
  const registered=observer({id:92,type:'script',data:{scripts:{...coreScripts(),ctAnimVariants:{attributes:controlAttrs}}}});
  const editor={api:{globals:g},call:(k,name)=>k==='permissions:write'?true:k==='assets:scripts:assetByScript' && registered.get('data.scripts.'+name)?registered:null};
  const api=bridge(editor,{guid:{create:()=>crypto.randomUUID()}},{assets:{get:()=>({type:'model',resource})}},config);
  const state={...sample(),context:api.context()};
  return {state,log,assets,entities,db,config,api,g,tree,observer,editor,run:()=>api.generate(state,()=>{},()=>true)};
}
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

test('生成前复查，缺脚本时自动安装一次，后续复用',async()=>{
  const f=fixture(),call=f.editor.call,createFolder=f.assets.createFolder;
  let registered,created=0;
  f.editor.call=(k,name,...args)=>{
    if(k==='assets:scripts:assetByScript' && name==='ctAnimVariants')return registered;
    if(k==='scripts:parse'){registered=f.db.get(91);registered.data.data.scripts.ctAnimVariants={attributes:controlAttrs};args[0](null);return;}
    return call(k,name,...args);
  };
  f.assets.createFolder=async o=>{
    if(o.name!=='Scripts')return createFolder(o);
    expect(o.folder).toBeNull();
    const folder=f.observer(asset(90,'folder','Scripts',[]));
    f.db.set(90,folder);return folder;
  };
  f.assets.createScript=async ({filename,text,folder,preload})=>{
    expect([filename,folder.get('id'),preload]).toEqual(['ctAnimVariants.js',90,true]);
    expect(text).toContain("pc.createScript('ctAnimVariants')");
    created++;
    const attributes=controlAttrs;
    const file=f.observer({...asset(91,'script',filename,[90]),file:{hash:'ok'},data:{scripts:{}}});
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
