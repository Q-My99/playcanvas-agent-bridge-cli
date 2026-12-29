import {test,expect} from 'bun:test';
import {readGlb,reorderModel} from '../../plugins/custom-tools/src/jaw.js';
import {inspectMorphNormals,repairMorphNormals} from '../../plugins/custom-tools/src/morph-normals.js';
import {morphGlb as fixture} from './morph-fixture.js';

test('仅解除异常眼口法线引用，保留原件、共享数据、位移、骨骼、材质和动画',()=>{
  const input=fixture({edit(d,m,p){
    p.targets[1].TANGENT=3;
    d.animations=[{name:'intro',channels:[],samplers:[]}];
    m.primitives.push(structuredClone(p));
    for(const t of m.primitives[1].targets)t.NORMAL=p.targets[3].NORMAL;
  }});
  const copy=input.slice(0),{data,bin}=readGlb(input);
  const result=inspectMorphNormals(input);
  expect(result.checked).toBe(6);
  expect(result.skipped).toEqual([]);
  expect(result.issues.map(x=>x.name)).toEqual(['jawOpen','eyeBlinkLeft','eyeBlinkRight']);
  expect(result.issues[0]).toMatchObject({mesh:0,primitive:0,index:0,moved:4,affected:252,vertices:256});
  const output=repairMorphNormals(input),fixed=readGlb(output);
  for(const i of [0,1,2])delete data.meshes[0].primitives[0].targets[i].NORMAL;
  expect(fixed.data).toEqual(data);
  expect(fixed.bin).toEqual(bin);
  expect(new Uint8Array(input)).toEqual(new Uint8Array(copy));
  expect(inspectMorphNormals(output).issues).toEqual([]);
  expect(repairMorphNormals(output)).toBe(output);
});

test('支持口型重排，按当前名称匹配，不移除其他通道或改变表情顺序',()=>{
  const source=fixture(),names=readGlb(source).data.meshes[0].extras.targetNames;
  const reordered=reorderModel(source,new Map([['body',names]]));
  const repaired=repairMorphNormals(reordered),mesh=readGlb(repaired).data.meshes[0];
  expect(mesh.extras.targetNames).toEqual(['eyeBlinkLeft','eyeBlinkRight','smile','cloth','jawOpen']);
  expect(mesh.primitives[0].targets.map(t=>t.NORMAL!=null)).toEqual([false,false,true,true,false]);
});

test('保留局部法线、归一化的艺术法线、大范围动作、轻微偏差和无位移目标',()=>{
  for(const options of [{change:40},{normal:[1,-1,0]},{move:210},{normal:[.01,0,0]},{move:0}]){
    const src=fixture(options),result=inspectMorphNormals(src);
    expect(result.checked).toBe(3);
    expect(result.issues).toEqual([]);
    expect(repairMorphNormals(src)).toBe(src);
  }
});

test('小网格、重名、缺失、压缩或异常的访问器会注明跳过原因，不生成错误副本',()=>{
  for(const options of [{count:32},
    {edit(d,m){delete m.extras;}},
    {edit(d,m){m.extras.targetNames[0]='eyeBlinkLeft';}},
    {edit(d,m,p){delete p.attributes.NORMAL;}},
    {edit(d,m,p){p.extensions={KHR_draco_mesh_compression:{}};}},
    {edit(d){d.accessors[2].sparse.indices.componentType=5126;}},
    {edit(d){d.accessors[2].sparse.values.bufferView=99;}},
    {edit(d){d.bufferViews[0].byteLength=16;}},
    {edit(d){d.accessors[1].count--;}},
    {normal:[NaN,0,0]}]){
    const src=fixture(options),result=inspectMorphNormals(src);
    expect(result.skipped.length).toBeGreaterThan(0);
    expect(result.issues).toEqual([]);
    expect(repairMorphNormals(src)).toBe(src);
  }
  expect(()=>inspectMorphNormals(new ArrayBuffer(8))).toThrow();
  expect(()=>repairMorphNormals(fixture({edit(d){d.buffers[0].uri='external.bin';}}))).toThrow();
});
