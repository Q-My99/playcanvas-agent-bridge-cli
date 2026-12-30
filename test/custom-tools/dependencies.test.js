import {test,expect} from 'bun:test';
import {editorFiles,scriptService} from '../../plugins/custom-tools/src/script-service.js';
import {dependencyView,dependencyScope} from '../../plugins/custom-tools/src/dependency-view.js';
import {driverNames,differences,inspectJs,problems,sources,updateNotices,labStatus} from '../../plugins/custom-tools/src/script-index.js';
import {verifyModel} from '../../plugins/custom-tools/src/verify.js';
import {coreScripts} from './script-fixture.js';
import {components,defaults,mapping} from '../../plugins/custom-tools/src/core.js';

const state={context:'test'};
const oldVariant=sources.ctAnimVariants.split('\n').filter(line=>!line.includes("attributes.add('faceCamera'")).join('\n');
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
    if(m.ctAnimVariants&&a.text===oldVariant)delete m.ctAnimVariants.attributes.faceCamera;
    if(a.text.endsWith('// incompatible'))m.sdsAssistant.attributes.walkSpeed.type='string';
  }
  const io={
    read:async a=>a.text,
    write:async(a,text)=>{log.push('write '+a.data.id);a.text=text;a.data.file.hash=String(++tick);}
  };
  g.entities={list:()=>[]};
  const inside=folder=>folder?[...folder.get('path'),folder.get('id')]:[];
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
    createFolder:async({name,folder})=>{log.push('folder');return add(name,'','folder',inside(folder));},
    createScript:async({filename,text,folder})=>{log.push('script');return add(filename,text,'script',inside(folder));},
    createText:async({name,text,folder})=>{log.push('backup');return add(name,text,'text',inside(folder));}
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
  return {add,log,service,other,db,io,g,editor,breakParse:()=>broken=true,partial:()=>partial=true,switch:()=>active='other'};
}

test('导入同名脚本后识别新旧元数据错位，解析完再恢复面向相机能力',async()=>{
  for(const forward of [true,false]){
    const f=fixture(),script=f.add('renamed.js',forward?oldVariant:sources.ctAnimVariants);
    await f.io.write(script,forward?sources.ctAnimVariants:oldVariant);
    const report=await f.service.inspect(state);
    expect(report.rows.ctAnimVariants.code).toBe('stale');
    expect(report.rows.ctAnimVariants.canFaceCamera).toBe(false);
    await f.service.repairMetadata(state,'ctAnimVariants',script.data.id,report.signature);
    expect(f.service.status('ctAnimVariants')).toMatchObject({ready:true,canFaceCamera:forward,id:script.data.id});
  }
});
test('旧版原位升级等待解析回调后的属性同步，保留原 ID、实例动画和口型引用',async()=>{
  const f=fixture(),script=f.add('old-location.js',oldVariant);
  const before={script:{order:['ctAnimVariants','sdsLipSync'],scripts:{
    ctAnimVariants:{attributes:{targetWait:'wave',overrideEnabled:true}},
    sdsLipSync:{attributes:{fallbackAudioPlayerEntity:'self'}}
  }},anim:{stateGraphAsset:7,animationAssets:{'Base:wave':{asset:13}}}};
  f.other.entities.self={components:structuredClone(before)};
  const call=f.editor.call;
  f.editor.call=(k,a,b)=>{
    if(k!=='scripts:parse')return call(k,a,b);
    b(null,{});setTimeout(()=>call(k,a,()=>{}),20);
  };
  const r=await f.service.inspect(state,true);
  const [backup]=await f.service.apply(state,f.service.changePlan(r,'ctAnimVariants','upgrade',script.data.id));
  expect(f.service.status('ctAnimVariants')).toMatchObject({id:script.data.id,builtin:true,canFaceCamera:true,ready:true});
  expect(f.db.get(backup).text).toBe(oldVariant);
  expect(f.other.entities.self.components).toEqual(before);
  expect(f.g.assets.list().filter(a=>a.get('type')==='script')).toHaveLength(1);
});
test('重复注册时已有角色使用转向功能，不能保留不支持它的旧脚本',async()=>{
  const f=fixture(),old=f.add('legacy.js',oldVariant),current=f.add('ctAnimVariants.js',sources.ctAnimVariants);
  f.other.entities.x={components:{script:{scripts:{ctAnimVariants:{attributes:{faceCamera:true}}}}}};
  const r=await f.service.inspect(state,true);
  expect(()=>f.service.changePlan(r,'ctAnimVariants','keep',old.data.id)).toThrow('面向相机');
  expect(()=>f.service.changePlan(r,'ctAnimVariants','keep',current.data.id)).not.toThrow();
  expect(f.log).toEqual([]);
});
test('当前场景设置中的直接引用禁止隔离，隔离过程中出现引用须回滚',async()=>{
  for(const during of [false,true]){
    const f=fixture(),a=f.add('main.js',sources.ctAnimVariants),b=f.add('new.js',oldVariant);
    const settings={};f.g.realtime={scenes:{current:{data:{settings}}}};
    if(!during)settings.provider=b.data.id;
    const plan=()=>f.service.inspect(state,true).then(r=>f.service.changePlan(r,'ctAnimVariants','keep',a.data.id));
    if(!during){await expect(plan()).rejects.toThrow('引用');continue;}
    const write=f.io.write;f.io.write=async(o,text)=>{await write(o,text);settings.provider=b.data.id;};
    await expect(f.service.apply(state,await plan())).rejects.toThrow('引用');
    expect(b.text).toBe(oldVariant);expect(b.get('preload')).toBe(true);
  }
});
test('备份失效、已被替换或误开启预加载不得升级',async()=>{
  for(const fault of ['removed','enabled','replaced']){
    const f=fixture(),a=f.add('old.js',oldVariant),create=f.g.assets.createText;
    f.g.assets.createText=async options=>{
      const b=await create(options);
      if(fault==='enabled')b.data.preload=true;
      else if(fault==='removed')f.db.delete(b.data.id);
      else f.db.set(b.data.id,{...b});
      return b;
    };
    const plan=f.service.changePlan(await f.service.inspect(state,true),'ctAnimVariants','upgrade',a.data.id);
    await expect(f.service.apply(state,plan)).rejects.toThrow('备份');
    expect(a.text).toBe(oldVariant);expect(f.log).toEqual(['folder','folder','folder','backup']);
  }
});
test('动态注册与类脚本不会被额外创建或当作独立经典脚本改写',async()=>{
  const f=fixture();
  f.add('multi.js','pc.createScript("other");pc.createScript(dynamicName);');
  await expect(f.service.ensure(state,['ctAnimVariants'])).rejects.toThrow('无法识别');
  expect(f.log).toEqual([]);
  const g=fixture(),a=g.add('class.js','pc.registerScript(Other,"ctAnimVariants")');
  const r=await g.service.inspect(state,true);
  expect(()=>g.service.changePlan(r,'ctAnimVariants','upgrade',a.data.id)).toThrow();
});
test('TXT 备份回读支持存储跳转，脚本读写不跟随，保留 BOM 且不携带跨站凭据',async()=>{
  const f=fixture(),a=f.add('ctHumanTest.js',sources.ctHumanTest);
  const backup=f.add('CTBackup_ctHumanTest_101_100.txt','old','text');
  const requests=[],original=globalThis.fetch,io=editorFiles(f.g);
  globalThis.fetch=async(url,options)=>{
    requests.push([url,options]);
    if(url.includes('/102/')&&options.redirect!=='follow')throw TypeError('Failed to fetch');
    return new Response(options.method==='PUT'?'{}':'\uFEFF原始内容\r\n');
  };
  try{
    expect(await io.read(backup)).toBe('\uFEFF原始内容\r\n');
    await io.read(a);await io.write(a,'new');
    expect(requests.map(([,r])=>r.redirect)).toEqual(['follow','error','error']);
    expect(requests[0][0]).toBe('/api/assets/102/file/CTBackup_ctHumanTest_101_100.txt?branchId=main');
    expect(requests[0][1]).toMatchObject({credentials:'same-origin',referrerPolicy:'no-referrer',cache:'no-store'});
    expect(requests[0][1].body).toBeUndefined();
    expect(requests[2][1].method).toBe('PUT');
  }finally{globalThis.fetch=original;}
});
test('回读备份失败时保留原脚本，重试复用同版本同目录的已核验备份',async()=>{
  const f=fixture(),original="pc.createScript('ctHumanTest');",a=f.add('ctHumanTest.js',original);
  const plan=async()=>f.service.changePlan(await f.service.inspect(state,true),'ctHumanTest','upgrade',a.data.id);
  const create=f.g.assets.createText,read=f.io.read;
  let previous;
  f.g.assets.createText=async options=>{
    previous=await create(options);
    previous.data.file.hash=a.get('file.hash');
    return previous;
  };
  f.io.read=async asset=>{if(asset===previous)throw TypeError('Failed to fetch');return read(asset);};
  await expect(f.service.apply(state,await plan())).rejects.toThrow(/备份.*105.*原脚本未修改/);
  expect(f.log).toEqual(['folder','folder','folder','backup']);expect(a.text).toBe(original);
  expect(previous.get('path').map(id=>f.db.get(id).get('name'))).toEqual(['Scripts','Tools','Backups']);
  f.io.read=read;
  const saved=await f.service.apply(state,await plan());
  expect(saved).toEqual([previous.data.id]);
  expect(f.log).toEqual(['folder','folder','folder','backup','write 101']);
  expect(previous.text).toBe(original);
  expect(a.text).toBe(sources.ctHumanTest);
});
test('仅复用最新且同来源的备份，错误内容、移动和改名必须拦截写入',async()=>{
  for(const fault of ['ok','mismatch','move','rename']){
    const f=fixture(),a=f.add('old.js',oldVariant);
    const backup=(name,path=[1])=>{
      const b=f.add(name,a.text,'text',path);b.data.file.hash=a.data.file.hash;return b;
    };
    backup('CTBackup_ctAnimVariants_101_200.txt');
    const current=backup('CTBackup_ctAnimVariants_101_300.txt');
    backup('CTBackup_ctAnimVariants_101_100.txt');
    backup('CTBackup_ctAnimVariants_101_400.txt',[200]);
    backup('CTBackup_ctAnimVariants_101_500.txt').data.preload=true;
    backup('CTBackup_ctAnimVariants_101_600.txt').data.file.hash='unrelated';
    backup('CTBackup_ctAnimVariants_101_700_modified.txt');
    backup('CTBackup_ctAnimVariants_102_800.txt');
    const plan=f.service.changePlan(await f.service.inspect(state,true),'ctAnimVariants','upgrade',101);
    const read=f.io.read;let checked=false;
    f.io.read=async b=>{
      if(b===current){
        checked=true;
        if(fault==='mismatch')return 'changed';
        if(fault==='move')b.data.path=[99];
        if(fault==='rename')b.data.name='edited.txt';
      }
      return read(b);
    };
    if(fault==='ok')expect(await f.service.apply(state,plan)).toEqual([current.data.id]);
    else await expect(f.service.apply(state,plan)).rejects.toThrow('备份');
    expect(checked).toBe(true);
    expect(f.log).toEqual(fault==='ok'?['write 101']:[]);
  }
});
test('首次创建测试台后读取真实注册状态，后续构建不重复安装',async()=>{
  const f=fixture();
  const id=await f.service.ensureLab(state,sources.ctHumanTest);
  expect(await f.service.ensureLab(state,sources.ctHumanTest)).toBe(id);
  expect(f.log).toEqual(['folder','folder','script']);
  expect(f.db.get(id).get('path').map(i=>f.db.get(i).get('name'))).toEqual(['Scripts','Tools']);
});

function legacyFiles(){
  const f=fixture();
  const root=f.add('Scripts','','folder',[]),base=[root.data.id];
  const nested=f.add('Scripts','','folder',[800]);
  const driver=f.add('ctAnimVariants.js',oldVariant,'script',base);
  driver.data.file.hash='5e747df3e05b33457044d1b3156ad3ad';
  const mouth=f.add('ctMouthDriver.js',sources.ctMouthDriver,'script',[800,nested.data.id]);
  const backup=f.add('CTBackup_ctAnimVariants_'+driver.data.id+'_123.txt','older','text',base);
  const team=f.add('tiny-allinone.js',"pc.createScript('sdsAssistant');",'script',base);
  const blink=f.add('BlinkEyes.js',sources.blinkEyes+'\n// project version','script',base);
  blink.data.file.hash='55818d397def01653c5cf3771107ac07';
  const custom=f.add('ctExplainOnSpeech.js',sources.ctExplainOnSpeech+'\n// custom','script',base);
  const business=f.add('procedureController.js',"pc.createScript('procedureController');",'script',base);
  const lookalike=f.add('CTBackup_business_111_123.txt','x','text',base);
  const call=f.editor.call;
  f.editor.call=(method,items,dest)=>{
    if(method!=='assets:fs:move')return call(method,items,dest);
    for(const a of items){
      f.log.push('move '+a.get('id'));
      a.set('path',[...dest.get('path'),dest.get('id')]);
    }
    return null;
  };
  return {...f,root,base,driver,mouth,backup,team,blink,custom,business,lookalike};
}

test('检测只列出内置脚本和历史备份，归类保留 ID、内容和注册，二次无操作',async()=>{
  const f=legacyFiles(),before=structuredClone(f.driver.data);
  const report=await f.service.inspect(state,true);
  const plan=f.service.layout(report);
  expect(plan.moves.map(x=>x.id)).toEqual([f.driver.data.id,f.mouth.data.id,f.backup.data.id]);
  expect(f.log).toEqual([]);
  const done=await f.service.organize(state);
  expect(done.moved).toEqual(plan.moves.map(x=>x.id));
  const route=a=>a.get('path').map(id=>f.db.get(id).get('name')).join('/');
  expect(route(f.driver)).toBe('Scripts/Tools');
  expect(route(f.mouth)).toBe('Scripts/Tools');
  expect(route(f.backup)).toBe('Scripts/Tools/Backups');
  for(const a of [f.team,f.blink,f.custom,f.business,f.lookalike])expect(a.get('path')).toEqual(f.base);
  expect({...f.driver.data,path:f.base}).toEqual(before);
  expect(f.service.status('ctAnimVariants').id).toBe(f.driver.data.id);
  const n=f.log.length;
  expect((await f.service.organize(state)).moved).toEqual([]);
  expect(f.log).toHaveLength(n);
});

test('归类时遇到文件占位、重复目录、同名脚本或只读权限，保留原位置',async()=>{
  for(const mode of ['file','case','duplicate','registration','occupied','readonly']){
    const f=legacyFiles();
    if(mode==='file')f.add('Tools','','text',f.base);
    if(mode==='case')f.add('tools','','folder',f.base);
    if(mode==='duplicate'){f.add('Tools','','folder',f.base);f.add('Tools','','folder',f.base);}
    if(mode==='registration')f.add('duplicate.js',sources.ctAnimVariants,'script',[800]);
    if(mode==='occupied'){
      const target=f.add('Tools','','folder',f.base);
      f.add('CtAnimVariants.js','','text',[...f.base,target.data.id]);
    }
    if(mode==='readonly'){
      f.editor.call=()=>false;
      await expect(f.service.organize(state)).rejects.toThrow('权限');
      expect(f.log).toEqual([]);
    }else{
      const result=await f.service.organize(state);
      if(mode!=='registration')expect(result.issues.length).toBeGreaterThan(0);
    }
    expect(f.driver.data.path).toEqual(f.base);
  }
});

test('迁移过的同版本 TXT 可在下次升级时复用，无需重复新建',async()=>{
  const f=legacyFiles();
  f.backup.text=f.driver.text;f.backup.data.file.hash=f.driver.data.file.hash;
  await f.service.organize(state);
  const r=await f.service.inspect(state,true);
  const plan=f.service.changePlan(r,'ctAnimVariants','upgrade',f.driver.data.id);
  expect(plan.changes[0].backupId).toBe(f.backup.data.id);
  expect(await f.service.apply(state,plan)).toEqual([f.backup.data.id]);
  expect(f.log).not.toContain('backup');
});

test('自动补齐其他工具依赖后同时归类旧脚本及历史备份，普通复查不再移动',async()=>{
  const f=legacyFiles();
  const result=await f.service.ensure(state,['ctHumanTest']);
  const lab=f.db.get(result.rows.ctHumanTest.id),tools=lab.get('path').at(-1);
  expect(f.db.get(tools).get('name')).toBe('Tools');
  expect(f.driver.get('path').at(-1)).toBe(tools);
  expect(f.mouth.get('path').at(-1)).toBe(tools);
  expect(f.backup.get('path').at(-2)).toBe(tools);
  expect(f.db.get(f.backup.get('path').at(-1)).get('name')).toBe('Backups');
  expect(f.team.get('path')).toEqual(f.base);
  const before=f.log.slice();
  await f.service.ensure(state,['ctHumanTest']);
  expect(f.log).toEqual(before);
});

test('归类等待期间脚本被编辑或目标目录被替换时停止，不删除和覆盖资源',async()=>{
  for(const kind of ['edit','replace','denied','switch']){
    const f=legacyFiles(),call=f.editor.call;
    f.editor.call=(name,group,dir)=>{
      if(name!=='assets:fs:move')return call(name,group,dir);
      if(kind==='edit')group[0].data.file.hash='user-edit';
      if(kind==='replace')f.db.set(dir.data.id,{...dir});
      if(kind==='switch')f.switch();
      if(kind==='denied')return 'denied';
    };
    await expect(f.service.organize(state)).rejects.toThrow(/变化|失败/);
    expect(f.driver.data.path).toEqual(f.base);
    expect(f.log).not.toContain('delete '+f.driver.data.id);
  }
});

test('旧测试台须显式备份升级，保留资产 ID，升级后直接复用',async()=>{
  const f=fixture(),original="pc.createScript('ctHumanTest');",a=f.add('ctHumanTest.js',original);
  await expect(f.service.ensureLab(state,sources.ctHumanTest)).rejects.toMatchObject({labIssue:{id:a.data.id,kind:'update'}});
  expect(f.log).toEqual([]);
  const report=await f.service.inspect(state,true);
  expect(report.rows.ctHumanTest.ready).toBe(true);
  expect(updateNotices(report).map(n=>n.label)).toEqual(['构建前需更新']);
  const plan=f.service.changePlan(report,'ctHumanTest','upgrade',a.data.id);
  const [backup]=await f.service.apply(state,plan);
  expect(f.db.get(backup).text).toBe(original);
  expect(a.text).toBe(sources.ctHumanTest);
  expect(await f.service.ensureLab(state,sources.ctHumanTest)).toBe(a.data.id);
  expect(updateNotices(await f.service.inspect(state,true))).toEqual([]);
});

test('只读版本检查只读取指定扩展，区分测试场景更新和可选升级，不影响原有生成',async()=>{
  const f=fixture(),read=[],get=f.io.read;
  f.add('team.js','pc.createScript("team");');
  f.add('v.js',oldVariant);
  f.add('lab.js',"pc.createScript('ctHumanTest');");
  f.io.read=async a=>{read.push(a.get('name'));return get(a);};
  const r=await f.service.inspect(state,false,true);
  expect(read.sort()).toEqual(['lab.js','v.js']);
  expect(updateNotices(r).map(n=>n.kind)).toEqual(['update','optional']);
  expect(updateNotices(r,true).map(n=>n.label)).toEqual(['构建前需更新','当前设置需更新']);
  expect(r.rows.ctAnimVariants.ready).toBe(true);
  expect(f.log).toEqual([]);
  expect(labStatus((await fixture().service.inspect(state,true)).rows.ctHumanTest).kind).toBe('install');
});

test('依赖注入按三个工具隔离必需脚本、缺项与版本提示，共用注册只安装一次',async()=>{
  const f=fixture();
  const report=await f.service.inspect(state,true);
  const scopes=['generate','tune','test'].map(k=>dependencyScope(report,state,k));
  const names=s=>s.rows.map(r=>r.name);
  expect(names(scopes[0])).not.toContain('ctHumanTest');
  expect(names(scopes[1])).not.toContain('ctHumanTest');
  expect(names(scopes[1])).not.toContain('blinkEyes');
  expect(names(scopes[2])).toContain('ctAnimVariants');
  expect(scopes[2].needed).toEqual(['ctHumanTest']);
  expect(scopes[2].problems.map(r=>r.name)).toEqual(['ctHumanTest']);
  await f.service.ensure(state,scopes[2].needed);
  expect(f.service.status('ctAnimVariants').code).toBe('missing');
  const lab=f.service.status('ctHumanTest').id;
  await f.service.ensure(state,['ctAnimVariants']);
  const after=await f.service.inspect(state,true);
  expect(after.rows.ctHumanTest.id).toBe(lab);
  expect(new Set(['generate','tune','test'].map(k=>dependencyScope(after,state,k).rows.find(r=>r.name==='ctAnimVariants').id)).size).toBe(1);
  expect(f.log.filter(x=>x==='script')).toHaveLength(2);
});

async function allTools(f){
  const r=await f.service.inspect(state,true);
  return f.service.batchPlan(r,['generate','tune','test'].flatMap(key=>dependencyScope(r,state,key).needed));
}
function twoLegacyTools(){
  const f=legacyFiles(),lab=f.add('ctHumanTest.js',"pc.createScript('ctHumanTest');");
  lab.data.file.hash='3152b68c917b85ca42372fdd03b4ebc4';
  f.other.entities.actor={components:{script:{scripts:{ctAnimVariants:{attributes:{targetWait:'wave'}}}}}};
  return {...f,lab};
}
test('全部更新按注册名去重，先备份全部旧脚本，再保留各自 ID 和角色引用，复查无写入',async()=>{
  const f=twoLegacyTools(),actor=structuredClone(f.other.entities.actor);
  const plan=await allTools(f);
  expect(plan.items.map(i=>[i.action,i.name,i.id])).toEqual([
    ['upgrade','ctHumanTest',f.lab.data.id],['upgrade','ctAnimVariants',f.driver.data.id]]);
  expect(plan.items[1].refs).toContain('场景 Other #2');
  expect(plan.manual.join(' ')).toContain('sdsAudioPlayer');
  expect(f.log).toEqual([]);
  const saved=await f.service.apply(state,plan);
  expect(saved.map(id=>f.db.get(id).text)).toEqual(["pc.createScript('ctHumanTest');",oldVariant]);
  expect(f.log.filter(v=>v!=='folder')).toEqual(['backup','backup','write '+f.lab.data.id,'write '+f.driver.data.id]);
  for(const {name,id} of plan.items)expect(f.service.status(name)).toMatchObject({ready:true,builtin:true,id});
  expect(f.other.entities.actor).toEqual(actor);
  expect(f.custom.text).toContain('// custom');
  expect(f.blink.text).toContain('// project version');
  const after=await allTools(f),log=f.log.slice();
  expect(after.items).toEqual([]);
  expect(await f.service.apply(state,after)).toEqual([]);
  expect(f.log).toEqual(log);
});
test('批量补齐必需和已挂载脚本，跳过只在源码查询的可选项，解析和修复元数据不覆盖源码',async()=>{
  const f=fixture();
  const mouth=f.add('mouth.js',sources.ctMouthDriver),anim=f.add('anim.js',sources.ctAnimVariants);
  mouth.data.data.scripts={};
  delete anim.get('data.scripts.ctAnimVariants.attributes').faceCamera;
  const lab=f.add('lab.js',sources.ctHumanTest);lab.data.preload=false;
  f.other.entities.actor={components:{script:{scripts:{blinkEyes:{attributes:{}}}}}};
  f.add('optional.js',"if(entity.script.ctExplainOnSpeech){}");
  const plan=await allTools(f);
  expect(plan.items.map(i=>[i.action,i.name])).toEqual([['install','blinkEyes'],['parse','ctMouthDriver'],
    ['repair','ctHumanTest'],['repair','ctAnimVariants']]);
  await f.service.apply(state,plan);
  expect(f.log.filter(x=>x!=='folder')).toEqual(['script']);
  expect(f.service.status('ctExplainOnSpeech').code).toBe('missing');
  expect(f.service.status('ctAnimVariants').canFaceCamera).toBe(true);
  expect(lab.data.preload).toBe(true);
  expect((await allTools(f)).items).toEqual([]);
});
test('仍可用的已知旧版也在所属工具提示，一份动作控制只算一次，标准工程原版不批量覆盖',async()=>{
  const f=fixture();
  f.add('team.js',"pc.createScript('sdsAssistant');pc.createScript('sdsAudioPlayer');");
  f.add('ctHumanTest.js',sources.ctHumanTest);
  const eyes=f.add('BlinkEyes.js',sources.blinkEyes+'// previous');
  eyes.data.file.hash='52640b070bd7879b7bf7b3718c3f1307';
  const anim=f.add('ctAnimVariants.js',sources.ctAnimVariants+'// previous');
  anim.data.file.hash='ef18bd18d63271fe4af31087548bce91';
  const r=await f.service.inspect(state,true);
  expect(r.rows.ctAnimVariants.canFaceCamera).toBe(true);
  expect(['generate','tune','test'].map(key=>dependencyScope(r,state,key).problems.length)).toEqual([2,1,2]);
  expect(dependencyScope(r,state).notices.find(n=>n.row.name==='blinkEyes').reason).toContain('手 K');
  expect((await allTools(f)).items.map(i=>i.name)).toEqual(['blinkEyes','ctAnimVariants']);
  eyes.data.file.hash='55818d397def01653c5cf3771107ac07';
  expect((await allTools(f)).items.map(i=>i.name)).toEqual(['ctAnimVariants']);
});
test('批量确认不覆盖未知版本、Libs、额外属性或重复注册，安全缺项仍可注入',async()=>{
  for(const mode of ['custom','libs','extra','duplicate']){
    const f=legacyFiles();
    if(mode==='custom')f.driver.data.file.hash='custom';
    if(mode==='libs')f.driver.data.path=[f.add('Libs','','folder',[]).data.id];
    if(mode==='extra')f.driver.get('data.scripts.ctAnimVariants.attributes').team={type:'string'};
    if(mode==='duplicate')f.add('duplicate.js',sources.ctAnimVariants);
    const plan=await allTools(f);
    expect(plan.items.map(i=>i.name)).toEqual(['ctHumanTest']);
    expect(plan.manual.join(' ')).toContain('ctAnimVariants');
    await f.service.apply(state,plan);
    expect(f.service.status('ctHumanTest').ready).toBe(true);
    expect(f.driver.text).toBe(oldVariant);
    expect(f.log.filter(x=>x!=='folder')).toEqual(['script']);
  }
});
test('发生引用、权限或脚本变更及扫描不完整时，批量核对停止写入',async()=>{
  for(const mode of ['reference','permission','metadata','incomplete','branch','backup-reference']){
    const f=twoLegacyTools(),plan=await allTools(f),call=f.editor.call;
    const change=()=>{f.other.entities.other={script:{scripts:{ctHumanTest:{}}}};};
    if(mode==='reference')change();
    if(mode==='permission')f.editor.call=(k,...args)=>k==='permissions:write'?false:call(k,...args);
    if(mode==='metadata')f.driver.get('data.scripts.ctAnimVariants.attributes').flag={type:'boolean'};
    if(mode==='incomplete')f.partial();
    if(mode==='branch')f.switch();
    if(mode==='backup-reference'){
      const create=f.g.assets.createText;
      f.g.assets.createText=async options=>{change();return create(options);};
    }
    await expect(f.service.apply(state,plan)).rejects.toThrow();
    expect(f.log.filter(x=>x.startsWith('write')||x==='script')).toEqual([]);
    if(mode!=='backup-reference')expect(f.log).toEqual([]);
  }
});
test('第二个备份不可读时两个旧版均不写入，第二次解析失败则逆序恢复两份原脚本',async()=>{
  for(const mode of ['read','parse','concurrent']){
    const f=twoLegacyTools(),plan=await allTools(f),read=f.io.read,write=f.io.write;
    const original=f.lab.text;
    if(mode==='read')f.io.read=async a=>{
      if(a.data.name.startsWith('CTBackup_ctAnimVariants'))throw Error('offline');
      return read(a);
    };
    f.io.write=async(a,text)=>{
      await write(a,text);
      if(mode==='parse'&&text===sources.ctAnimVariants)f.breakParse();
      if(mode==='concurrent'&&text===sources.ctHumanTest){
        f.driver.data.file.hash='changed';f.driver.text='// unrelated edit';
      }
    };
    await expect(f.service.apply(state,plan)).rejects.toThrow(mode==='read'?'读取失败':mode==='parse'?'解析失败':'其他脚本有变化');
    expect(f.log.filter(x=>x.startsWith('write')).length).toBe(mode==='read'?0:mode==='parse'?4:2);
    expect(f.lab.text).toBe(original);
    expect(f.driver.text).toBe(mode==='concurrent'?'// unrelated edit':oldVariant);
  }
});

test('重名、读取失败、未开启预加载不误报旧版，也不建议直接覆盖',async()=>{
  for(const kind of ['duplicate','read','preload']){
    const f=fixture(),a=f.add('test.js',sources.ctHumanTest);
    if(kind==='duplicate')f.add('other.js',sources.ctHumanTest);
    if(kind==='preload')a.data.preload=false;
    if(kind==='read')f.io.read=async()=>{throw Error('unavailable');};
    const r=await f.service.inspect(state,true);
    expect(updateNotices(r).map(n=>n.kind)).toEqual(['check']);
    await expect(f.service.ensureLab(state,sources.ctHumanTest)).rejects.toMatchObject({labIssue:{kind:'check'}});
    expect(f.log).toEqual([]);
  }
});

test('从文件导入两个独立扩展时分别识别缺失、待解析、升级、复用及重复注册',async()=>{
  for(const name of ['ctAnimVariants','ctHumanTest']){
    const f=fixture(),text=sources[name];
    const decide=async()=>f.service.extensionPlan(await f.service.inspect(state,true),name,text);
    expect((await decide()).action).toBe('install');
    const a=f.add('team-renamed.js',name==='ctAnimVariants'?oldVariant:"pc.createScript('ctHumanTest');");
    const plan=await decide();
    expect(plan).toMatchObject({action:'upgrade',id:a.data.id});
    expect(f.log).toEqual([]);
    await f.service.apply(state,plan);
    expect(await decide()).toEqual({action:'reuse',id:a.data.id});
    a.data.data.scripts={};
    expect(await decide()).toEqual({action:'parse',id:a.data.id});
    await f.service.ensure(state,[name]);
    f.add('another.js',text);
    await expect(decide()).rejects.toThrow('注册名冲突');
    expect(f.log).toEqual(['folder','folder','folder','backup','write '+a.data.id]);
  }
});
test('未组装的测试台、定制属性和其他版本的文件不会被当作可直接替换的脚本',async()=>{
  const f=fixture(),file="pc.createScript('ctHumanTest');const html='__LAB_MARKUP__';";
  const lab=f.add('ctHumanTest.js',file),custom=f.add('project.js',oldVariant);
  custom.get('data.scripts.ctAnimVariants.attributes').customSlot={type:'entity'};
  const r=await f.service.inspect(state,true);
  expect(r.rows.ctHumanTest.code).toBe('unbuilt');
  expect(()=>f.service.extensionPlan(r,'ctHumanTest',file)).toThrow('占位符');
  expect(()=>f.service.extensionPlan(r,'ctAnimVariants',sources.ctAnimVariants+' // other')).toThrow('不同');
  expect(()=>f.service.extensionPlan(r,'ctAnimVariants',sources.ctAnimVariants)).toThrow('customSlot');
  expect(f.service.extensionPlan(r,'ctHumanTest',sources.ctHumanTest).id).toBe(lab.data.id);
  expect(f.log).toEqual([]);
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
  expect(f.log).toEqual(['folder','folder','folder','backup','write '+second.data.id]);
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
  expect(f.log).toEqual(['folder','folder','script','script','script']);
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

test('复用测试台前检查注册冲突、同名资产和音频数组元数据',async()=>{
  for(const mode of ['index','array','name']){
    const f=fixture(),a=f.add('lab.js',mode==='name'?'pc.createScript("unrelated")':sources.ctHumanTest);
    if(mode==='array')a.get('data.scripts.ctHumanTest.attributes.audioSources').array=false;
    if(mode==='name')a.data.name='ctHumanTest.js';
    if(mode==='index'){
      const call=f.editor.call;
      f.editor.call=(k,...args)=>k==='assets:scripts:collideList'?['ctHumanTest']:call(k,...args);
    }
    await expect(f.service.ensureLab(state,sources.ctHumanTest)).rejects.toThrow();
    expect(f.log).toEqual([]);
  }
});
test('隔离同名旧版后复用唯一有效的测试台，不再误判为冲突',async()=>{
  const f=fixture(),current=f.add('custom.js',sources.ctHumanTest);
  const old=f.add('ctHumanTest.js',"pc.createScript('ctHumanTest')");
  const plan=f.service.changePlan(await f.service.inspect(state,true),'ctHumanTest','keep',current.data.id);
  await f.service.apply(state,plan);
  expect(old.data.preload).toBe(false);
  expect(await f.service.ensureLab(state,sources.ctHumanTest)).toBe(current.data.id);
});
test('脚本预加载前复核实际源码，不能仅凭过时的注册元数据启用',async()=>{
  for(const text of ["pc.createScript('somethingElse')","pc.createScript('blinkEyes');(","<html>登录</html>"]){
    const f=fixture(),a=f.add('BlinkEyes.js',sources.blinkEyes);
    a.data.preload=false;a.text=text;
    const snapshot=f.service.inventory();
    await expect(f.service.repairMetadata(state,'blinkEyes',a.data.id,snapshot.signature)).rejects.toThrow();
    expect(a.data.preload).toBe(false);
  }
});
test('预加载确认后文件已更新但哈希尚未同步，不能启用缓存中的版本',async()=>{
  const f=fixture(),a=f.add('x.js',sources.blinkEyes);
  a.data.preload=false;
  const report=await f.service.inspect(state);
  a.text="pc.createScript('newScript')";
  await expect(f.service.repairMetadata(state,'blinkEyes',a.data.id,report.signature)).rejects.toThrow('变化');
  expect(a.data.preload).toBe(false);
});
test('脚本引用藏在同名 children 或 parent 参数里也要阻止隔离',async()=>{
  const f=fixture(),a=f.add('keep.js',sources.blinkEyes),b=f.add('copy.js',sources.blinkEyes);
  f.other.entities.test={components:{script:{scripts:{loader:{attributes:{children:[b.data.id]}}}}}};
  const report=await f.service.inspect(state,true);
  expect(()=>f.service.changePlan(report,'blinkEyes','keep',a.data.id)).toThrow('直接 ID 引用');
});
test('标量和数组不可互换，生成期间属性元数据变化需中止',async()=>{
  const f=fixture(),script=f.add('BlinkEyes.js',sources.blinkEyes);
  const pin=f.service.pin(await f.service.ensure(state,['blinkEyes']),['blinkEyes']);
  const attr=script.get('data.scripts.blinkEyes.attributes.blinkDelay');
  attr.default=10;
  expect(pin).toThrow('属性');
  attr.array=true;
  expect(f.service.status('blinkEyes').code).toBe('incompatible');
});
test('保留版本被编辑器判为冲突或来源不唯一时不能原位升级',async()=>{
  const f=fixture(),script=f.add('team.js',"pc.createScript('ctAnimVariants')");
  const call=f.editor.call;
  f.editor.call=(k,...args)=>k==='assets:scripts:collideList'?['ctAnimVariants']:call(k,...args);
  const report=await f.service.inspect(state,true);
  expect(report.rows.ctAnimVariants.code).toBe('duplicate');
  expect(()=>f.service.changePlan(report,'ctAnimVariants','upgrade',script.data.id)).toThrow();
});
test('备份途中增加直接引用时不再隔离，保留原脚本和新增引用',async()=>{
  const f=fixture(),a=f.add('main.js',sources.blinkEyes),b=f.add('other.js',sources.blinkEyes);
  const plan=f.service.changePlan(await f.service.inspect(state,true),'blinkEyes','keep',a.data.id);
  const backup=f.g.assets.createText;
  f.g.assets.createText=async options=>{
    f.other.entities.foo={components:{script:{scripts:{x:{attributes:{external:b.data.id}}}}}};
    return backup(options);
  };
  await expect(f.service.apply(state,plan)).rejects.toThrow(/直接 ID 引用|引用已改变/);
  expect(f.log).toEqual(['folder','folder','folder','backup']);
  expect(b.text).toBe(sources.blinkEyes);
  expect(b.get('preload')).toBe(true);
});
test('静态识别模板字符串注册、事件和脚本 ID 引用',()=>{
  const info=inspectJs("pc.createScript(`wave`);app.assets.get(`42`); app.on(`show`, fn); entity.script.get(`blinkEyes`)");
  expect(info.calls[0].name).toBe('wave');
  expect(info.events).toEqual(['show']);
  expect(info.uses).toEqual(['blinkEyes']);
  expect(info.assetIds).toEqual(['42']);
});
test('只读权限可检测，禁止补齐、脚本导入、属性修复和确认升级后写入',async()=>{
  const f=fixture(),a=f.add('team.js',"pc.createScript('blinkEyes')"),b=f.add('ctMouthDriver.js',sources.ctMouthDriver);
  b.data.preload=false;
  const call=f.editor.call;
  f.editor.call=(k,...args)=>k==='permissions:write'?false:call(k,...args);
  const report=await f.service.inspect(state,true);
  const plan=f.service.changePlan(report,'blinkEyes','upgrade',a.data.id);
  for(const action of [()=>f.service.ensure(state,['ctAnimVariants']),()=>f.service.apply(state,plan),
    ()=>f.service.installRuntime(state,runtimeFile(),['sdsAssistant']),
    ()=>f.service.repairMetadata(state,'ctMouthDriver',b.data.id,report.signature),
    ()=>f.service.ensureLab(state,sources.ctHumanTest)]){
    await expect(action()).rejects.toThrow('权限');
  }
  expect(f.log).toEqual([]);expect(b.data.preload).toBe(false);
});
test('依赖面板只读时保留检查和定位，隐藏写入按钮',async()=>{
  const f=fixture(),previous=Object.getOwnPropertyDescriptor(globalThis,'document');
  const buttons=[];
  const node=tag=>{
    const item={dataset:{},append(){},replaceChildren(){}};
    if(tag==='button')buttons.push(item);
    return item;
  };
  const parts=['depReview','depNote','depSummary','depRepair','depRuntime','depList','depRescan','depFile','depUpdates','depRetry','depOrganize',
    'depAll','depAllInfo','depManual'];
  const controls=Object.fromEntries(parts.map(key=>[key,node()]));
  const call=f.editor.call;
  f.editor.call=(k,...args)=>k==='permissions:write'?false:call(k,...args);
  f.add('team.js',"pc.createScript('blinkEyes')");
  f.add('old-lab.js',"pc.createScript('ctHumanTest')");
  try{
    globalThis.document={createElement:node};
    const testScope={...state,tool:'test'};
    const view=dependencyView(controls,{dependencies:f.service,same:()=>true},()=>{},()=>testScope,()=>{},()=>{});
    await view.scan();
    expect(controls.depRepair.disabled).toBe(true);
    expect(controls.depAll.disabled).toBe(true);
    expect(controls.depAllInfo.textContent).toContain('只读');
    expect(controls.depRuntime.disabled).toBe(true);
    expect(controls.depUpdates.hidden).toBe(false);
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every(button=>button.textContent==='定位')).toBe(true);
  }finally{
    if(previous)Object.defineProperty(globalThis,'document',previous);else delete globalThis.document;
  }
});
test('团队运行库若解析出未核对的注册名，禁止预加载且仅清理本次导入',async()=>{
  const f=fixture(),call=f.editor.call,original=f.add('main.js',"pc.createScript('other')");
  let preload=false;
  f.editor.call=(k,...args)=>{
    if(k==='scripts:parse'){
      const [script,done]=args,put=script.set;
      script.set=(key,value)=>{if(key==='preload'&&value)preload=true;put(key,value);};
      return call(k,script,(err,result)=>{
        script.data.data.scripts.other={attributes:{}};
        done(err,result);
      });
    }
    return call(k,...args);
  };
  await expect(f.service.installRuntime(state,runtimeFile(),['sdsAssistant'])).rejects.toThrow('未核对');
  expect(preload).toBe(false);
  expect(f.g.assets.list()).toEqual([original]);
});
test('创建脚本时等待实际注册元数据到达，解析回调可先于实时同步',async()=>{
  const f=fixture(),call=f.editor.call,create=f.g.assets.createScript;
  f.g.assets.createScript=async options=>{
    const a=await create(options);a.data.data.scripts={};return a;
  };
  f.editor.call=(k,...args)=>{
    if(k!=='scripts:parse')return call(k,...args);
    const [a,done]=args;
    done(null,{});
    setTimeout(()=>call(k,a,()=>{}),5);
  };
  const report=await f.service.ensure(state,['blinkEyes']);
  expect(report.rows.blinkEyes.ready).toBe(true);
  expect(f.log).toEqual(['folder','folder','script']);
});
