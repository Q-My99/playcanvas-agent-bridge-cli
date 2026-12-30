import {expect,test} from 'bun:test';
import {catalog,mapping} from '../../plugins/custom-tools/src/core.js';
import {encodeGlb,readGlb} from '../../plugins/custom-tools/src/jaw.js';
import {issueKey,propService,verifiedModels} from '../../plugins/custom-tools/src/prop-service.js';

const path=['Rig','Present'];
function track(prop){
  const t={duration:2,inputs:[{data:[0,2]}],outputs:[{data:[0,1,2,3,4,5]}],
    curves:[{input:0,output:0,interpolation:1,paths:[{entityPath:['Rig'],propertyPath:['localPosition'],component:'graph'}]}]};
  if(prop){
    t.curves.push({input:0,output:1,interpolation:1,paths:[{entityPath:path,propertyPath:['localScale'],component:'graph'}]});
    t.outputs.push({data:[0,0,0,prop,prop,prop].map(v=>+v)});
  }
  return t;
}
function hidden(){
  const t=track(1);
  t.outputs[1].data.fill(0);
  return t;
}
function fixture(){
  const db=new Map(),registry=new Map(),uploads=[],writes=[];
  const editor={api:{globals:{assets:{
    list:()=>[...db.values()],get:id=>db.get(id),
    async createFolder({name,folder}){return add(10,'folder',name,[folder.get('id')]);},
    async upload(o){
      uploads.push(o.filename);
      const output=readGlb(await o.file.arrayBuffer());
      expect(output.data.nodes[1].name).toBe('Present');
      const scene=add(11,'scene',o.filename,[1,10]);
      add(12,'animation',o.name,[1,10],{source_asset_id:'11',preload:true});
      add(13,'model',o.name,[1,10],{source_asset_id:11,preload:true});
      registry.set(12,{type:'animation',resource:hidden()});
      return scene;
    }
  }}},call:k=>k==='permissions:write'};
  function add(id,type,name,folders,more={}){
    const data={id,type,name,path:folders,tags:[],file:{hash:'v'+id,filename:name+'.glb'},...more};
    const a={data,get:k=>k.split('.').reduce((v,p)=>v?.[p],data),
      set(k,v){writes.push([id,k]);data[k]=v;}};
    db.set(id,a);return a;
  }
  const scan=id=>catalog([...db.values()].map(a=>({...a.data,propFor:verifiedModels(a,db),source:a.data.source_asset_id})),id);
  const leaf={name:'Present',getLocalScale:()=>({x:0,y:0,z:0})};
  const model={graph:{name:'Rig',children:[leaf]},meshInstances:[{node:leaf},{node:{name:'Body'}}]};
  add(1,'folder','Role',[]);add(2,'model','Role',[1]);
  registry.set(2,{type:'model',resource:model,file:{hash:'v2'}});
  const glb=encodeGlb({asset:{version:'2.0'},buffers:[{}],nodes:[{name:'Rig'}],
    bufferViews:[{buffer:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:2,type:'SCALAR'},{bufferView:1,componentType:5126,count:2,type:'VEC3'}],
    animations:[{channels:[{target:{node:0,path:'translation'},sampler:0}],samplers:[{input:0,output:1}]}]},
    [new Uint8Array(new Float32Array([0,2,0,1,2,3,4,5]).buffer)]);
  for(const [id,name,resource] of [[3,'idle',hidden()],[4,'wave',track(1)],[5,'walk',track()],[6,'run',track()]]){
    const a=add(id,'animation',name,[1]);
    registry.set(id,{id,type:'animation',file:a.data.file,resource,
      getFileUrl:()=>'data:application/octet-stream;base64,'+Buffer.from(glb).toString('base64')});
  }
  const c=scan(1),s={catalog:c,modelId:2,confirmed:true,rows:mapping(c.clips),context:'test'};
  const service=propService(editor,{assets:registry},()=>true,scan);
  return {db,registry,editor,uploads,writes,s,scan,add,inspect:()=>service.inspect(s),
    copy:(report,keys)=>service.copy(s,report,keys,()=>{})};
}
test('只检测不写入，主动选择单项才创建，副本可复用且不参与自动匹配',async()=>{
  const f=fixture(),before=structuredClone(f.s.rows);
  const report=await f.inspect();
  expect(report.issues.map(x=>x.id)).toEqual([5,6]);
  expect(f.uploads).toEqual([]);expect(f.writes).toEqual([]);
  await expect(f.copy(report,[])).rejects.toThrow('重新检测');
  const keys=[issueKey(report.issues[0])];
  const expected={copies:[{id:5,cid:12}],failures:[]};
  expect(await f.copy(report,keys)).toEqual(expected);
  expect(f.db.get(12).get('preload')).toBe(false);
  expect(f.db.get(13).get('preload')).toBe(false);
  f.db.get(12).data.preload=true;
  expect(await f.copy(report,keys)).toEqual(expected);
  expect(f.db.get(12).get('preload')).toBe(true);
  expect(f.uploads).toHaveLength(1);
  expect(f.writes).toEqual([[12,'preload'],[13,'preload'],[12,'tags']]);
  const after=f.scan(1);
  expect(after.propClips.map(x=>x.id)).toEqual([12]);
  expect(mapping(after.clips)).toEqual(before);
  expect(f.s.rows).toEqual(before);
  f.db.get(12).data.file.hash='changed';
  expect(f.scan(1).propClips).toHaveLength(0);
  expect(()=>f.scan(10)).toThrow('原始角色目录');
});
test('同 ID 重导入主模型后旧副本失效，重新检测核验后可复用原副本',async()=>{
  const f=fixture(),report=await f.inspect(),keys=[issueKey(report.issues[0])];
  await f.copy(report,keys);
  const clip=f.db.get(12);
  expect(f.scan(1).propClips.map(x=>x.id)).toEqual([12]);
  f.db.get(2).data.file.hash='v2-new';
  expect(f.scan(1).propClips).toHaveLength(0);
  await expect(f.copy(report,keys)).rejects.toThrow('重新检测');
  await expect(f.inspect()).rejects.toThrow('同步');
  f.registry.get(2).file.hash='v2-new';
  const next=await f.inspect();
  expect(f.scan(1).propClips).toHaveLength(0);
  expect((await f.copy(next,keys)).copies).toEqual([{id:5,cid:12}]);
  expect(f.uploads).toHaveLength(1);
  expect(verifiedModels(clip,f.db)).toEqual([2]);
  clip.data.tags=['other','ct-prop-verified-2-v12'];
  expect(f.scan(1).propClips).toHaveLength(0);
});
test('主模型版本缺失时仅报告道具风险，不允许创建或标记副本',async()=>{
  for(const edit of [f=>delete f.db.get(2).data.file.hash,f=>delete f.registry.get(2).file.hash]){
    const f=fixture();
    edit(f);
    const report=await f.inspect();
    expect(report.issues[0].repairable).toBe(false);
    await expect(f.copy(report,[issueKey(report.issues[0])])).rejects.toThrow();
    expect(f.uploads).toEqual([]);expect(f.writes).toEqual([]);
  }
});
test('导入副本期间主模型同 ID 换版不得给新模型写入旧标记',async()=>{
  const f=fixture(),report=await f.inspect(),assets=f.editor.api.globals.assets,upload=assets.upload;
  assets.upload=async o=>{
    const scene=await upload(o);
    f.db.get(2).data.file.hash=f.registry.get(2).file.hash='new-model';
    return scene;
  };
  await expect(f.copy(report,[issueKey(report.issues[0])])).rejects.toThrow('重新检测');
  expect(f.writes).toEqual([]);
  expect(f.scan(1).propClips).toHaveLength(0);
});
test('检查后修改动作、变更来源、未确认模型或无权限时拒绝写入',async()=>{
  for(const edit of [
    f=>f.s.rows.find(x=>x.id===5).id=6,
    f=>f.s.confirmed=false,
    f=>f.db.get(4).data.file.hash='other',
    f=>f.editor.call=()=>false,
    f=>f.db.get(5).data.data={events:[{name:'marker'}]}
  ]){
    const f=fixture(),report=await f.inspect();edit(f);
    await expect(f.copy(report,[issueKey(report.issues[0])])).rejects.toThrow();
    expect(f.uploads).toHaveLength(0);expect(f.writes).toHaveLength(0);
  }
});
test('导入器丢失零轨道或改变原曲线时拒绝副本，带动画事件只提示',async()=>{
  for(const bad of [track(),hidden()]){
    const f=fixture(),before=structuredClone(f.s.rows);
    bad.outputs[0].data[0]=99;
    f.db.get(6).data.data={events:{x:'alarm'}};
    const report=await f.inspect();
    expect(report.issues[1].repairable).toBe(false);
    const service=f.editor.api.globals.assets,upload=service.upload;
    service.upload=async o=>{const a=await upload(o);f.registry.get(12).resource=bad;return a;};
    const result=await f.copy(report,[issueKey(report.issues[0])]);
    expect(result.failures).toHaveLength(1);
    expect(result.copies).toHaveLength(0);
    expect(f.scan(1).propClips).toHaveLength(0);
    expect(f.s.rows).toEqual(before);
  }
});

test('导入结果必须仍位于本次唯一的副本目录，重名、目录移动、失效来源均不标记',async()=>{
  for(const modify of [
    f=>f.db.get(10).data.path=[97],
    f=>f.add(20,'folder','CTAnimationFix',[1]),
    f=>f.db.get(11).data.name='Other.glb',
    f=>f.db.get(11).data.path=[1,97],
    f=>f.add(21,'scene',f.db.get(11).get('name'),[1,10]),
    f=>f.db.delete(11),
    f=>f.registry.get(12).file={hash:'still-loading'}
  ]){
    const f=fixture(),report=await f.inspect(),assets=f.editor.api.globals.assets,upload=assets.upload;
    assets.upload=async o=>{const scene=await upload(o);modify(f);return scene;};
    const result=await f.copy(report,[issueKey(report.issues[0])]);
    expect(result.copies).toHaveLength(0);expect(result.failures).toHaveLength(1);
    expect(f.writes).toEqual([]);
  }
});

test('同名目录占用或重复导入返回旧资源时，不改用户已有副本设置',async()=>{
  const f=fixture(),report=await f.inspect();
  f.add(19,'folder','ctanimationfix',[1]);
  expect((await f.copy(report,[issueKey(report.issues[0])])).failures).toHaveLength(1);
  expect(f.uploads).toHaveLength(0);
  const g=fixture(),r=await g.inspect();
  g.add(10,'folder','CTAnimationFix',[1]);
  const old=g.add(11,'scene','Previous.glb',[1,10]);
  g.add(12,'animation','Original',[1,10],{preload:true,source_asset_id:11});
  g.registry.set(12,{type:'animation',resource:hidden()});
  g.editor.api.globals.assets.upload=async()=>old;
  expect((await g.copy(r,[issueKey(r.issues[0])])).failures).toHaveLength(1);
  expect(g.writes).toEqual([]);
});

test('副本本地资源与编辑器文件版本不一致时，不能用旧曲线给新文件打验证标记',async()=>{
  const f=fixture(),report=await f.inspect(),keys=[issueKey(report.issues[0])];
  expect((await f.copy(report,keys)).copies).toHaveLength(1);
  const a=f.db.get(12);
  f.registry.get(12).file={hash:a.data.file.hash};
  a.data.file.hash='v2-edited';
  f.writes.length=0;
  expect((await f.copy(report,keys)).failures).toHaveLength(1);
  expect(f.writes).toEqual([]);
  expect(f.scan(1).propClips).toHaveLength(0);
});

test('带新事件的旧副本不再作为已验证动画提供；重新校验失败不写回',async()=>{
  const f=fixture(),report=await f.inspect(),keys=[issueKey(report.issues[0])];
  await f.copy(report,keys);
  f.db.get(12).data.data={events:[{name:'user-event'}]};
  expect(f.scan(1).propClips).toHaveLength(0);
  f.writes.length=0;
  expect((await f.copy(report,keys)).failures).toHaveLength(1);
  expect(f.writes).toEqual([]);
});

test('模型、待机、显隐证据和待修复动画均不可使用旧缓存；不能从其他角色修复',async()=>{
  for(const id of [2,3,4,5]){
    const f=fixture(),report=await f.inspect();
    f.registry.get(id).file={hash:'older'};
    await expect(f.copy(report,[issueKey(report.issues[0])])).rejects.toThrow();
    expect(f.uploads).toHaveLength(0);
    expect(f.writes).toEqual([]);
  }
  const f=fixture();
  f.db.get(5).data.path=[98];
  f.s.catalog=f.scan(1);
  const stale=await f.inspect();
  await expect(f.copy(stale,[JSON.stringify([5,path])])).rejects.toThrow();
  expect(f.uploads).toHaveLength(0);
});

test('导入结果中隐藏时间无序、插值异常或含非法时间时不得加入副本列表',async()=>{
  for(const times of [[0,2,1,2],[0,NaN,2],null]){
    const f=fixture(),report=await f.inspect(),assets=f.editor.api.globals.assets,upload=assets.upload;
    assets.upload=async o=>{
      const scene=await upload(o),a=f.registry.get(12).resource;
      if(times){
        a.curves[1].input=a.inputs.push({data:times})-1;
        a.outputs[1].data=times.flatMap(()=>[0,0,0]);
      }else a.curves[1].interpolation=777;
      return scene;
    };
    expect((await f.copy(report,[issueKey(report.issues[0])])).failures).toHaveLength(1);
    expect(f.scan(1).propClips).toHaveLength(0);
  }
});

test('异步加载期间副本被替换、移动、修改或重复时，拒绝标记过期资源',async()=>{
  for(const modify of [
    f=>f.db.get(12).data.file.hash='edited',
    f=>f.db.get(12).data.path=[52],
    f=>f.db.get(12).data.source_asset_id=45,
    f=>f.add(12,'animation','Replacement',[1,10],{source_asset_id:11}),
    f=>f.add(91,'animation','Duplicate',[1,10],{source_asset_id:11})
  ]){
    const f=fixture(),report=await f.inspect(),assets=f.editor.api.globals.assets,upload=assets.upload;
    assets.upload=async o=>{
      const scene=await upload(o),a=f.registry.get(12);
      a.resource=null;
      a.on=(k,cb)=>{a[k]=cb;};a.off=()=>{};
      f.registry.load=entry=>{entry.resource=hidden();modify(f);entry.load();};
      return scene;
    };
    expect((await f.copy(report,[issueKey(report.issues[0])])).failures).toHaveLength(1);
    expect(f.writes).toEqual([]);
  }
});
