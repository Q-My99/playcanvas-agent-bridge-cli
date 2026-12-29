import {test,expect} from 'bun:test';
import {scriptService} from '../../plugins/custom-tools/src/script-service.js';
import {driverNames,differences,inspectJs,problems,sources} from '../../plugins/custom-tools/src/script-index.js';
import {verifyModel} from '../../plugins/custom-tools/src/verify.js';
import {coreScripts} from './script-fixture.js';
import {components,defaults,mapping} from '../../plugins/custom-tools/src/core.js';

const state={context:'test'};
const attrs={
  ctHumanTest:{preferred:{type:'entity'},audioSources:{type:'json',array:true}},
  blinkEyes:{rightEyeMorphName:{type:'string'},leftEyeMorphName:{type:'string'},blinkDelay:{type:'number',default:4},
    blinkLoop:{type:'number',default:4},blinkDuration:{type:'number',default:.1}},
  ctMouthDriver:{profileV1:{type:'string'},mouthDriveMode:{type:'string'}},
  ctAnimVariants:Object.fromEntries([...sources.ctAnimVariants.matchAll(/CtAnimVariants\.attributes\.add\('[^']+',(\{.*\})\);/g)].map(m=>{
    const a=JSON.parse(m[1]);return [a.name,a];
  }))
};
function fixture() {
  const db=new Map(),log=[],g={branchId:'main'},other={entities:{}};
  let id=100,tick=0,active='test',broken=false,partial=false;
  function add(name,text,type='script',path=[1]){
    const data={name,type,id:++id,path,preload:type==='script',data:{},file:{filename:name,hash:String(++tick)}};
    const asset={text,data,get:k=>k.split('.').reduce((o,key)=>o?.[key],data),set:(key,v)=>data[key]=v};
    asset.observer=asset;db.set(id,asset);
    if(type==='script')parse(asset);
    return asset;
  }
  function parse(a){
    const m=a.data.data.scripts={};
    for(const {name} of inspectJs(a.text).calls)m[name]=coreScripts()[name]||{attributes:structuredClone(attrs[name]||{})};
    if(a.text.endsWith('// incompatible'))m.sdsAssistant.attributes.walkSpeed.type='string';
  }
  const io={
    read:async a=>a.text,
    write:async(a,text)=>{log.push('write '+a.data.id);a.text=text;a.data.file.hash=String(++tick);}
  };
  g.entities={list:()=>[]};
  g.assets={
    list:()=>[...db.values()],get:k=>db.get(k),
    upload:async({filename,file,folder,preload})=>{
      expect(preload).toBe(false);
      log.push('script');
      const a=add(filename,await file.text(),'script',[folder.get('id')]);
      a.data.preload=preload;a.data.data.scripts={};
      return a;
    },
    delete:async items=>{for(const a of items){log.push('delete '+a.get('id'));db.delete(a.get('id'));}},
    createFolder:async({name})=>{log.push('folder');return add(name,'','folder',[]);},
    createScript:async({filename,text})=>{log.push('script');return add(filename,text);},
    createText:async({name,text})=>{log.push('backup');return add(name,text,'text');}
  };
  const editor={api:{globals:g},call:(k,a,b)=>{
    if(k==='permissions:write')return true;
    if(k==='assets:scripts:assetByScript')return g.assets.list().find(f=>f.get('data.scripts.'+a));
    if(k==='scripts:parse'){
      if(broken){broken=false;b('test failure');return;}
      parse(a);b(null,{});
    }
    if(k==='scenes:list')a([{id:1},{id:2,name:'Other'}]);
    if(k==='scenes:get')b(partial?'failed':null,other);
  }};
  const service=scriptService(editor,()=>({key:active,sceneId:1}),io);
  return {add,log,service,other,db,io,g,breakParse:()=>broken=true,partial:()=>partial=true,switch:()=>active='other'};
}

test('旧测试台须显式备份升级，保留资产 ID，升级后直接复用',async()=>{
  const f=fixture(),original="pc.createScript('ctHumanTest');",a=f.add('ctHumanTest.js',original);
  await expect(f.service.ensureLab(state,sources.ctHumanTest)).rejects.toThrow('备份升级');
  expect(f.log).toEqual([]);
  const report=await f.service.inspect(state,true);
  const plan=f.service.changePlan(report,'ctHumanTest','upgrade',a.data.id);
  const [backup]=await f.service.apply(state,plan);
  expect(f.db.get(backup).text).toBe(original);
  expect(a.text).toBe(sources.ctHumanTest);
  expect(await f.service.ensureLab(state,sources.ctHumanTest)).toBe(a.data.id);
});
test('静态读取跳过注释和字符串，区分注册名、事件及版本，不执行代码',()=>{
  const source='/* version: 1.8.0 */\n// pc.createScript("fake")\nthrow Error("never"); const s=\'pc.createScript("fake2")\'; pc.createScript("real"); app.on("wave",fn);';
  const result=inspectJs(source);
  expect(result.calls.map(c=>c.name)).toEqual(['real']);
  expect(result.version).toBe('1.8.0');expect(result.events).toContain('wave');
});
test('不同目录和文件名优先按实际注册复用，未解析的改名脚本也不重复创建',async()=>{
  const f=fixture(),old=f.add('custom-look.js',sources.blinkEyes+'\n// team');
  f.add('BlinkEyes.js','pc.createScript("other")');
  const report=await f.service.inspect(state,true);
  expect(report.rows.blinkEyes.id).toBe(old.data.id);
  expect(report.rows.blinkEyes.candidates.length).toBe(2);
  expect(report.rows.blinkEyes.builtin).toBe(false);
  old.data.data.scripts={};
  expect((await f.service.ensure(state,['blinkEyes'])).rows.blinkEyes.ready).toBe(true);
  expect(f.log).toEqual([]);
});
test('名称碰撞时即便 Editor 索引返回首项也禁止挂载，比较源码、属性和场景引用',async()=>{
  const f=fixture(),first=f.add('BlinkEyes.js',sources.blinkEyes);
  const second=f.add('different.js',sources.blinkEyes+'\napp.on("talk", fn);');
  second.data.data.scripts.blinkEyes.attributes.blinkDelay.default=.1;
  const template=f.add('Demo','','template');
  template.data.data.entities={m:{components:{script:{scripts:{blinkEyes:{}}}}}};
  f.other.entities={m:{components:{script:{scripts:{blinkEyes:{}}}}}};
  const report=await f.service.inspect(state,true),r=report.rows.blinkEyes;
  expect(r.code).toBe('duplicate');expect(r.references).toHaveLength(2);
  expect(differences(r).map(l=>l[0])).toEqual(['blinkDelay','事件监听']);
  await expect(f.service.ensure(state,['blinkEyes'])).rejects.toThrow('注册名冲突');
  expect(f.log).toEqual([]);
  const prior=second.text,choice=f.service.changePlan(report,'blinkEyes','keep',first.data.id);
  const backups=await f.service.apply(state,choice);
  expect(f.db.get(backups[0]).text).toBe(prior);
  expect(f.service.status('blinkEyes').id).toBe(first.data.id);
  expect(second.data.preload).toBe(false);expect(second.text).toContain('ctArchived_');
  expect(f.log).toEqual(['backup','write '+second.data.id]);
});
test('同内容也不默选，直接 ID 引用、多注册文件、场景检查失败均不允许隔离',async()=>{
  for(const mode of ['id','multi','partial']){
    const f=fixture(),first=f.add('x.js',sources.blinkEyes),other=f.add('y.js',sources.blinkEyes+(mode==='multi'?'\npc.createScript("second");':''));
    if(mode==='id')f.other.entities.x={components:{script:{scripts:{third:{attributes:{source:other.data.id}}}}}};
    if(mode==='partial')f.partial();
    const snapshot=await f.service.inspect(state,true);
    expect(snapshot.rows.blinkEyes.ready).toBe(false);
    expect(()=>f.service.changePlan(snapshot,'blinkEyes','keep',first.data.id)).toThrow();
    expect(f.log).toEqual([]);
  }
});
test('备份升级回读，失败时恢复原源码，不覆盖并发修改',async()=>{
  for(const outcome of ['ok','parse','race','scene','backup']){
    const f=fixture(),old=f.add('team.js','pc.createScript("ctAnimVariants");'),prior=old.text;
    old.data.data.scripts.ctAnimVariants.attributes={};
    const report=await f.service.inspect(state,true);
    expect(report.rows.ctAnimVariants.code).toBe('incompatible');
    const plan=f.service.changePlan(report,'ctAnimVariants','upgrade',old.data.id);
    if(outcome==='parse')f.breakParse();
    if(outcome==='race')old.text+='//edit';
    if(outcome==='scene')f.switch();
    if(outcome==='backup')f.g.assets.createText=async()=>f.add('bad.txt','bad','text');
    if(outcome==='ok'){
      const [id]=await f.service.apply(state,plan);
      expect(f.db.get(id).text).toBe(prior);expect(old.text).toBe(sources.ctAnimVariants);
    } else {
      await expect(f.service.apply(state,plan)).rejects.toThrow();
      expect(old.text).toBe(outcome==='race'?prior+'//edit':prior);
      if(outcome!=='parse')expect(f.log.filter(s=>s.startsWith('write'))).toHaveLength(0);
    }
  }
});
test('一键补齐所需扩展，重复执行复用，生成中变更版本时停止',async()=>{
  const f=fixture(),required=['ctAnimVariants','ctMouthDriver','blinkEyes'];
  const result=await f.service.ensure(state,required);
  const pin=f.service.pin(result,required);
  await f.service.ensure(state,required);
  expect(f.log).toEqual(['folder','script','script','script']);
  pin();f.db.get(result.rows.blinkEyes.id).data.file.hash='changed';
  expect(pin).toThrow('脚本注册');
});
test('团队运行库从本地文件补齐，检查所有注册名，缺项或重复均阻止上传',async()=>{
  const f=fixture();
  const file=names=>({name:'tiny.js',text:async()=>names.map(n=>'pc.createScript("'+n+'");').join('\n')});
  const required=driverNames.slice(0,3);
  await expect(f.service.installRuntime(state,file(['sdsAssistant']),required)).rejects.toThrow('未提供');
  const first=f.add('misc.js','pc.createScript("extra")');
  await expect(f.service.installRuntime(state,file([...required,'extra']),required)).rejects.toThrow('重复注册');
  expect(f.log).toEqual([]);
  await f.service.installRuntime(state,file(required),required);
  expect(f.service.status('sdsAssistant').ready).toBe(true);
  expect(f.log).toEqual(['folder','script']);expect(first.text).toContain('extra');
});
const runtimeFile=(suffix='')=>({name:'tiny.js',text:async()=>
  Object.keys(coreScripts()).map(n=>'pc.createScript("'+n+'");').join('\n')+suffix});
test('属性类型错误只回滚本次导入，同名正确版本可立即重试',async()=>{
  const f=fixture(),old=f.add('other.js','pc.createScript("other")');
  const load=file=>f.service.installRuntime(state,file,Object.keys(coreScripts()));
  await expect(load(runtimeFile('// incompatible'))).rejects.toThrow('walkSpeed');
  expect(f.g.assets.list()).toEqual([old]);
  expect(f.service.status('sdsAssistant').ready).toBe(false);
  await load(runtimeFile());
  expect(f.service.status('sdsAssistant').ready).toBe(true);
  expect(f.db.get(old.data.id)).toBe(old);
});
test('运行库解析失败时保留已有 Scripts 目录，清理失败需报告残留资产 ID',async()=>{
  const f=fixture(),dir=f.add('Scripts','','folder',[]);
  f.breakParse();
  await expect(f.service.installRuntime(state,runtimeFile(),['sdsAssistant'])).rejects.toThrow('解析失败');
  expect(f.g.assets.list()).toEqual([dir]);
  f.g.assets.delete=async()=>{};
  await expect(f.service.installRuntime(state,runtimeFile('// incompatible'),['sdsAssistant'])).rejects.toThrow(/清理.*#103/);
  expect(f.db.get(103).get('preload')).toBe(false);
});
test('导入回滚不删除同时加入 Scripts 的其他资源或非空目录',async()=>{
  const f=fixture(),upload=f.g.assets.upload;
  f.g.assets.upload=async o=>{const a=await upload(o);f.add('keep.txt','','text',[o.folder.get('id')]);return a;};
  await expect(f.service.installRuntime(state,runtimeFile('// incompatible'),['sdsAssistant'])).rejects.toThrow('walkSpeed');
  expect(f.g.assets.list().map(a=>a.get('name'))).toEqual(['Scripts','keep.txt']);
});
test('关闭导入窗口仍会回滚，脚本被他人修改时保留并提示人工核对',async()=>{
  const f=fixture(),upload=f.g.assets.upload;
  let cancelled=false;
  f.g.assets.upload=async o=>{const a=await upload(o);cancelled=true;return a;};
  await expect(f.service.installRuntime({...state,cancelled:()=>cancelled},runtimeFile(),['sdsAssistant'])).rejects.toThrow('重新扫描');
  expect(f.db.size).toBe(0);
  f.g.assets.upload=async o=>{
    const a=await upload(o),get=a.get;
    a.get=k=>k==='file.hash'&&get('data.scripts.sdsAssistant')?'edited':get(k);
    return a;
  };
  await expect(f.service.installRuntime(state,runtimeFile(),['sdsAssistant'])).rejects.toThrow('脚本已被修改');
  expect(f.g.assets.list().map(a=>a.get('name'))).toEqual(['Scripts','tiny.js']);
});
test('生成回读拒绝名称顺序、脚本开关、普通属性、实体引用和动画引用错误',()=>{
  const data=components({rows:mapping([{name:'idle',id:7}]),lip:true,modelId:2,params:defaults},3,'model',()=>({}));
  verifyModel(data,data,'model');
  for(const change of [c=>c.script.order.reverse(),c=>c.script.scripts.sdsAudioPlayer.enabled=false,
    c=>c.script.scripts.sdsAssistant.attributes.walkSpeed=99,c=>c.script.scripts.sdsLipSync.attributes.fallbackAudioPlayerEntity='wrong',
    c=>c.anim.animationAssets['Base:idle'].asset=880]){
    const wrong=structuredClone(data);change(wrong);
    expect(()=>verifyModel(wrong,data,'model')).toThrow('回读不一致');
  }
  expect(problems('sdsLipSync',{attributes:{}}).length).toBeGreaterThan(0);
});
test('同名但注册其他脚本不覆盖，伪装的注释和动态注册不会被误安装',async()=>{
  const f=fixture(),other=f.add('BlinkEyes.js','pc.createScript("other")');
  await expect(f.service.ensure(state,['blinkEyes'])).rejects.toThrow('文件名已占用');
  expect(other.text).toBe('pc.createScript("other")');
  const g=fixture();g.add('dynamic.js','pc.createScript(name)');
  await expect(g.service.ensure(state,['ctAnimVariants'])).rejects.toThrow('无法识别');
  expect(g.log).toEqual([]);
});
test('预加载需确认，确认前文件或引用变化会阻止处理',async()=>{
  const f=fixture(),a=f.add('BlinkEyes.js',sources.blinkEyes);
  a.data.preload=false;
  const first=f.service.inventory();
  expect(first.rows.blinkEyes.code).toBe('preload');
  await expect(f.service.ensure(state,['blinkEyes'])).rejects.toThrow('未开启预加载');
  await f.service.repairMetadata(state,'blinkEyes',a.data.id,first.signature);
  expect(f.service.status('blinkEyes').ready).toBe(true);
  const b=f.add('Other.js',sources.blinkEyes);
  const plan=f.service.changePlan(await f.service.inspect(state,true),'blinkEyes','keep',a.data.id);
  f.other.entities.a={components:{script:{scripts:{blinkEyes:{}}}}};
  await expect(f.service.apply(state,plan)).rejects.toThrow('引用已改变');
  expect(b.data.preload).toBe(true);expect(f.log).toEqual([]);
});
test('其他脚本按 ID 加载文件时不可隔离，内置与项目版本信息分开',async()=>{
  const f=fixture(),a=f.add('BlinkEyes.js',sources.blinkEyes),b=f.add('Second.js',sources.blinkEyes);
  f.add('loader.js','app.assets.get('+b.data.id+');');
  const r=await f.service.inspect(state,true);
  expect(()=>f.service.changePlan(r,'blinkEyes','keep',a.data.id)).toThrow('直接 ID 引用');
  const version=inspectJs('/* version: 1.8.0 */ console.log("use tiny-runtime v0.10.10")');
  expect(version.version).toBe('1.8.0');expect(version.runtimeVersion).toBe('0.10.10');
});
test('选择保留项目定制版本不覆盖其源码，其余同名脚本可整体回退',async()=>{
  const f=fixture(),a=f.add('Custom.js',sources.blinkEyes+'\n// custom');
  const b=f.add('Copy1.js',sources.blinkEyes),c=f.add('Copy2.js',sources.blinkEyes);
  const plan=f.service.changePlan(await f.service.inspect(state,true),'blinkEyes','keep',a.data.id);
  const write=f.io.write;
  f.io.write=async(file,text)=>{await write(file,text);if(file===c && text.includes('ctArchived_'))f.breakParse();};
  await expect(f.service.apply(state,plan)).rejects.toThrow('已恢复');
  for(const copy of [b,c]){
    expect(copy.text).toBe(sources.blinkEyes);expect(copy.data.preload).toBe(true);
    expect(Object.keys(copy.get('data.scripts'))).toEqual(['blinkEyes']);
  }
  expect(a.text).toEndWith('// custom');
});

test('标准工程眨眼原版按源码哈希识别并复用，保留重复注册保护',async()=>{
  const f=fixture();
  const a=f.add('standard-eye.js',sources.blinkEyes+'\n// original fixture');
  a.data.file.hash='55818d397def01653c5cf3771107ac07';
  const info=await f.service.ensure(state,['blinkEyes']);
  expect(info.rows.blinkEyes.message).toBe('标准工程原版');
  expect(f.log).toEqual([]);
  f.add('BlinkEyes.js',sources.blinkEyes);
  await expect(f.service.ensure(state,['blinkEyes'])).rejects.toThrow('注册名冲突');
});
