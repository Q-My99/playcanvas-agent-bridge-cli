import {test,expect} from 'bun:test';
import {detectProps} from '../../plugins/custom-tools/src/prop-detection.js';

const leaf=['Rig','Chest','CTRL-Parcel'],parent=leaf.slice(0,-1);
const scale=(values,path=leaf)=>({path,values});
function track(...entries){
  return {duration:2,curves:entries.map(({path},i)=>({
    input:i,output:i,interpolation:1,paths:[{entityPath:path,component:'graph',propertyPath:['localScale']}]
  })),inputs:entries.map(({values})=>({components:1,data:values.map((_,i)=>i)})),
  outputs:entries.map(({values})=>({components:3,data:values.flatMap(x=>[x,x,x])}))};
}
function mesh(name,joints){
  return {node:{name},skinInstance:{skin:{boneNames:['Chest','CTRL-Parcel']}},
    mesh:{getVertexStream(semantic,dest){
      for(const j of joints)dest.push(...(semantic==='BLENDINDICES'?[j,0,0,0]:[1,0,0,0]));
      return joints.length;
    }}};
}
function fixture(){
  const node={name:leaf.at(-1),children:[],getLocalScale:()=>({x:0,y:0,z:0})};
  const chest={name:'Chest',children:[node]};
  const prop=mesh('gift',[1,1]),body=mesh('body',[0,0]);
  const model={graph:{name:'Rig',children:[chest]},meshInstances:[body,prop]};
  const rows=[{key:'idle',id:1},{key:'wave',id:2},{key:'run',id:3},{key:'walk',id:3},{key:'stop',id:4}];
  const tracks=new Map([[1,track(scale([0,0]))],[2,track(scale([0,1,0]))],
    [3,track(scale([1,1],parent))],[4,track(scale([.2,.3]))]]);
  return {node,chest,model,prop,body,rows,tracks,scan:()=>detectProps(model,rows,tracks)};
}

test('完整路径识别独立道具，按资源合并动作，不改动模型、配置和已有轨道',()=>{
  const f=fixture(),before=structuredClone([f.rows,f.tracks]);
  const {issues,skipped}=f.scan();
  expect(skipped).toEqual([]);
  expect(issues).toEqual([{id:3,path:leaf,states:['run','walk'],sources:['wave'],
    repairable:true,reason:'缺少隐藏缩放轨道'}]);
  expect([f.rows,f.tracks]).toEqual(before);
  expect(f.node.getLocalScale()).toEqual({x:0,y:0,z:0});
  f.tracks.set(3,track(scale([0,0])));
  expect(f.scan().issues).toEqual([]);
});

test('目录中未映射的动作只提供显示证据，不作为修复目标',()=>{
  const f=fixture();
  f.rows[1].sourceOnly=true;
  f.rows.push({key:'unused',id:5,sourceOnly:true});
  f.tracks.set(5,f.tracks.get(3));
  expect(f.scan().issues.map(x=>x.id)).toEqual([3]);
});

test('排除身体与脸、父骨骼、非零初始、非零待机、无显隐变化和异名节点',()=>{
  for(const modify of [
    f=>f.node.children.push({name:'Other'}),
    f=>f.chest.children.push({...f.node}),
    f=>f.node.getLocalScale=()=>({x:0,y:0,z:1}),
    f=>f.tracks.set(1,track(scale([0,.1]))),
    f=>f.tracks.set(2,track(scale([1,1]))),
    f=>f.tracks.set(2,track(scale([0,NaN,0]))),
    f=>f.tracks.get(2).duration=.5,
    f=>f.tracks.set(2,track(scale([0,1,0],['Rig','Other','CTRL-Parcel']))),
    f=>f.tracks.get(2).curves[0].interpolation=2,
    f=>f.tracks.set(2,track(scale([0,1]),scale([0,0]))),
    ...['CTRL-Eye.L','DEF-Head','Jaw','CTRL-Hand.L'].map(name=>f=>{
      f.node.name=name;f.prop.node=f.node;
      f.tracks.set(1,track(scale([0],[...parent,name])));
      f.tracks.set(2,track(scale([0,1],[...parent,name])));
    })
  ]){
    const f=fixture();modify(f);
    expect(f.scan().issues).toEqual([]);
  }
});

test('与其他部位共用蒙皮、读取失败、父级证据不足或目标有同名异路径时仅提示',()=>{
  for(const modify of [
    f=>f.model.meshInstances[0]=mesh('body',[0,1]),
    f=>delete f.prop.mesh.getVertexStream,
    f=>f.prop.mesh.getVertexStream=()=>{throw Error('不可读取');},
    f=>f.prop.node.name='body',
    f=>f.prop.morphInstance={},
    f=>f.model.meshInstances=[f.prop],
    f=>f.tracks.set(3,track(scale([1],['Rig','Other']))),
    f=>f.tracks.set(3,track(scale([1],parent),scale([0],['Rig','Other','CTRL-Parcel']))),
    f=>f.tracks.get(3).duration=0
  ]){
    const f=fixture();modify(f);
    expect(f.scan().issues).toMatchObject([{id:3,repairable:false}]);
  }
});

test('没有可用待机、轨道损坏或资源缺失时跳过相应检查',()=>{
  const f=fixture();
  f.tracks.set(3,{curves:[{}]});
  expect(f.scan().issues).toEqual([]);
  expect(f.scan().skipped[0]).toContain('#3');
  f.tracks.delete(1);
  expect(f.scan().skipped.at(-1)).toContain('待机');
  expect(detectProps({},[],new Map()).issues).toEqual([]);
});

test('蒙皮网格与道具同节点也需检查实际权重，错误骨骼引用不得作为独立网格证据',()=>{
  const mixed=fixture();
  mixed.model.meshInstances[1]={...mesh('gift',[0,1]),node:mixed.node};
  expect(mixed.scan().issues[0].repairable).toBe(false);
  const invalid=fixture();
  invalid.model.meshInstances[0]=mesh('body',[0,7]);
  expect(invalid.scan().issues[0].repairable).toBe(false);
});
