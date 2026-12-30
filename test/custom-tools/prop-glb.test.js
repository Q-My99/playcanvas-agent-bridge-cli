import {test,expect} from 'bun:test';
import {readGlb,encodeGlb} from '../../plugins/custom-tools/src/jaw.js';
import {addHiddenTracks,forSceneImport} from '../../plugins/custom-tools/src/prop-glb.js';

const path=['Root','Chest','Heart'];
function sample(edit=()=>{}) {
  const bytes=new Float32Array([12,0,1,2, 1,2,3,4,5,6,7,8,9]);
  const d={asset:{version:'2.0'},buffers:[{}],scene:0,scenes:[{nodes:[0]}],
    nodes:[{name:'Root',children:[1]},{name:'Chest'}],
    bufferViews:[{buffer:0,byteLength:16},{buffer:0,byteOffset:16,byteLength:36}],
    accessors:[
      {bufferView:0,byteOffset:4,componentType:5126,type:'SCALAR',count:3,min:[0],max:[2]},
      {bufferView:1,componentType:5126,type:'VEC3',count:3}
    ],
    animations:[{name:'walk',samplers:[{input:0,output:1,interpolation:'STEP'}],
      channels:[{sampler:0,target:{node:1,path:'translation'}}]}]};
  edit(d,d.animations[0],bytes);
  return encodeGlb(d,[new Uint8Array(bytes.buffer)]);
}
function values({data:d,bin},id) {
  const a=d.accessors[id],v=d.bufferViews[a.bufferView],width=a.type==='SCALAR'?1:3;
  return Array.from(new Float32Array(bin.buffer,bin.byteOffset+v.byteOffset+(a.byteOffset||0),a.count*width));
}

test('只补选中道具的叶节点和两帧隐藏轨道，保留原始动画数据与输入文件',()=>{
  const src=sample(),backup=src.slice(0),before=readGlb(src);
  const fixed=readGlb(addHiddenTracks(src,[path],2)),d=fixed.data,anim=d.animations[0];
  expect(new Uint8Array(src)).toEqual(new Uint8Array(backup));
  expect(fixed.bin.slice(0,before.bin.length)).toEqual(before.bin);
  expect(d.accessors.slice(0,2)).toEqual(before.data.accessors);
  expect(d.bufferViews.slice(0,2)).toEqual(before.data.bufferViews);
  expect(anim.channels[0]).toEqual(before.data.animations[0].channels[0]);
  expect(anim.samplers[0]).toEqual(before.data.animations[0].samplers[0]);
  expect(d.nodes).toEqual([{name:'Root',children:[1]},{name:'Chest',children:[2]},{name:'Heart'}]);
  expect(anim.channels[1]).toEqual({sampler:1,target:{node:2,path:'scale'}});
  const {input,output,interpolation}=anim.samplers[1];
  expect(interpolation).toBe('LINEAR');
  expect(values(fixed,input)).toEqual([0,2]);
  expect(values(fixed,output)).toEqual([0,0,0,0,0,0]);
  expect(addHiddenTracks(src,[],2)).toBe(src);
});

test('纯动画 GLB 导入时只附加独立辅助网格，不改变任何动画数据或已有网格',()=>{
  const fixed=addHiddenTracks(sample(),[path],2),before=readGlb(fixed);
  const out=forSceneImport(fixed),after=readGlb(out),d=after.data;
  expect(after.bin.slice(0,before.bin.length)).toEqual(before.bin);
  expect(d.animations).toEqual(before.data.animations);
  expect(d.nodes[0].children).toEqual([1,3]);
  expect(d.nodes.slice(1,3)).toEqual(before.data.nodes.slice(1));
  expect(d.nodes[3]).toEqual({name:'CTImportHelper',mesh:0});
  expect(values(after,d.meshes[0].primitives[0].attributes.POSITION)).toEqual([0,0,0,1,0,0,0,1,0]);
  expect(forSceneImport(out)).toBe(out);
});

test('可同时补已有节点和缺失节点，保留位置曲线及静态姿势，拒绝重复修复',()=>{
  const src=sample((d,a)=>{
    d.nodes[1].children=[2];d.nodes.push({name:'Heart',scale:[1,1,1]});
    a.channels.push({sampler:0,target:{node:2,path:'translation'}});
  });
  const out=addHiddenTracks(src,[path,['Root','Chest','Ribbon']],2);
  const {data:d}=readGlb(out);
  expect(d.nodes[1].children).toEqual([2,3]);
  expect(d.nodes[2]).toEqual({name:'Heart',scale:[1,1,1]});
  expect(d.animations[0].channels.map(c=>[c.target.node,c.target.path])).toEqual([
    [1,'translation'],[2,'translation'],[2,'scale'],[3,'scale']
  ]);
  expect(()=>addHiddenTracks(out,[path],2)).toThrow('已有缩放轨道');
});

test('完整父级必须唯一，错误路径、错位同名、重复选择和矩阵节点均不修复',()=>{
  for(const paths of [[['Chest','Heart']],[['Root','Missing','Heart']],[['Heart']],[path,path],
    [['Root','Chest','']], [path,['Root','Chest','Heart','Ribbon']]]) {
    expect(()=>addHiddenTracks(sample(),paths,2)).toThrow();
  }
  for(const edit of [
    d=>{d.nodes.push({name:'Chest'});d.nodes[0].children.push(2);},
    d=>{d.nodes.push({name:'Heart'});d.nodes[0].children.push(2);},
    d=>{d.nodes.push({name:'Heart'},{name:'Heart'});d.nodes[1].children=[2,3];},
    d=>{d.nodes.push({name:'Heart',matrix:new Array(16).fill(0)});d.nodes[1].children=[2];},
    d=>{d.nodes.push({name:'Heart',children:[3]},{name:'Child'});d.nodes[1].children=[2];},
    d=>{d.nodes[0].children=[1,1];},d=>{d.nodes[1].children=[0];},
    d=>{d.scenes[0].nodes=[1];},d=>{d.nodes[1].children=[4];}
  ])expect(()=>addHiddenTracks(sample(edit),[path],2)).toThrow();
});

test('时长按所有已引用轨道的真实帧时间核对，不按元数据猜测或拉长片段',()=>{
  const src=sample((d,a)=>{
    d.accessors.push({...d.accessors[0],count:2,max:[1]},{...d.accessors[1],count:2});
    a.samplers.push({input:2,output:3});
    a.channels.push({sampler:1,target:{node:0,path:'translation'}});
    d.accessors[0].max=[20];
  });
  expect(addHiddenTracks(src,[path],2)).toBeInstanceOf(ArrayBuffer);
  for(const duration of [1,20,0,-3,NaN,Infinity,'2',undefined])
    expect(()=>addHiddenTracks(src,[path],duration)).toThrow('动画时长不一致');
});

test('拒绝多片段和无法安全读取时间的 GLB',()=>{
  for(const edit of [
    (d,a)=>d.animations.push(a),d=>{d.animations=[];},d=>{d.buffers[0].uri='other.bin';},
    (d,a)=>{a.channels[0].sampler=99;},d=>{d.accessors[0].sparse={};},
    d=>{d.accessors[0].byteOffset=30;},d=>{d.accessors[0].componentType=5123;},
    (d,a,t)=>{t[2]=NaN;},(d,a,t)=>{t[2]=2;},(d,a,t)=>{t[1]=-1;}
  ])expect(()=>addHiddenTracks(sample(edit),[path],2)).toThrow();
});
