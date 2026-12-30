// Work only with the imported Model and AnimTrack resources. The active scene
// instance may already have a prop scaled up by a running animation.
const keyOf=path=>JSON.stringify(path);
const zero=x=>Number.isFinite(x) && Math.abs(x)<=1e-6;
const anatomy=/(?:^|[^a-z])(root|hips?|pelvis|spine|chest|neck|head|face|eye\w*|brow|nose|mouth|lip|jaw|tongue|hand|finger|thumb|arm|leg|foot|toe|wrist|ankle|body)(?:$|[^a-z])|头骨|眼|眉|口型|嘴|下巴|脊柱|手指|骨盆|躯干/i;

function scaleKind(track,curve) {
  const times=track.inputs?.[curve.input]?.data,values=track.outputs?.[curve.output]?.data;
  if(![0,1].includes(curve.interpolation)||!times?.length||values?.length!==3*times.length ||
     !Number.isFinite(track.duration)||times[times.length-1]>track.duration+1e-5)return;
  let hidden=false,shown=false;
  for(let k=0;k<times.length;k++){
    const i=3*k,x=values[i],y=values[i+1],z=values[i+2];
    if(!Number.isFinite(x+y+z+times[k])||times[k]<0||(k && times[k]<=times[k-1]))return;
    if(zero(x)&&zero(y)&&zero(z))hidden=true;
    if(Math.min(Math.abs(x),Math.abs(y),Math.abs(z))>.001)shown=true;
  }
  return values.every(zero)?'hidden':hidden&&shown?'toggle':'other';
}

function indexTrack(track) {
  const scales=new Map(),names=new Map(),paths=new Set();
  for(const curve of track.curves)for(const p of curve.paths){
    if(p.component!=='graph')continue;
    const path=p.entityPath;
    if(!Array.isArray(path)||!path.length||path.some(k=>typeof k!=='string'||!k))throw Error('动画路径不完整');
    const key=keyOf(path),name=path.at(-1);
    paths.add(key);
    if(!names.has(name))names.set(name,key);
    else if(names.get(name)!==key)names.set(name,null);
    if(p.propertyPath?.[0]==='localScale')scales.set(key,scales.has(key)?null:curve);
  }
  return {scales,names,paths};
}

// A skeleton often lists every bone in every mesh, including the body. Inspect
// the actual weights: one prop bone must own an entire separate mesh and no
// vertices of partially shared meshes. Missing CPU data is advisory only.
function ownership(model,node) {
  let owned=0,other=0;
  for(const mi of model.meshInstances||[]){
    const skin=mi.skinInstance;
    if(mi.node===node&&!skin){
      if(mi.morphInstance)return '目标网格含表情形变';
      owned++;continue;
    }
    if(!skin){other++;continue;}
    const names=skin.skin?.boneNames||skin.bones?.map(b=>b?.name);
    if(!names)return '无法确认网格骨骼';
    const index=names.indexOf(node.name);
    if(index<0){
      if(mi.node===node)return '道具网格同时绑定其他骨骼';
      other++;continue;
    }
    if(names.lastIndexOf(node.name)!==index)return '蒙皮骨骼重名';
    const ids=[],weights=[],mesh=mi.mesh;
    const count=mesh?.getVertexStream?.('BLENDINDICES',ids);
    if(!count || mesh.getVertexStream('BLENDWEIGHT',weights)!==count ||
       weights.length!==ids.length || weights.length!==count*4)return '无法核对顶点蒙皮权重';
    let hits=0;
    for(let i=0;i<ids.length;i+=4){
      let self=false,shared=false;
      for(let j=i;j<i+4;j++){
        if(!Number.isFinite(weights[j])||weights[j]<0)return '无效蒙皮权重';
        if(weights[j]===0)continue;
        if(!Number.isInteger(ids[j])||ids[j]<0||ids[j]>=names.length)return '蒙皮骨骼引用无效';
        if(ids[j]===index)self=true;else shared=true;
      }
      if(self&&shared)return '道具和其他骨骼共用顶点';
      if(self)hits++;
    }
    if(hits!==count&&(hits||mi.node===node))return '道具仅控制部分网格顶点';
    if(hits && (mi.morphInstance || anatomy.test(mi.node?.name||'')))return '可能影响身体或表情网格';
    if(hits)owned++;else other++;
  }
  return owned&&other?'':'无法确认独立道具网格';
}

export function detectProps(model,rows,tracks) {
  const issues=[],skipped=[],clips=new Map();
  for(const {id,key,sourceOnly} of rows){
    if(!id||!key)continue;
    if(!clips.has(id))clips.set(id,{id,track:tracks.get(id),states:new Set(),names:new Set()});
    const clip=clips.get(id);
    clip.names.add(key);
    if(!sourceOnly)clip.states.add(key);
  }
  for(const clip of clips.values()){
    try{
      if(!clip.track?.curves?.length)throw Error('未取得动画轨道');
      clip.index=indexTrack(clip.track);
    }catch(e){skipped.push('#'+clip.id+' · '+e.message);}
  }
  const idle=clips.get(rows.find(r=>r.key==='idle'&&!r.sourceOnly)?.id);
  if(!model?.graph||!idle?.index){
    skipped.push('请先选择主模型并绑定待机动画');
    return {issues,skipped};
  }
  const nodes=new Map(),seen=new Set();
  const visit=(node,parents)=>{
    if(!node?.name||seen.has(node))return;
    seen.add(node);
    const path=[...parents,node.name];
    nodes.set(node.name,nodes.has(node.name)?null:{node,path});
    for(const child of node.children||[])visit(child,path);
  };
  visit(model.graph,[]);
  for(const [key,curve] of idle.index.scales){
    if(!curve)continue;
    const path=JSON.parse(key),name=path.at(-1);
    if(path.length<2 || anatomy.test(name))continue;
    const hit=nodes.get(name);
    if(hit?.node.children?.length || scaleKind(idle.track,curve)!=='hidden')continue;
    if(!hit || keyOf(hit.path)!==key || idle.index.names.get(name)!==key){
      skipped.push(name+' · 模型与待机的节点路径不唯一或不一致');continue;
    }
    const {node}=hit,scale=node.getLocalScale?.();
    if(!scale || ![scale.x,scale.y,scale.z].every(zero))continue;
    const sources=[];
    for(const c of clips.values()){
      const channel=c.index?.scales.get(key);
      if(channel && c.index.names.get(name)===key && scaleKind(c.track,channel)==='toggle')
        sources.push(...c.names);
    }
    if(!sources.length)continue;
    let risk;
    try{risk=ownership(model,node);}catch{risk='无法读取蒙皮数据';}
    const parent=keyOf(path.slice(0,-1));
    for(const {id,states,index,track} of clips.values()){
      if(!index||!states.size||index.scales.has(key))continue;
      let reason=risk;
      if(index.names.has(name)&&index.names.get(name)!==key)reason='动画中存在不同路径的同名节点';
      else if(!index.paths.has(parent)&&!index.paths.has(key))reason='无法从动画确认道具父级路径';
      else if(!Number.isFinite(track.duration)||track.duration<=0)reason='无法确认动画时长';
      issues.push({id,path,states:[...states],sources,repairable:!reason,reason:reason||'缺少隐藏缩放轨道'});
    }
  }
  return {issues,skipped};
}
