import {test,expect} from 'bun:test';
import {stripJaw,reorderModel,jawTracks,voiceLayout} from '../../plugins/custom-tools/src/jaw.js';
import {compareTracks} from '../../plugins/custom-tools/src/clips.js';
import {catalog} from '../../plugins/custom-tools/src/core.js';

const names=['eyeBlinkLeft','eyeBlinkRight','jawOpen','skirtL','skirtR'];
const layout=new Map([['tou',names]]);
const dest=voiceLayout(layout);
function build(extra,values=[]) {
  const floats=new Float32Array(values);
  const json=new TextEncoder().encode(JSON.stringify({
    asset:{version:'2.0'},buffers:[{byteLength:floats.byteLength}],
    nodes:[{name:'tou',extras:{playcanvasMorphTargets:5}}],...extra
  }));
  const size=Math.ceil(json.length/4)*4,b=new ArrayBuffer(28+size+floats.byteLength);
  new Uint32Array(b,0,5).set([0x46546c67,2,b.byteLength,size,0x4e4f534a]);
  const str=new Uint8Array(b,20,size);str.fill(32);str.set(json);
  new Uint32Array(b,20+size,2).set([floats.byteLength,0x004e4942]);
  new Float32Array(b,28+size).set(floats);
  return b;
}
function parse(b) {
  const size=new DataView(b).getUint32(12,true);
  return {data:JSON.parse(new TextDecoder().decode(new Uint8Array(b,20,size))),start:28+size};
}
function sample() {
  return build({
    bufferViews:[{buffer:0,byteLength:40}],
    accessors:[{count:2},{bufferView:0,count:10,componentType:5126,type:'SCALAR'}],
    animations:[{channels:[{target:{node:0,path:'weights'},sampler:0}],samplers:[{input:0,output:1}]}]
  },[1,2,0,4,5,6,7,8,9,10]);
}
test('移除中间位置的 jawOpen，不丢眨眼、裙摆或原始字节',()=>{
  const src=sample(),backup=src.slice(0),out=stripJaw(src,layout);
  const {data,start}=parse(out);
  const a=data.accessors[data.animations[0].samplers[0].output];
  const values=new Float32Array(out,start+data.bufferViews[a.bufferView].byteOffset,a.count);
  expect([...values]).toEqual([1,2,4,5,6,7,9,10]);
  expect(data.meshes[0].extras.targetNames).toEqual(['eyeBlinkLeft','eyeBlinkRight','skirtL','skirtR']);
  expect(data.animations[0].samplers.length).toBe(1);
  expect(new Uint8Array(src)).toEqual(new Uint8Array(backup));
});
test('两套子网格和初始权重同步移动，骨骼保留',()=>{
  const model=build({nodes:[{name:'tou',mesh:0,skin:0}],meshes:[{extras:{targetNames:names},
    primitives:[0,1].map(()=>({targets:[0,1,2,3,4].map(POSITION=>({POSITION}))})),
    weights:[0,0,0,0,1]}]},[33,42]);
  const out=reorderModel(model,layout);
  const {data,start}=parse(out),m=data.meshes[0];
  expect(m.extras.targetNames).toEqual(dest.get('tou'));
  expect(m.weights).toEqual([0,0,0,1,0]);
  expect(data.nodes[0].skin).toBe(0);
  for(const p of m.primitives)expect(p.targets.map(t=>t.POSITION)).toEqual([0,1,3,4,2]);
  expect([...new Float32Array(out,start)]).toEqual([33,42]);
});
test('检测全零张嘴曲线，按模型名称校对变更后的索引',()=>{
  function track(keys) {
    return {duration:1,curves:keys.map((p,i)=>({paths:[{entityPath:['Root','tou'],component:'graph',propertyPath:[p]}],input:0,output:i})),
      inputs:[{data:[0,1]}],outputs:keys.map(()=>({data:[0,0]}))};
  }
  const src=track(['weight.2','weight.3','weight.4']);
  const other=track(['weight.2','weight.3']);
  expect(jawTracks(src,layout)).toEqual(['tou']);
  expect(jawTracks(track(['weight.name.jawOpen']),layout)).toEqual(['tou']);
  expect(()=>compareTracks(src,other,layout)).toThrow();
  expect(compareTracks(src,other,layout,dest)).toBe(2);
  other.outputs[0].data[0]=0.2;
  expect(()=>compareTracks(src,other,layout,dest)).toThrow();
});
test('错误或不匹配的 GLB 不生成副本',()=>{
  expect(()=>stripJaw(sample(),new Map([['tou',['jawOpen','blink']]]))).toThrow();
  expect(()=>stripJaw(new ArrayBuffer(8),layout)).toThrow();
});
test('扫描排除 CTJawFree 下新导入的资源',()=>{
  const items=[{id:1,name:'角色',type:'folder',path:[]},{id:2,name:'CTJawFree',type:'folder',path:[1]},
    {id:3,name:'模型',type:'model',path:[1]},{id:4,name:'模型',type:'model',path:[1,2,7]},
    {id:5,name:'idle',type:'animation',path:[1,2]},{id:6,name:'idle',type:'animation',path:[1]}];
  expect(catalog(items,1).models.map(x=>x.id)).toEqual([3]);
  expect(catalog(items,1).clips.map(x=>x.id)).toEqual([6]);
  expect(()=>catalog(items,2)).toThrow();
});
