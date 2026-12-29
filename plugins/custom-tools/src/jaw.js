// PlayCanvas maps unnamed weight channels by position. Removing slot 2 without
// naming the remaining curves would bind the next curve to the jaw again.
export function morphLayout(resource) {
  const nodes=new Map();
  for (const mesh of resource.meshInstances || []) {
    const names=mesh.morphInstance?.morph?.targets?.map(x=>x.name);
    if (!names?.length) continue;
    const key=mesh.node.name;
    if (nodes.has(key) && JSON.stringify(nodes.get(key))!==JSON.stringify(names))
      throw Error('同名网格的表情顺序不同，无法安全匹配 '+key);
    nodes.set(key,names);
  }
  return nodes;
}

// The self-hosted worker strips targetNames from animation derivatives. Keep
// all non-jaw slots in their original relative order, and reserve the final
// slot for voice on a separate model only when numeric binding requires it.
export function voiceLayout(layout) {
  const result=new Map();
  for (const [node,names] of layout) {
    result.set(node,names.includes('jawOpen') ? [...names.filter(x=>x!=='jawOpen'),'jawOpen'] : names);
  }
  return result;
}

export function reorderModel(input,layout) {
  const {data:d,bin}=readGlb(input);
  if (d.animations?.length) throw Error('主模型文件包含内嵌动画，需先导出独立模型');
  const processed=new Map();
  for (const node of d.nodes) {
    const mesh=d.meshes?.[node.mesh];
    if (!mesh || !layout.get(node.name)?.includes('jawOpen')) continue;
    const expected=layout.get(node.name);
    if (JSON.stringify(mesh.extras?.targetNames)!==JSON.stringify(expected) && !processed.has(node.mesh))
      throw Error('原文件和运行时的表情名不一致 '+node.name);
    if (new Set(expected).size!==expected.length) throw Error('表情名重复 '+node.name);
    const index=expected.indexOf('jawOpen');
    if (index===expected.length-1) continue;
    const move=items=>{
      if (!items || items.length!==expected.length) throw Error('模型表情数量不一致 '+node.name);
      items.push(...items.splice(index,1));
    };
    if (node.weights) move(node.weights);
    if (processed.has(node.mesh)) continue;
    for (const part of mesh.primitives) move(part.targets);
    if (mesh.weights) move(mesh.weights);
    move(mesh.extras.targetNames);
    processed.set(node.mesh,true);
  }
  if (!processed.size) throw Error('找不到可重排的主模型表情');
  return encodeGlb(d,[bin]);
}

export function jawTracks(track,layout) {
  if (!track?.curves) throw Error('动画未加载或格式不支持');
  const conflicts=[];
  for (const c of track.curves) for (const p of c.paths) {
    const node=p.entityPath.at(-1), prop=p.propertyPath[0];
    if (!prop?.startsWith('weight.')) continue;
    const names=layout.get(node);
    if (!names && layout.size) throw Error('无法核对表情网格 '+node);
    const name=prop.startsWith('weight.name.')?prop.slice(12):names?.[Number(prop.slice(7))];
    if (name==='jawOpen') conflicts.push(node);
  }
  return conflicts;
}

const GLB=0x46546c67, JSON_CHUNK=0x4e4f534a, BIN=0x004e4942;
const align=n=>Math.ceil(n/4)*4;
export function readGlb(input) {
  const view=new DataView(input);
  const u=off=>view.getUint32(off,true);
  if (input.byteLength<28 || u(0)!==GLB || u(4)!==2 || u(8)!==input.byteLength || u(16)!==JSON_CHUNK)
    throw Error('只支持完整的 GLB 2.0 文件');
  const start=20+u(12);
  if (start+8>input.byteLength || u(start+4)!==BIN || start+8+u(start)!==input.byteLength)
    throw Error('不支持多段或外部 GLB 数据');
  const data=JSON.parse(new TextDecoder().decode(new Uint8Array(input,20,u(12))));
  if (data.buffers?.length!==1 || data.buffers[0].uri || data.buffers[0].byteLength>u(start) ||
      data.images?.some(x=>x.uri)) throw Error('需使用无外部依赖的 GLB');
  return {data,bin:new Uint8Array(input,start+8,u(start))};
}

export function encodeGlb(d,parts) {
  const bytes=parts.reduce((n,p)=>n+p.byteLength,0);
  d.buffers[0].byteLength=bytes;
  const json=new TextEncoder().encode(JSON.stringify(d));
  const end=20+align(json.length);
  const output=new ArrayBuffer(end+8+align(bytes));
  const view=new DataView(output), raw=new Uint8Array(output);
  const u=(pos,n)=>view.setUint32(pos,n,true);
  u(0,GLB);u(4,2);u(8,output.byteLength);u(12,end-20);u(16,JSON_CHUNK);
  raw.fill(32,20,end);raw.set(json,20);
  u(end,align(bytes));u(end+4,BIN);
  let offset=end+8;
  for(const part of parts) {raw.set(part,offset);offset+=part.byteLength;}
  return output;
}

export function stripJaw(input,layout) {
  const {data:d,bin}=readGlb(input), parts=[bin];
  if (d.animations?.length!==1) throw Error('只支持单片段 GLB 动画');
  const an=d.animations[0];
  let offset=bin.byteLength, geometry, removed=0;
  function append(array,type='SCALAR') {
    const bytes=new Uint8Array(array.buffer,array.byteOffset,array.byteLength);
    const index=d.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.byteLength})-1;
    offset+=bytes.byteLength;
    parts.push(bytes);
    return d.accessors.push({bufferView:index,componentType:5126,count:type==='VEC3'?array.length/3:array.length,type,
      ...(type==='VEC3'?{min:[0,0,0],max:[0,0,0]}:{})})-1;
  }
  // The self-hosted exporter writes animation-only nodes without a mesh.
  // A minimal triangle supplies glTF's targetNames metadata for the animation
  // parser only. No geometry is attached to the character or its model.
  function namedTargets(node,names) {
    if (!geometry) {
      const position=append(new Float32Array([0,0,0,1,0,0,0,1,0]),'VEC3');
      d.accessors[position].max=[1,1,0];
      const normal=append(new Float32Array([0,0,1,0,0,1,0,0,1]),'VEC3');
      d.accessors[normal].min=d.accessors[normal].max=[0,0,1];
      geometry={position,normal,delta:append(new Float32Array(9),'VEC3')};
    }
    d.meshes??=[];
    node.mesh=d.meshes.push({extras:{targetNames:names},primitives:[{
      mode:4,attributes:{POSITION:geometry.position,NORMAL:geometry.normal},targets:names.map(()=>({POSITION:geometry.delta}))
    }]})-1;
    if (node.extras) node.extras.playcanvasMorphTargets=names.length;
    if (node.weights) delete node.weights;
  }
  const channels=[];
  for (const channel of an.channels) {
    const {node:index,path}=channel.target;
    const node=d.nodes[index];
    if (path!=='weights' || !layout.get(node.name)?.includes('jawOpen')) {
      channels.push(channel);continue;
    }
    const modelNames=layout.get(node.name);
    const names=d.meshes?.[node.mesh]?.extras?.targetNames ?? modelNames;
    const jaw=names.indexOf('jawOpen');
    if (jaw===-1) {channels.push(channel);continue;}
    const keep=names.filter((_,i)=>i!==jaw);
    if (new Set(names).size!==names.length || keep.some(n=>!n || !modelNames.includes(n)))
      throw Error('表情名称不匹配 '+node.name);
    removed++;
    if (!keep.length) continue;
    const sampler=an.samplers[channel.sampler];
    const acc=d.accessors[sampler.output], bv=d.bufferViews[acc.bufferView];
    const frames=d.accessors[sampler.input].count;
    const start=(bv?.byteOffset||0)+(acc.byteOffset||0);
    if (!bv || bv.buffer!==0 || acc.sparse || acc.type!=='SCALAR' || acc.componentType!==5126 ||
        (bv.byteStride && bv.byteStride!==4) || !['LINEAR','STEP'].includes(sampler.interpolation || 'LINEAR') ||
        acc.count!==frames*names.length || start%4!==0 || (acc.byteOffset||0)+acc.count*4>bv.byteLength ||
        start+acc.count*4>bin.byteLength) throw Error('不支持此权重布局或动画与模型表情数不符 '+node.name);
    const original=new Float32Array(bin.buffer,bin.byteOffset+start,acc.count);
    const filtered=new Float32Array(frames*keep.length);
    for (let k=0,j=0;k<original.length;k++) if (k%names.length!==jaw) filtered[j++]=original[k];
    const updated=an.samplers.push({...sampler,output:append(filtered)})-1;
    namedTargets(node,keep);
    channels.push({...channel,sampler:updated});
  }
  if (!removed) throw Error('未找到与模型一致的 jawOpen 轨道');
  if (!channels.length) throw Error('该动画只含口型，无法生成空动画');
  an.channels=channels;
  const used=new Map(), samplers=[];
  for (const channel of channels) {
    const old=channel.sampler;
    if (!used.has(old)) used.set(old,samplers.push(an.samplers[old])-1);
    channel.sampler=used.get(old);
  }
  an.samplers=samplers;
  return encodeGlb(d,parts);
}
