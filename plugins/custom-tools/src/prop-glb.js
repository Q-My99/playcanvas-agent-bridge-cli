import {readGlb,encodeGlb} from './jaw.js';

const index=(list,i)=>Number.isSafeInteger(i) && i>=0 && i<list.length;
const offset=n=>Number.isSafeInteger(n) && n>=0 && n%4===0;

// Use the actual time data, not an accessor's optional/stale max or a duration
// supplied by an unrelated clip. Appending a key must not extend playback.
function clipEnd(d,bin,anim) {
  const inputs=new Set();
  for(const {sampler,target} of anim.channels) {
    if(!index(anim.samplers,sampler) || !index(d.nodes,target?.node) ||
       !['translation','rotation','scale','weights'].includes(target.path))
      throw Error('无法核对原动画通道');
    inputs.add(anim.samplers[sampler].input);
  }
  let end=0;
  for(const i of inputs) {
    const a=d.accessors[i],view=d.bufferViews[a?.bufferView];
    const start=view?.byteOffset??0,local=a?.byteOffset??0;
    if(!index(d.accessors,i) || !index(d.bufferViews,a?.bufferView) ||
       a.type!=='SCALAR' || a.componentType!==5126 || a.sparse || a.normalized ||
       !Number.isSafeInteger(a.count) || a.count<1 || view.buffer!==0 ||
       view.extensions?.EXT_meshopt_compression || (view.byteStride??4)!==4 ||
       !offset(start) || !offset(local) || !Number.isSafeInteger(view.byteLength) ||
       local+4*a.count>view.byteLength || start+view.byteLength>d.buffers[0].byteLength ||
       start+view.byteLength>bin.byteLength)throw Error('动画时间数据布局不受支持');
    const times=new Float32Array(bin.buffer,bin.byteOffset+start+local,a.count);
    let last=-1;
    for(const t of times) {
      if(!Number.isFinite(t) || t<0 || t<=last)throw Error('动画时间必须为非负且严格递增');
      last=t;
    }
    end=Math.max(end,last);
  }
  return end;
}

function resolveTargets(d,anim,paths) {
  const children=new Set();
  for(const n of d.nodes) {
    for(const child of n.children||[]) {
      if(!index(d.nodes,child)||children.has(child))throw Error('骨骼层级有误，子节点越界或重复');
      children.add(child);
    }
  }
  const roots=d.scenes?.length?d.scenes[d.scene??0]?.nodes:
    d.nodes.map((_,i)=>i).filter(i=>!children.has(i));
  if(!Array.isArray(roots) || roots.some(i=>!index(d.nodes,i)||children.has(i)))
    throw Error('动画根节点无效');
  const scales=new Set(anim.channels.filter(c=>c.target.path==='scale').map(c=>c.target.node));
  const names=new Set();
  return paths.map(path=>{
    if(!Array.isArray(path) || path.length<2 || path.some(s=>typeof s!=='string'||!s.trim()))
      throw Error('请选择完整的道具骨骼路径');
    const name=path.at(-1);
    if(names.has(name))throw Error('道具骨骼选择重复或重名 '+name);
    names.add(name);
    let candidates=roots,parent;
    for(const part of path.slice(0,-1)) {
      const matches=candidates.filter(i=>d.nodes[i].name===part);
      if(matches.length!==1)throw Error('道具父级不存在或不唯一 '+part);
      parent=d.nodes[matches[0]];
      candidates=parent.children||[];
    }
    const matches=d.nodes.map((n,i)=>n.name===name?i:-1).filter(i=>i>=0);
    if(!matches.length)return {parent,name};
    const node=matches[0];
    if(matches.length!==1 || !candidates.includes(node))throw Error('道具骨骼重名或层级不匹配 '+name);
    if(scales.has(node))throw Error('已有缩放轨道，保留原动画 '+name);
    if(d.nodes[node].children?.length)throw Error('道具骨骼不是叶节点 '+name);
    if(d.nodes[node].matrix)throw Error('矩阵节点不支持补充缩放轨道 '+name);
    return {node};
  });
}

// Only explicitly selected, previously verified paths. Resolve all paths
// against the unmodified source before adding any missing leaf nodes.
export function addHiddenTracks(input,paths,duration) {
  if(!Array.isArray(paths))throw Error('缺少道具骨骼路径');
  if(!paths.length)return input;
  const {data:d,bin}=readGlb(input);
  const anim=d.animations?.[0];
  if(d.asset?.version!=='2.0' || d.animations?.length!==1 || !anim?.channels?.length ||
     !anim.samplers?.length || !d.nodes?.length || !d.accessors?.length || !d.bufferViews?.length ||
     !Number.isSafeInteger(d.buffers[0].byteLength) || !offset(bin.byteLength))
    throw Error('仅支持单片段 GLB 2.0 动画');
  const end=clipEnd(d,bin,anim);
  if(!Number.isFinite(duration)||end<=0||Math.fround(duration)!==end)
    throw Error('动画时长不一致，请重新检测');
  const targets=resolveTargets(d,anim,paths);
  // All selected props share one constant LINEAR sampler with two keys.
  const extra=new Float32Array([0,end,0,0,0,0,0,0]);
  const bufferView=d.bufferViews.push({buffer:0,byteOffset:bin.byteLength,byteLength:extra.byteLength})-1;
  const time=d.accessors.push({bufferView,componentType:5126,count:2,type:'SCALAR',min:[0],max:[end]})-1;
  const output=d.accessors.push({bufferView,byteOffset:8,componentType:5126,count:2,type:'VEC3'})-1;
  const sampler=anim.samplers.push({input:time,output,interpolation:'LINEAR'})-1;
  for(let {node,name,parent} of targets) {
    if(node==null) {
      node=d.nodes.push({name})-1;
      (parent.children??=[]).push(node);
    }
    anim.channels.push({sampler,target:{node,path:'scale'}});
  }
  return encodeGlb(d,[bin,new Uint8Array(extra.buffer)]);
}

// The scene importer also writes a model derivative. A clip-only source
// otherwise leaves that derivative with an empty binary buffer. This triangle
// lives on a separate, unanimated leaf and is never bound to the character.
export function forSceneImport(input){
  const {data:d,bin}=readGlb(input);
  if(d.meshes?.length)return input;
  if(!d.scenes?.length){
    const children=new Set(d.nodes.flatMap(n=>n.children||[]));
    d.scene=0;d.scenes=[{nodes:d.nodes.map((_,i)=>i).filter(i=>!children.has(i))}];
  }
  const root=d.scenes?.[d.scene??0]?.nodes?.[0];
  if(!index(d.nodes,root))throw Error('缺少可用的 GLB 场景根节点');
  const triangle=new Float32Array([0,0,0,1,0,0,0,1,0, 0,0,1,0,0,1,0,0,1]);
  function attribute(start,min,max) {
    const bufferView=d.bufferViews.push({buffer:0,byteOffset:bin.byteLength+start,byteLength:36})-1;
    return d.accessors.push({bufferView,componentType:5126,count:3,type:'VEC3',min,max})-1;
  }
  const POSITION=attribute(0,[0,0,0],[1,1,0]),NORMAL=attribute(36,[0,0,1],[0,0,1]);
  d.meshes=[{name:'CTImportHelper',primitives:[{mode:4,attributes:{POSITION,NORMAL}}]}];
  const helper=d.nodes.push({name:'CTImportHelper',mesh:0})-1;
  (d.nodes[root].children??=[]).push(helper);
  return encodeGlb(d,[bin,new Uint8Array(triangle.buffer)]);
}
